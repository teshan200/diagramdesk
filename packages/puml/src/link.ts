/**
 * PlantUML links hold the whole diagram, squeezed into the address. This reads
 * and writes them without contacting any site.
 * See https://plantuml.com/text-encoding
 */

const SITE = "https://www.plantuml.com/plantuml";
/** Matches the limit on drawing. It also stops a tiny link from unpacking into gigabytes. */
const MAX_BYTES = 100_000;

const PLANTUML = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-_";
const BASE64URL = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

class TooLarge extends Error {}

/** Four letters stand for three bytes. Bytes that a cut-off link holds only part of are left out. */
function toBytes(code: string, alphabet: string): Uint8Array<ArrayBuffer> {
  const bytes: number[] = [];
  for (let i = 0; i < code.length; i += 4) {
    const [a, b, c, d] = [0, 1, 2, 3].map((k) => Math.max(0, alphabet.indexOf(code[i + k] ?? alphabet[0]!)));
    bytes.push((a! << 2) | (b! >> 4), ((b! & 15) << 4) | (c! >> 2), ((c! & 3) << 6) | d!);
  }
  return new Uint8Array(bytes.slice(0, Math.floor((code.length * 6) / 8)));
}

function toLetters(bytes: Uint8Array, alphabet: string): string {
  let text = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const [a, b, c] = [bytes[i]!, bytes[i + 1] ?? 0, bytes[i + 2] ?? 0];
    text += alphabet[a >> 2]! + alphabet[((a & 3) << 4) | (b >> 4)]! + alphabet[((b & 15) << 2) | (c >> 6)]! + alphabet[c & 63]!;
  }
  return text;
}

async function pipe(bytes: Uint8Array<ArrayBuffer>, through: CompressionStream | DecompressionStream, limit: number) {
  const reader = new Blob([bytes]).stream().pipeThrough(through).getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      void reader.cancel().catch(() => {});
      throw new TooLarge();
    }
    parts.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    all.set(part, at);
    at += part.length;
  }
  return all;
}

const readText = (bytes: Uint8Array) => new TextDecoder("utf-8", { fatal: true }).decode(bytes);

/** Null when these bytes were not packed this way. */
async function unpack(bytes: Uint8Array<ArrayBuffer>, format: "deflate" | "deflate-raw"): Promise<string | null> {
  // Links are padded with zeros, which browsers reject. Take them off one by one,
  // because the packed text may end in a zero of its own.
  for (let end = bytes.length; end > 0 && end >= bytes.length - 6; end--) {
    try {
      return readText(await pipe(bytes.slice(0, end), new DecompressionStream(format), MAX_BYTES));
    } catch (error) {
      if (error instanceof TooLarge) throw error;
    }
    if (bytes[end - 1] !== 0) break;
  }
  return null;
}

function fromHex(hex: string): string | null {
  if (!/^(?:[0-9a-f]{2})+$/i.test(hex)) return null;
  if (hex.length / 2 > MAX_BYTES) throw new TooLarge();
  try {
    return readText(Uint8Array.from(hex.match(/../g)!, (pair) => parseInt(pair, 16)));
  } catch {
    return null;
  }
}

/** The packed diagram in a link, and the kind of diagram the address names, if any. */
function findCode(pasted: string): { code: string; path: string } | null {
  const text = pasted.trim();
  const bare = /(?:https?:)?\/\/[^\s"'<>()[\]]+|\b[\w-]+(?:\.[\w-]+)+(?::\d+)?\/[^\s"'<>()[\]]+/i.exec(text)?.[0];
  const address = bare?.replace(/^(?:https?:)?(?:\/\/)?/i, "https://");
  if (!address) return /^~?[\w-]{8,}=*$/.test(text) ? { code: text, path: "" } : null;
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return null;
  }
  const last = url.searchParams.get("text") ?? url.pathname.split("/").filter(Boolean).at(-1) ?? "";
  const code = last.replace(/^%7E/i, "~").replace(/\.(?:svg|png|txt)$/i, "").replace(/(?:%3D)+$/i, "");
  return /^~?[\w-]{8,}=*$/.test(code) ? { code, path: url.pathname } : null;
}

