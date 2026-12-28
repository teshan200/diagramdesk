import { zlibSync } from "fflate";

/**
 * The PlantUML engine is built for browsers, but it only needs a handful of DOM
 * calls to assemble an SVG. This provides those calls and nothing else, so the
 * engine can run in a Node worker with no way to reach the network.
 */

const escapeText = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escapeAttribute = (s: string) => escapeText(s).replace(/"/g, "&quot;");

export interface TextBox {
  width: number;
  ascent: number;
  descent: number;
}
export type MeasureText = (font: string, text: string) => TextBox;

interface Pixels {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let bit = 0; bit < 8; bit++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n;
});

/** Icons reach the drawing as small PNG pictures. A worker has no canvas that makes one at once. */
function toPng({ width, height, data }: Pixels): string {
  const rows = new Uint8Array(height * (width * 4 + 1));
  for (let y = 0; y < height; y++) rows.set(data.subarray(y * width * 4, (y + 1) * width * 4), y * (width * 4 + 1) + 1);
  const chunk = (name: string, body: Uint8Array) => {
    const bytes = new Uint8Array(body.length + 12);
    const view = new DataView(bytes.buffer);
    view.setUint32(0, body.length);
    for (let i = 0; i < 4; i++) bytes[4 + i] = name.charCodeAt(i);
    bytes.set(body, 8);
    let crc = ~0;
    for (const byte of bytes.subarray(4, body.length + 8)) crc = crcTable[(crc ^ byte) & 255]! ^ (crc >>> 8);
    view.setUint32(body.length + 8, ~crc);
    return bytes;
  };
  const header = new Uint8Array(13);
  new DataView(header.buffer).setUint32(0, width);
  new DataView(header.buffer).setUint32(4, height);
  header.set([8, 6], 8); // eight bits each of red, green, blue and see-through
  const signature = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10);
  let text = "";
  for (const bytes of [signature, chunk("IHDR", header), chunk("IDAT", zlibSync(rows)), chunk("IEND", new Uint8Array())]) {
    for (const byte of bytes) text += String.fromCharCode(byte);
  }
  return `data:image/png;base64,${btoa(text)}`;
}

class MiniNode {
  parentNode: MiniElement | null = null;
  ownerDocument: MiniDocument;
  constructor(ownerDocument: MiniDocument) {
    this.ownerDocument = ownerDocument;
  }
  serialize(): string {
    return "";
  }
  get textContent(): string {
    return "";
  }
}

class MiniText extends MiniNode {
  data: string;
  constructor(doc: MiniDocument, data: string) {
    super(doc);
    this.data = data;
  }
  override serialize() {
    return escapeText(this.data);
  }
  override get textContent() {
    return this.data;
  }
}

class MiniInstruction extends MiniNode {
  target: string;
  data: string;
  constructor(doc: MiniDocument, target: string, data: string) {
    super(doc);
    this.target = target;
    this.data = data;
  }
  override serialize() {
    return `<?${this.target} ${this.data}?>`;
  }
}

export class MiniElement extends MiniNode {
  readonly tagName: string;
  readonly attributes = new Map<string, string>();
  readonly style: Record<string, string> = {};
  childNodes: MiniNode[] = [];

