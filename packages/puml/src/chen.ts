import { LONGEST_LINE, opensLegend } from "./lines.ts";
import {
  cleanText, endOf, indentOf, LAST_PART, MADE_ELSEWHERE, refuse, type ArrowKind, type Deleted, type EditResult, type Target,
} from "./result.ts";

/**
 * Chen diagrams have boxes for entities, diamonds for relationships and ovals
 * for attributes. The ovals sit in the block of what they belong to, and lines
 * such as `Adopts -N- Dog` join a diamond to a box.
 */

/** A piece of one line. */
interface Span {
  text: string;
  start: number;
  end: number;
}
type ShapeKind = "entity" | "relationship" | "attribute";
/** A place in the code that makes a shape, or adds attributes to one made above. */
interface Place {
  kind: ShapeKind;
  /** Names from the outside in, such as `Dog/Name`. No name can contain a slash. */
  path: string;
  id: Span;
  /** Text shown instead of the name, with its quotes. */
  label: Span | null;
  /** Such as `<<key>>`. Empty, but in the right place, when there is none. */
  marks: Span;
  colour: Span | null;
  line: number;
  /** Where its block ends. The same line when it has no block. */
  end: number;
  hasBlock: boolean;
  isFirst: boolean;
  /** What the sheet shows, when that is not the label. */
  shown: string;
}
interface Join {
  line: number;
  /** The first name, then one or more others. */
  ends: Span[];
  /** What stands between the names, such as `-N-`. */
  stroke: Span;
  /** The letter in the circle of `Pet ->- d { Cat, Dog }`. */
  split: string | null;
  colour: Span | null;
}

const NAME = String.raw`[\p{L}\p{N}_.]+`;
const WORDS = String.raw`${NAME}(?:[ \t]+${NAME})*`;
// Never two `\s*` in a row, or a long row of spaces would take ages.
const REST = String.raw`\s*(?<marks>(?:<<[^<>]*>>\s*)*)(?:(?<colour>#[^\s{]+)\s*)?`;
const LABEL = String.raw`(?:(?<label>"[^"]+")\s+as\s+)?`;
const COUNT = String.raw`[\p{L}\p{N}]+|\([\p{L}\p{N}]+\s*,\s*[\p{L}\p{N}]+\)`;
const blockLine = new RegExp(String.raw`^\s*(?<kind>entity|relationship)\s+${LABEL}(?<id>${NAME})${REST}\{\s*$`, "du");
const attributeLine = new RegExp(String.raw`^\s*${LABEL}(?<id>${WORDS})(?<type>\s*:\s*${WORDS})?${REST}(?:(?<open>\{)\s*)?$`, "du");
const joinLine = new RegExp(
  String.raw`^\s*(?<from>${NAME})\s*(?<stroke>[-=]{2}|[-=][<>][-=]|[-=](?:${COUNT})[-=])\s*(?:(?<split>[dou])\s*\{(?<list>[^{}]*)\}|(?<to>${NAME}))\s*(?:(?<colour>#\S+)\s*)?$`,
  "diu",
);
const oneName = new RegExp(`^${NAME}$`, "u");
const plainWords = new RegExp(`^${WORDS}$`, "u");
// Even among attributes, these words followed by others mean something for the whole sheet.
const command = /^\s*(?:(?:title|(?:(?:left|right|center)\s+)?(?:header|footer)|caption|legend|mainframe)\s+\S|scale\s+(?:max\s+)?\d|skinparam\s+\S+\s+\S|(?:left to right|top to bottom) direction\s*$)/i;

function spanIn(match: RegExpExecArray, group: string): Span | null {
  const at = match.indices!.groups![group];
  return at ? { text: match.groups![group]!, start: at[0], end: at[1] } : null;
}

