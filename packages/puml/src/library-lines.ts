import { useShippedAzure } from "./azure.ts";
import { useShippedC4 } from "./c4.ts";
import { linkChen } from "./chen.ts";
import { detectType, hasCalls, type DiagramType } from "./detect.ts";
import { codeLines, readDeclaration, scanLine } from "./scan.ts";
import { endsOf, isNote } from "./shape.ts";

const attribute = (tag: string, name: string) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1] ?? null;
const pairOf = (names: string[]) => names.toSorted().join("\n");

/** Turns the web addresses of the shipped libraries into the shipped copies, line for line. */
export const useShippedLibraries = (source: string) => useShippedAzure(useShippedC4(source));

/** Makes shapes say which line of the sheet they come from, where the engine does not. */
export function linkShapes(svg: string, source: string): string {
  const type = detectType(source);
  if (type === "chen") return linkChen(svg, source);
  return hasCalls(type) ? linkLibraries(svg, source, type) : svg;
}

/**
 * Shapes that a library draws say which line of that library it was. This makes
 * them say which line of the sheet asked for it, and takes the number away
 * where that cannot be told, so that no shape ever points to the wrong line.
 */
function linkLibraries(svg: string, source: string, type: DiagramType): string {
  const lines = useShippedLibraries(source).split(/\r\n|\r|\n/);
  const code = codeLines(lines);
  const declared = new Map<string, number>();
  const mentioned = new Map<string, number>();
  const arrows = new Map<string, number[]>();
  const first = (map: Map<string, number>, name: string, line: number) => void (map.has(name) || map.set(name, line));
  for (const [i, line] of lines.entries()) {
    if (!code[i]) continue;
    const made = readDeclaration(line, type);
    if (made) first(declared, made.id.text, i);
    const scanned = scanLine(line, type);
    for (const name of scanned.names) first(mentioned, name.text, i);
    if (!scanned.hasArrow) continue;
    const pair = pairOf(endsOf(line, type).map((name) => name.text));
    arrows.set(pair, [...(arrows.get(pair) ?? []), i]);
  }

  const tags = svg.match(/<g\s[^>]*data-source-line="\d+"[^>]*>/g) ?? [];
  const names = new Map<string, string>();
  const lineOfPart = (qualified: string) => {
    const tail = qualified.slice(qualified.lastIndexOf(".") + 1);
    const id = [qualified, tail].find((name) => declared.has(name)) ?? [qualified, tail].find((name) => mentioned.has(name));
    return id === undefined ? null : { id, line: declared.get(id) ?? mentioned.get(id)! };
  };
  for (const tag of tags) {
    const name = attribute(tag, "data-qualified-name");
    const id = attribute(tag, "data-entity-uid") ?? attribute(tag, "id");
    if (name && id) names.set(id, lineOfPart(name)?.id ?? name);
  }

  // Between the same two parts, arrows are drawn in the order of their lines.
  const drawn = new Map<string, string[]>();
  for (const tag of tags) {
    const ends = [attribute(tag, "data-entity-1"), attribute(tag, "data-entity-2")].map((id) => names.get(id ?? "") ?? "");
    const id = attribute(tag, "id");
    if (!id || !ends[0] || !ends[1]) continue;
    const pair = pairOf(ends);
    const ids = drawn.get(pair) ?? [];
    if (!ids.includes(id)) drawn.set(pair, [...ids, id]);
  }
  const lineOfArrow = new Map<string, number>();
  for (const [pair, ids] of drawn) {
    const from = arrows.get(pair) ?? [];
    // A different count means that a loop or a condition is at work.
    if (from.length !== ids.length && from.length !== 1) continue;
    const inOrder = ids.toSorted((a, b) => Number(/\d+$/.exec(a)) - Number(/\d+$/.exec(b)));
    for (const [i, id] of inOrder.entries()) lineOfArrow.set(id, from[from.length === 1 ? 0 : i]!);
  }

  const legend = lines.findIndex((line) => /^\s*(?:SHOW|LAYOUT_WITH)_\w*LEGEND\(/.test(line));
  return svg.replace(/<g\s[^>]*data-source-line="\d+"[^>]*>/g, (tag) => {
    const name = attribute(tag, "data-qualified-name");
    const old = Number(attribute(tag, "data-source-line"));
    let line: number | null = null;
    if (name) line = isNote(name) ? old : (lineOfPart(name)?.line ?? null);
    else if (attribute(tag, "data-entity-1")) line = lineOfArrow.get(attribute(tag, "id") ?? "") ?? null;
    else if (/legend/i.test(lines[old] ?? "")) line = old;
    else if (attribute(tag, "class") === "legend" && legend >= 0) line = legend;
    return tag.replace(/\sdata-source-line="\d+"/, line === null ? "" : ` data-source-line="${line}"`);
  });
}