export type OpenedLink = { name: string; source: string } | { refused: string };

const NO_DIAGRAM = "There is no diagram in this link. It should look like plantuml.com/plantuml/uml/ followed by a long code.";

/** Gets the diagram out of a PlantUML link, also from other sites that use the same kind. */
export async function readLink(pasted: string): Promise<OpenedLink> {
  if (/\/proxy\b/.test(pasted) || /[?&]src=/.test(pasted)) {
    return { refused: "This link points to a file somewhere else and does not hold the diagram itself. Open that file instead." };
  }
  const found = findCode(pasted);
  if (!found) return { refused: NO_DIAGRAM };
  const code = found.code.replace(/=+$/, "");
  let text: string | null;
  try {
    if (/^~h/i.test(code)) text = fromHex(code.slice(2));
    else {
      text = await unpack(toBytes(code.replace(/^~[01]/, ""), PLANTUML), "deflate-raw");
      if (text === null) {
        // Kroki packs the same text a little differently, for many kinds of diagram.
        text = await unpack(toBytes(code, BASE64URL), "deflate");
        if (text !== null && found.path && !/plantuml/i.test(found.path)) {
          return { refused: "This link holds a diagram that is not PlantUML." };
        }
      }
    }
  } catch (error) {
    if (error instanceof TooLarge) return { refused: "The diagram in this link is larger than 100 KB, which is too large to draw." };
    throw error;
  }
  // Control characters mean the letters happened to unpack into nonsense.
  // oxlint-disable-next-line no-control-regex
  if (text === null || !text.trim() || /[\0-\x08\x0e-\x1f]/.test(text)) {
    return { refused: "The diagram in this link cannot be read. Part of the link may be missing." };
  }
  const body = text.replace(/\r\n?/g, "\n").trim();
  const source = /^[ \t]*@start/m.test(body) ? `${body}\n` : `@startuml\n${body}\n@enduml\n`;
  return { name: titleOf(source) || "Linked diagram", source };
}

const titleOf = (source: string) =>
  /^[ \t]*title[ \t]+(\S.*)$/im.exec(source)?.[1]?.replace(/^"(.*)"$/, "$1").trim().slice(0, 80);

const MERMAID = /^(?:sequenceDiagram|classDiagram|stateDiagram|erDiagram|flowchart\s|graph\s+(?:TB|TD|BT|RL|LR)\b)/;

/** Gets the diagram out of whatever someone pasted: a link, code, or a document with one diagram in it. */
export async function readPasted(pasted: string): Promise<OpenedLink> {
  const text = pasted.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").trim();
  if (!text) return { refused: "There is nothing here to open." };
  if (new TextEncoder().encode(text).length > MAX_BYTES) {
    return { refused: "This is larger than 100 KB, which is too large to draw." };
  }
  const blocks = text.match(/^[ \t]*@start[\s\S]*?(?:^[ \t]*@end.*$|(?![\s\S]))/gm);
  if (blocks && blocks.length > 1) {
    return { refused: `This holds ${blocks.length} diagrams. Paste one at a time.` };
  }
  let source = blocks?.[0];
  if (!source) {
    const isLink = !text.includes("\n") && !/-+>|<-+/.test(text) && (/\/\//.test(text) || !/\s/.test(text));
    if (isLink) return readLink(text);
    const body = (/^[ \t]*```.*\n([\s\S]*?)^[ \t]*```/m.exec(text)?.[1] ?? text).trim();
    if (MERMAID.test(body)) return { refused: "This is Mermaid code. Diagram Desk draws PlantUML only." };
    source = `@startuml\n${body}\n@enduml`;
  }
  return { name: titleOf(source) || "Pasted diagram", source: `${source.trim()}\n` };
}

/** Makes links that hold this diagram: a page to edit it, and a picture. */
export async function writeLinks(source: string): Promise<{ page: string; picture: string }> {
  const packed = await pipe(new TextEncoder().encode(source), new CompressionStream("deflate-raw"), Infinity);
  const code = toLetters(packed, PLANTUML);
  return { page: `${SITE}/uml/${code}`, picture: `${SITE}/svg/${code}` };
}