export function readChen(lines: string[]) {
  const places: Place[] = [];
  const joins: Join[] = [];
  /** Lines of comments, styles and legends. */
  const quiet = new Set<number>();
  const open: (Place | null)[] = [];
  const seen = new Set<string>();
  let until: RegExp | null = null;
  for (const [i, line] of lines.entries()) {
    if (until) {
      quiet.add(i);
      if (until.test(line)) until = null;
      continue;
    }
    if (/^\s*\/'/.test(line)) {
      if (!line.includes("'/")) until = /'\//;
      continue;
    }
    if (/^\s*<style>/i.test(line)) until = /<\/style>/i;
    else if (!open.length && opensLegend(line)) until = /^\s*end\s?legend/i;
    if (until || /^\s*(?:$|['@!])/.test(line) || line.length > LONGEST_LINE) continue;
    if (/^\s*\}\s*$/.test(line)) {
      const place = open.pop();
      if (place) place.end = i;
      continue;
    }
    const block = blockLine.exec(line);
    const join = block ? null : joinLine.exec(line);
    if (join) {
      const from = spanIn(join, "from")!;
      const list = spanIn(join, "list");
      const others = list
        ? [...list.text.matchAll(new RegExp(NAME, "gu"))].map((name) => ({ text: name[0], start: list.start + name.index, end: list.start + name.index + name[0].length }))
        : [spanIn(join, "to")!];
      joins.push({ line: i, ends: [from, ...others], stroke: spanIn(join, "stroke")!, split: spanIn(join, "split")?.text ?? null, colour: spanIn(join, "colour") });
      continue;
    }
    const owner = open.at(-1);
    const attribute = !block && owner && open.length <= DEEPEST && !command.test(line) ? attributeLine.exec(line) : null;
    const found = block ?? attribute;
    if (found) {
      const id = spanIn(found, "id")!;
      const path = attribute ? `${owner!.path}/${id.text}` : id.text;
      const label = spanIn(found, "label");
      const place: Place = {
        kind: attribute ? "attribute" : (found.groups!.kind as ShapeKind),
        path, id, label,
        marks: spanIn(found, "marks")!,
        colour: spanIn(found, "colour"),
        line: i,
        end: i,
        hasBlock: Boolean(block || found.groups!.open),
        isFirst: !seen.has(path),
        shown: label ? label.text.slice(1, -1) : id.text + (found.groups!.type ?? ""),
      };
      seen.add(path);
      places.push(place);
      if (place.hasBlock) open.push(place);
    } else if (/\{\s*$/.test(line)) open.push(null);
  }
  const last = endOf(lines) - 1;
  for (const place of open) if (place) place.end = Math.max(place.line, last);
  return { places, joins, quiet };
}

const isTop = (place: Place) => place.kind !== "attribute";
/** The box or diamond that a shape belongs to. Lines can only join those. */
export const joinedShape = (path: string) => path.split("/")[0]!;

/** Names of the boxes and diamonds, in order. */
export const shapesIn = (lines: string[]) =>
  readChen(lines).places.filter((place) => place.isFirst && isTop(place)).map(({ kind, path, label, line }) => ({ kind, name: path, label: label?.text.slice(1, -1) ?? null, line }));

/** The path of the innermost block that this line sits in. */
export function blockAround(lines: string[], line: number): string | null {
  return readChen(lines).places.findLast((place) => place.hasBlock && place.line < line && line <= place.end)?.path ?? null;
}

/** Deeper than anyone nests by hand. Each level makes the names below it longer. */
const DEEPEST = 40;

const swap = (line: string, { start, end }: Span, text: string) => line.slice(0, start) + text + line.slice(end);

export function chenName(source: string, path: string): string | null {
  const place = readChen(source.split("\n")).places.find((other) => other.path === path);
  return place ? (place.label?.text.slice(1, -1) ?? place.id.text) : null;
}

/** A name for text that needs quotes, unlike the ones already taken. */
function nameFor(text: string, taken: (name: string) => boolean): string {
  const base = text.replace(/[^\p{L}\p{N}]+/gu, "_").replace(/^_+|_+$/g, "") || "X";
  for (let count = 1; ; count++) {
    const name = count === 1 ? base : `${base}_${count}`;
    if (!taken(name)) return name;
  }
}

export function renameChen(source: string, path: string, newText: string): EditResult {
  const text = cleanText(newText);
  if (!text) return refuse("A name cannot be empty.");
  if (text.includes('"')) return refuse("A name cannot contain quotes.");
  const lines = source.split("\n");
  const { places, joins } = readChen(lines);
  const place = places.find((other) => other.path === path);
  if (!place) return refuse(MADE_ELSEWHERE);
  const answer = () => ({ source: lines.join("\n"), line: place.line });
  if (place.label) {
    lines[place.line] = swap(lines[place.line]!, place.label, `"${text}"`);
    return answer();
  }
  if (text === place.id.text) return answer();

  const around = path.slice(0, -place.id.text.length);
  const isTaken = (name: string) => places.some((other) => other.path === around + name && other.path !== path);
  if (isTaken(text)) return refuse(`There is already something called "${text}"${around ? " here" : ""}.`);
  // Lines refer to a box or a diamond by its name, so that stays when the text cannot be one.
  if (isTop(place) && !oneName.test(text)) {
    lines[place.line] = swap(lines[place.line]!, place.id, `"${text}" as ${place.id.text}`);
    return answer();
  }
  if (!isTop(place)) {
    const written = plainWords.test(text) && !command.test(text) ? text : `"${text}" as ${nameFor(text, isTaken)}`;
    lines[place.line] = swap(lines[place.line]!, place.id, written);
    return answer();
  }
  for (const other of places) if (other.path === path) lines[other.line] = swap(lines[other.line]!, other.id, text);
  for (const join of joins) {
    for (const end of join.ends.toReversed()) if (end.text === path) lines[join.line] = swap(lines[join.line]!, end, text);
  }
  return answer();
}

const counts: ArrowKind[] = [
  { label: "One", code: "-1-" },
  { label: "Many", code: "-N-" },
  { label: "One, all take part", code: "=1=" },
  { label: "Many, all take part", code: "=N=" },
];
const subtype: ArrowKind = { label: "Is a kind of", code: "->-" };
/** Between two boxes goes a new diamond with a line to each. */
const pairs: ArrowKind[] = [
  { label: "One to many", code: "-1- -N-" },
  { label: "One to one", code: "-1- -1-" },
  { label: "Many to many", code: "-M- -N-" },
];
/** What can follow a name in the code. */
export const chenStrokes: ArrowKind[] = [...counts, { label: "Has the kind", code: "->-" }];

/** The lines that can join these two. None between two diamonds. */
export function chenArrows(source: string, from: string, to: string): ArrowKind[] {
  const shapes = shapesIn(source.split("\n"));
  const kinds = [from, to].map((name) => shapes.find((shape) => shape.name === name)?.kind);
  if (kinds.every((kind) => kind === "entity")) return from === to ? pairs : [...pairs, subtype];
  return kinds.includes("entity") && kinds.includes("relationship") ? counts : [];
}

/** A name that nothing on the sheet has yet, be it a shape or an attribute. */
export function freeName(base: string, lines: string[]): string {
  const taken = new Set(readChen(lines).places.map((place) => place.id.text));
  for (let count = 1; ; count++) {
    const name = count === 1 ? base : base + count;
    if (!taken.has(name)) return name;
  }
}

/**
 * What is most likely still missing: lines from the last diamond with fewer than
 * two to boxes it does not join yet, or else a new diamond between the last two
 * boxes. New subtypes go below the last box that is not a subtype itself.
 */
export function nextToJoin(lines: string[]): { relationship: string | undefined; entities: string[]; parent: string | undefined } {
  const shapes = shapesIn(lines);
  const named = (kind: ShapeKind) => shapes.filter((shape) => shape.kind === kind).map(({ name }) => name);
  const { joins } = readChen(lines);
  const count = new Map<string, number>();
  for (const { ends } of joins) for (const { text } of ends) count.set(text, (count.get(text) ?? 0) + 1);
  const relationship = named("relationship").findLast((name) => (count.get(name) ?? 0) < 2);
  const joined = new Set(joins.filter(({ ends }) => ends.some(({ text }) => text === relationship)).flatMap(({ ends }) => ends.map(({ text }) => text)));
  const subtypes = new Set(joins.flatMap(({ ends, stroke }) => (stroke.text.includes(">") ? ends.slice(1) : stroke.text.includes("<") ? ends.slice(0, 1) : []).map(({ text }) => text)));
  const entities = named("entity");
  return {
    relationship,
    entities: entities.filter((name) => !joined.has(name)).slice(relationship ? -1 : -2),
    parent: entities.findLast((name) => !subtypes.has(name)) ?? entities.at(-1),
  };
}

export function connectChen(source: string, from: string, to: string, arrow: string): EditResult {
  const allowed = chenArrows(source, from, to);
  if (!allowed.length) return refuse("Two relationships cannot be joined. Put an entity between them.");
  if (!allowed.some(({ code }) => code === arrow)) return refuse("These two cannot be joined like this.");
  const lines = source.split("\n");
  const at = endOf(lines);
  const [first, second] = arrow.split(" ");
  if (second) {
    const name = freeName("Relates", lines);
    lines.splice(at, 0, `relationship ${name} {`, "}", `${from} ${first} ${name}`, `${name} ${second} ${to}`);
    return { source: lines.join("\n"), line: at, madePart: true };
  }
  // The general one comes first, which also puts it on top.
  lines.splice(at, 0, arrow === subtype.code ? `${to} ${arrow} ${from}` : `${from} ${arrow} ${to}`);
  return { source: lines.join("\n"), line: at };
}

const joinAt = (source: string, line: number) => readChen(source.split("\n")).joins.find((join) => join.line === line);
const hasCount = (join: Join) => !/[<>]/.test(join.stroke.text) && !join.split;

/** How many take part, as written on the line. Null for a line that cannot say so. */
export function chenCount(source: string, line: number): string | null {
  const join = joinAt(source, line);
  return join && hasCount(join) ? join.stroke.text.slice(1, -1) : null;
}

/** Turns `*`, `0..1` or `1..*` into what the engine reads. */
function readCount(text: string): string | null {
  const parts = text.replace(/^\s*\(|\)\s*$/g, "").replaceAll("*", "N").split(/,|\.\.|:|-/).map((part) => part.trim());
  if (parts.length === 1 && !parts[0]) return "";
  if (parts.length > 2 || parts.some((part) => !/^[\p{L}\p{N}]+$/u.test(part))) return null;
  return parts.length === 1 ? parts[0]! : `(${parts.join(",")})`;
}

export function setChenCount(source: string, line: number, newText: string): EditResult {
  const join = joinAt(source, line);
  if (!join || !hasCount(join)) return refuse("This line cannot carry a label.");
  const count = readCount(newText);
  if (count === null) return refuse("Say how many take part, such as 1, N or (0,N).");
  const lines = source.split("\n");
  const { text } = join.stroke;
  lines[line] = swap(lines[line]!, join.stroke, text[0]! + count + text.at(-1)!);
  return { source: lines.join("\n"), line };
}

export interface Kind {
  label: string;
  code: string;
}
/** Plain comes first. The codes are the marks the engine knows, without their brackets. */
const kinds: Record<ShapeKind | "join", Kind[]> = {
  entity: [{ label: "Ordinary", code: "" }, { label: "Weak", code: "weak" }],
  relationship: [{ label: "Ordinary", code: "" }, { label: "Identifying", code: "identifying" }],
  attribute: [
    { label: "Ordinary", code: "" },
    { label: "Key", code: "key" },
    { label: "Multivalued", code: "multi" },
    { label: "Derived", code: "derived" },
  ],
  join: [{ label: "Some take part", code: "-" }, { label: "All take part", code: "=" }],
};

/** The marks to offer behind a name. */
export const marksFor = (kind: ShapeKind) => kinds[kind].filter(({ code }) => code).map(({ label, code }) => ({ text: `<<${code}>>`, detail: label }));

/** The kinds something can be, and the one it is now. */
export function chenKinds(source: string, target: Target): { now: string; choices: Kind[] } | null {
  if (target.kind === "arrow") {
    const join = joinAt(source, target.line);
    return join ? { now: join.stroke.text[0]!, choices: kinds.join } : null;
  }
  const place = readChen(source.split("\n")).places.find((other) => other.path === target.name);
  if (!place) return null;
  const choices = kinds[place.kind];
  return { now: choices.find(({ code }) => code && place.marks.text.includes(`<<${code}>>`))?.code ?? "", choices };
}

export function setChenKind(source: string, target: Target, code: string): EditResult {
  const lines = source.split("\n");
  if (target.kind === "arrow") {
    const join = joinAt(source, target.line);
    if (!join) return refuse(MADE_ELSEWHERE);
    lines[target.line] = swap(lines[target.line]!, join.stroke, code + join.stroke.text.slice(1, -1) + code);
    return { source: lines.join("\n"), line: target.line };
  }
  const place = readChen(lines).places.find((other) => other.path === target.name);
  if (!place) return refuse(MADE_ELSEWHERE);
  // Marks the site does not know stay.
  const known = kinds[place.kind].map((kind) => `<<${kind.code}>>`);
  const others = (place.marks.text.match(/<<[^<>]*>>/g) ?? []).filter((mark) => !known.includes(mark));
  lines[place.line] = between(lines[place.line]!, place.marks, [...(code ? [`<<${code}>>`] : []), ...others].join(" "));
  return { source: lines.join("\n"), line: place.line };
}

/** Puts text in a gap, with one space on either side of it. */
function between(line: string, { start, end }: { start: number; end: number }, text: string): string {
  const before = line.slice(0, start).trimEnd();
  const after = line.slice(end).trimStart();
  return [before, text, after].filter(Boolean).join(" ");
}

// Alone, a colour fills a box or a diamond, but only draws the edge of an oval.
const fillOf = (place: Place) => (place.kind === "attribute" ? "#back:" : "#");

export function chenColour(source: string, target: Target): string | null | undefined {
  if (target.kind === "arrow") {
    const join = joinAt(source, target.line);
    return join && !join.split ? (join.colour?.text ?? null) : undefined;
  }
  const place = readChen(source.split("\n")).places.find((other) => other.path === target.name);
  return place ? (place.colour?.text.replace("#back:", "#") ?? null) : undefined;
}

export function setChenColour(source: string, target: Target, colour: string | null): EditResult {
  const lines = source.split("\n");
  if (target.kind === "arrow") {
    const join = joinAt(source, target.line);
    if (!join || join.split) return refuse("This line cannot have a colour.");
    const line = lines[target.line]!;
    lines[target.line] = between(line, join.colour ?? { start: line.length, end: line.length }, colour ?? "");
    return { source: lines.join("\n"), line: target.line };
  }
  const place = readChen(lines).places.find((other) => other.path === target.name);
  if (!place) return refuse(MADE_ELSEWHERE);
  if (place.colour && /[;:]/.test(place.colour.text.replace("#back:", ""))) return refuse("The code gives this a style of its own. Change it there.");
  const gap = place.colour ?? { start: place.marks.end, end: place.marks.end };
  lines[place.line] = between(lines[place.line]!, gap, colour ? fillOf(place) + colour.slice(1) : "");
  return { source: lines.join("\n"), line: place.line };
}

export function addAttribute(source: string, path: string, words: string): EditResult {
  const text = cleanText(words);
  if (!text) return refuse("Write a name for the attribute.");
  if (text.includes('"')) return refuse("A name cannot contain quotes.");
  const lines = source.split("\n");
  const { places } = readChen(lines);
  const all = places.filter((place) => place.path === path);
  const owner = all.findLast((place) => place.hasBlock) ?? all[0];
  if (!owner) return refuse(MADE_ELSEWHERE);
  const isTaken = (name: string) => places.some((place) => place.path === `${path}/${name}`);
  if (isTaken(text)) return refuse(`There is already something called "${text}" here.`);
  const indent = indentOf(lines[owner.line]!);
  const added = `${indent}  ${plainWords.test(text) && !command.test(text) ? text : `"${text}" as ${nameFor(text, isTaken)}`}`;
  if (owner.hasBlock) {
    lines.splice(owner.end, 0, added);
    return { source: lines.join("\n"), line: owner.end };
  }
  lines.splice(owner.line, 1, `${lines[owner.line]!.trimEnd()} {`, added, `${indent}}`);
  return { source: lines.join("\n"), line: owner.line + 1 };
}

function without(lines: string[], gone: Set<number>): { source: string; line: number } {
  const first = Math.min(...gone);
  return { source: lines.filter((_, i) => !gone.has(i)).join("\n"), line: Math.max(0, first - 1) };
}

export function deleteChenJoin(source: string, line: number): Deleted {
  if (!joinAt(source, line)) return refuse(MADE_ELSEWHERE);
  return { ...without(source.split("\n"), new Set([line])), arrows: 1, notes: 0 };
}

/** Deletes a shape with the attributes inside it and the lines that lead to it. */
export function deleteChen(source: string, path: string): Deleted {
  const lines = source.split("\n");
  const { places, joins } = readChen(lines);
  const own = places.filter((place) => place.path === path);
  if (!own.length) return refuse(MADE_ELSEWHERE);
  const isInside = (place: Place) => place.path.startsWith(`${path}/`);
  if (!places.some((place) => isTop(place) && place.path !== joinedShape(path)) && !path.includes("/")) return refuse(LAST_PART);
  const gone = new Set<number>();
  for (const place of own) for (let i = place.line; i <= place.end; i++) gone.add(i);
  const lost = new Set(places.filter((place) => isTop(place) && gone.has(place.line)).map((place) => place.path));
  let arrows = 0;
  for (const join of joins) {
    if (gone.has(join.line) || !join.ends.some((end) => lost.has(end.text))) continue;
    arrows++;
    const rest = join.ends.slice(1).filter((end) => !lost.has(end.text));
    // One of several kinds leaves the others in place.
    if (join.split && rest.length && !lost.has(join.ends[0]!.text)) {
      const list = { text: "", start: join.ends[1]!.start, end: join.ends.at(-1)!.end };
      lines[join.line] = swap(lines[join.line]!, list, rest.map((end) => end.text).join(", "));
    } else gone.add(join.line);
  }
  const attributes = new Set(places.filter(isInside).map((place) => place.path)).size;
  return { ...without(lines, gone), arrows, notes: 0, attributes };
}

/** Where new lines go, so that what they need stands above them and nothing lands in the wrong block. */
export function placeInChen(lines: string[], cursor: number, added: string[]): { after: number; indent: string } {
  const { places, joins } = readChen(added);
  const { places: existing } = readChen(lines);
  const blocks = existing.filter((place) => place.hasBlock);
  if (!places.length && !joins.length) {
    // An attribute, which has to be inside a block.
    const around = blocks.findLast((place) => place.line <= cursor && cursor < place.end) ?? blocks.findLast((place) => isTop(place) && place.line <= cursor) ?? blocks[0];
    if (!around) return { after: cursor, indent: "" };
    const after = around.line <= cursor && cursor < around.end ? cursor : around.end - 1;
    return { after, indent: `${indentOf(lines[around.line]!)}  ` };
  }
  let after = cursor;
  for (const place of blocks) if (place.line <= after && after < place.end) after = place.end;
  const needed = new Set(joins.flatMap((join) => join.ends.map((end) => end.text)));
  for (const place of existing) if (needed.has(place.path)) after = Math.max(after, place.end);
  return { after, indent: "" };
}

const lettersOf = (text: string) => text.replace(/&[^;]*;/g, "").replace(/[^\p{L}\p{N}]+/gu, "");

/**
 * The engine says which line a relation comes from, but nothing about boxes,
 * diamonds and ovals. They are drawn in the order of the code, so they get their
 * names and lines here. If anything does not add up, they stay as they are.
 */
export function linkChen(svg: string, source: string): string {
  const { places, joins } = readChen(source.split(/\r\n|\r|\n/));
  const made = [
    ...places.filter((place) => place.isFirst).map((place) => ({ line: place.line, name: place.path as string | null, shown: place.shown })),
    ...joins.filter((join) => join.split).map((join) => ({ line: join.line, name: null, shown: join.split! })),
  ].sort((a, b) => a.line - b.line);
  const shape = /<g>(?=(?:<(?:rect|ellipse|polygon|circle)\b[^>]*\/>)+<(?:text|a)\b)/g;
  const drawn = [...svg.matchAll(shape)];
  const fits =
    drawn.length === made.length &&
    drawn.every((match, i) => {
      const { shown } = made[i]!;
      // Text with a style, a link or a line break is not drawn as it is written.
      if (/[<>[\]\\~&$%]/.test(shown)) return true;
      const words = svg.slice(match.index, svg.indexOf("</g>", match.index)).replace(/<[^>]*>/g, "");
      return lettersOf(words) === lettersOf(shown);
    });
  if (!fits) return svg;
  const owned = new Map(places.filter((place) => place.kind === "attribute").map((place) => [place.line, place.path]));
  let next = 0;
  return svg
    .replace(shape, () => {
      const { line, name } = made[next++]!;
      return name === null ? `<g class="link" data-source-line="${line}">` : `<g class="entity" data-qualified-name="${name}" data-source-line="${line}">`;
    })
    .replace(/<g class="link"([^>]*?data-source-line="(\d+)"[^>]*)>/g, (tag, rest: string, line: string) => {
      const path = owned.get(Number(line));
      return path === undefined ? tag : `<g class="stem" data-qualified-name="${path}"${rest}>`;
    });
}