  constructor(doc: MiniDocument, tagName: string) {
    super(doc);
    this.tagName = tagName;
  }
  get firstChild(): MiniNode | null {
    return this.childNodes[0] ?? null;
  }
  setAttribute(name: string, value: unknown) {
    this.attributes.set(name, String(value));
  }
  setAttributeNS(_ns: string | null, name: string, value: unknown) {
    this.setAttribute(name, value);
  }
  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }
  appendChild<T extends MiniNode>(node: T): T {
    node.parentNode?.removeChild(node);
    node.parentNode = this;
    this.childNodes.push(node);
    return node;
  }
  insertBefore<T extends MiniNode>(node: T, before: MiniNode | null): T {
    node.parentNode?.removeChild(node);
    const at = before ? this.childNodes.indexOf(before) : -1;
    node.parentNode = this;
    this.childNodes.splice(at < 0 ? this.childNodes.length : at, 0, node);
    return node;
  }
  removeChild<T extends MiniNode>(node: T): T {
    this.childNodes = this.childNodes.filter((child) => child !== node);
    node.parentNode = null;
    return node;
  }
  override get textContent(): string {
    return this.childNodes.map((child) => child.textContent).join("");
  }
  override set textContent(value: string) {
    this.childNodes = [];
    if (value) this.appendChild(new MiniText(this.ownerDocument, String(value)));
  }
  /** This element's font in CSS shorthand. */
  #font() {
    const size = Number.parseFloat(this.getAttribute("font-size") ?? "") || 12;
    const style = this.getAttribute("font-style") ?? "normal";
    const weight = this.getAttribute("font-weight") ?? "normal";
    return `${style} ${weight} ${size}px ${this.getAttribute("font-family") ?? "sans-serif"}`;
  }
  getBBox() {
    const box = this.ownerDocument.measure(this.#font(), this.textContent);
    return { x: 0, y: -box.ascent, width: box.width, height: box.ascent + box.descent };
  }
  override serialize(): string {
    let attributes = "";
    for (const [name, value] of this.attributes) {
      attributes += ` ${name}="${escapeAttribute(value)}"`;
    }
    // Fixes each text at the width it was laid out with, so it still fits its
    // box on a device that lacks the font.
    if (this.tagName === "text" && this.textContent.trim() && !this.attributes.has("textLength")) {
      const { width } = this.ownerDocument.measure(this.#font(), this.textContent);
      attributes += ` textLength="${width.toFixed(2)}" lengthAdjust="spacingAndGlyphs"`;
    }
    const inner = this.childNodes.map((child) => child.serialize()).join("");
    // A page forgives a missing declaration. A saved file does not.
    if (this.tagName === "svg" && !this.attributes.has("xmlns:xlink") && /\sxlink:/.test(inner)) {
      attributes += ' xmlns:xlink="http://www.w3.org/1999/xlink"';
    }
    return inner
      ? `<${this.tagName}${attributes}>${inner}</${this.tagName}>`
      : `<${this.tagName}${attributes}/>`;
  }
}

/** Takes the place of <head>. Script tags are refused at once, so nothing loads. */
class MiniHead extends MiniElement {
  override appendChild<T extends MiniNode>(node: T): T {
    const script = node as unknown as { tagName?: string; onerror?: () => void };
    if (script.tagName === "script") {
      queueMicrotask(() => script.onerror?.());
      return node;
    }
    return super.appendChild(node);
  }
}

export class MiniDocument {
  readonly measure: MeasureText;
  readonly head = new MiniHead(this, "head");
  readonly body = new MiniElement(this, "body");

  constructor(measure: MeasureText) {
    this.measure = measure;
  }
  createElement(name: string): unknown {
    if (name !== "canvas") return new MiniElement(this, name);
    const { measure } = this;
    let pixels: Pixels | null = null;
    return {
      toDataURL: () => (pixels ? toPng(pixels) : "data:,"),
      getContext: () => ({
        createImageData: (width: number, height: number): Pixels => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }),
        putImageData(drawn: Pixels) {
          pixels = drawn;
        },
        font: "12px sans-serif",
        measureText(text: string) {
          const box = measure(this.font, String(text));
          return {
            width: box.width,
            fontBoundingBoxAscent: box.ascent,
            fontBoundingBoxDescent: box.descent,
            actualBoundingBoxAscent: box.ascent,
            actualBoundingBoxDescent: box.descent,
          };
        },
      }),
    };
  }
  createElementNS(_ns: string, name: string) {
    return new MiniElement(this, name);
  }
  createTextNode(data: string) {
    return new MiniText(this, data);
  }
  createProcessingInstruction(target: string, data: string) {
    return new MiniInstruction(this, target, data);
  }
  importNode<T>(node: T): T {
    return node;
  }
  getElementById() {
    return null;
  }
}

export class MiniSerializer {
  serializeToString(node: MiniNode) {
    return node.serialize();
  }
}
