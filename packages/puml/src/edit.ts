import { arrowEnds, arrowText, readCall } from "./c4.ts";
import { chenArrows, chenCount, chenName, chenStrokes, connectChen, renameChen, setChenCount } from "./chen.ts";
import type { DiagramType } from "./detect.ts";
import { cleanText, endOf, refuse, type ArrowKind, type EditResult } from "./result.ts";
import { codeLines, readDeclaration, scanLine, type Name } from "./scan.ts";

const plainName = /^[\p{L}_][\p{L}\p{N}_]*$/u;
const quote = (text: string) => `"${text}"`;

/** PlantUML writes nested parts as "Package.Part". The code only has "Part". */
export function findId(lines: string[], type: DiagramType, qualified: string): string | null {
  const code = codeLines(lines);
  const tail = qualified.slice(qualified.lastIndexOf(".") + 1);
  for (const id of new Set([qualified, tail])) {
    const used = lines.some((line, i) => code[i] && scanLine(line, type).names.some((name) => name.text === id));
    if (id && used) return id;
  }
  return null;
}

export function findDeclaration(lines: string[], type: DiagramType, id: string) {
  const code = codeLines(lines);
  for (const [line, text] of lines.entries()) {
    const found = code[line] ? readDeclaration(text, type) : null;
    if (found?.id.text === id) return { line, ...found };
  }
  return null;
}

const splice = (line: string, name: Name, raw: string) => line.slice(0, name.start) + raw + line.slice(name.end);

/** Swaps the text and keeps whatever wraps it: "x", [x], (x) or :x:. */
function rewrap(name: Name, text: string) {
  if (name.raw === name.text) return plainName.test(text) ? text : quote(text);
  return name.raw[0] + text + name.raw.at(-1);
}

/** Labels already sitting next to an "as" are display text, not references. */
export function isDisplayText(names: Name[], at: number) {
  return names[at]!.raw !== names[at]!.text && (names[at + 1]?.text === "as" || names[at - 1]?.text === "as");
}

/** The editable text of a part, exactly as the code has it. */
export function partName(source: string, type: DiagramType, qualified: string): string | null {
  if (type === "chen") return chenName(source, qualified);
  const lines = source.split("\n");
  const id = findId(lines, type, qualified);
  if (id === null) return null;
  return findDeclaration(lines, type, id)?.label?.text ?? id;
}

export function renamePart(source: string, type: DiagramType, qualified: string, newText: string): EditResult {
  if (type === "chen") return renameChen(source, qualified, newText);
  const text = cleanText(newText);
  if (!text) return refuse("A name cannot be empty.");
  if (/["[\]():]/.test(text)) return refuse('A name cannot contain quotes, brackets or ":".');
  const lines = source.split("\n");
  const id = findId(lines, type, qualified);
  if (id === null) return refuse("This name is made by the code around it. Change it there.");
  const declared = findDeclaration(lines, type, id);

  if (declared?.label) {
    lines[declared.line] = splice(lines[declared.line]!, declared.label, rewrap(declared.label, text));
    return { source: lines.join("\n"), line: declared.line };
  }
  if (text === id) return { source, line: declared?.line ?? 0 };
  if (type === "c4" && !declared && !plainName.test(text)) {
    return refuse(`Only an arrow mentions this. Give it a line first, such as System(${id}, "Name").`);
  }
  if (findId(lines, type, text) === text) return refuse(`There is already something called "${text}".`);

  // A plain name cannot hold spaces. Show the new text and keep the short name
  // for the lines that refer to it.
  if (declared && declared.id.raw === id && !plainName.test(text)) {
    lines[declared.line] = splice(lines[declared.line]!, declared.id, `${quote(text)} as ${id}`);
    return { source: lines.join("\n"), line: declared.line };
  }
  if (!declared && type === "state" && !plainName.test(text)) {
    const at = lines.findIndex((line, i) => i > 0 && scanLine(line, type).names.some((name) => name.text === id));
    lines.splice(at, 0, `state ${quote(text)} as ${id}`);
    return { source: lines.join("\n"), line: at };
  }

  const code = codeLines(lines);
  let first = -1;
  for (const [i, line] of lines.entries()) {
    if (!code[i]) continue;
    const { names } = scanLine(line, type);
    let next = line;
    for (let n = names.length - 1; n >= 0; n--) {
      const name = names[n]!;
      if (name.text !== id || isDisplayText(names, n)) continue;
      next = splice(next, name, rewrap(name, text));
    }
    if (next !== line && first < 0) first = i;
    lines[i] = next;
  }
  return { source: lines.join("\n"), line: first };
}

/** The text on an arrow. Null when the line is not one that can carry a label. */
export function arrowLabel(source: string, type: DiagramType, line: number): string | null {
  if (type === "chen") return chenCount(source, line);
  const text = source.split("\n")[line] ?? "";
  const reply = type === "sequence" && /^\s*return\b\s*(.*)$/i.exec(text);
  if (reply) return reply[1]!;
  const { labelAt, hasArrow } = scanLine(text, type);
  if (!hasArrow) return null;
  const call = type === "c4" ? readCall(text) : null;
  if (call) return call.kind === "arrow" ? (arrowText(call)?.text ?? "") : null;
  return labelAt === null ? "" : text.slice(labelAt + 1).trim();
}

export function setArrowLabel(source: string, type: DiagramType, line: number, newText: string): EditResult {
  if (type === "chen") return setChenCount(source, line, newText);
  if (arrowLabel(source, type, line) === null) return refuse("This line cannot carry a label.");
  const lines = source.split("\n");
  const old = lines[line]!;
  const text = cleanText(newText);
  const reply = type === "sequence" && /^\s*return\b/i.exec(old);
  if (reply) {
    lines[line] = text ? `${reply[0]} ${text}` : reply[0];
  } else if (type === "c4" && readCall(old)) {
    if (text.includes('"')) return refuse("A label in a C4 drawing cannot contain quotes.");
    const call = readCall(old)!;
    const label = arrowText(call);
    const end = arrowEnds(call).at(-1)!.end;
    lines[line] = label ? splice(old, label, quote(text)) : `${old.slice(0, end)}, ${quote(text)}${old.slice(end)}`;
  } else {
    const { labelAt } = scanLine(old, type);
    const start = (labelAt === null ? old : old.slice(0, labelAt)).trimEnd();
    lines[line] = text ? `${start} : ${text}` : start;
  }
  return { source: lines.join("\n"), line };
}

const plainArrow: ArrowKind = { label: "Arrow", code: "-->" };
const dottedArrow: ArrowKind = { label: "Dotted arrow", code: "..>" };
const arrows: Record<DiagramType, ArrowKind[]> = {
  sequence: [
    { label: "Message", code: "->" },
    { label: "Reply", code: "-->" },
    { label: "Message, no waiting", code: "->>" },
  ],
  class: [
    { label: "Uses", code: "-->" },
    { label: "Is a kind of", code: "--|>" },
    { label: "Implements", code: "..|>" },
    { label: "Is made of", code: "*--" },
    { label: "Has", code: "o--" },
  ],
  state: [plainArrow],
  component: [plainArrow, dottedArrow],
  usecase: [plainArrow, dottedArrow],
  er: [
    { label: "One to many", code: "||--o{" },
    { label: "One to one", code: "||--||" },
    { label: "Many to many", code: "}o--o{" },
  ],
  chen: chenStrokes,
  c4: [
    { label: "One way", code: "Rel" },
    { label: "Both ways", code: "BiRel" },
  ],
  azure: [plainArrow, dottedArrow],
  activity: [],
  mindmap: [],
  other: [plainArrow],
};
export const arrowsFor = (type: DiagramType): ArrowKind[] => arrows[type];
/** The arrows that can join these two parts. */
export const arrowsBetween = (source: string, type: DiagramType, from: string, to: string): ArrowKind[] =>
  type === "chen" ? chenArrows(source, from, to) : arrowsFor(type);

/** How other lines should refer to a part, such as `Desk`, `[Logger]` or `"Web App"`. */
export function reference(lines: string[], type: DiagramType, qualified: string): string | null {
  const id = findId(lines, type, qualified);
  if (id === null) return null;
  const declared = findDeclaration(lines, type, id);
  if (declared) return declared.id.raw;
  const code = codeLines(lines);
  for (const [i, line] of lines.entries()) {
    const name = code[i] && scanLine(line, type).names.find((candidate) => candidate.text === id);
    if (name) return name.raw;
  }
  return null;
}

export function connectParts(source: string, type: DiagramType, from: string, to: string, arrow: string): EditResult {
  if (type === "chen") return connectChen(source, from, to, arrow);
  const lines = source.split("\n");
  const start = reference(lines, type, from);
  const end = reference(lines, type, to);
  if (!start || !end) return refuse("One of these is made by the code around it. Connect them in the code.");
  const at = endOf(lines);
  lines.splice(at, 0, type === "c4" ? `${arrow}(${start}, ${end}, "")` : `${start} ${arrow} ${end}`);
  return { source: lines.join("\n"), line: at };
}

/** How many lines belong to an arrow: itself and any notes hung on it. */
export function messageLength(lines: string[], line: number) {
  let end = line + 1;
  while (/^\s*[hr]?note\s+(?:(?:left|right|top|bottom)\b(?!\s+of\b)|on\s+link\b)/i.test(lines[end] ?? "")) {
    if (!lines[end]!.includes(":")) {
      while (end < lines.length - 1 && !/^\s*end\s?[hr]?note\b/i.test(lines[end]!)) end++;
    }
    end++;
  }
  return end - line;
}

/** Moves a message next to another one, into the same alt or loop if that has one. */
export function moveMessage(source: string, line: number, target: number, side: "before" | "after"): EditResult {
  if (line === target) return { source, line };
  const lines = source.split("\n");
  const length = messageLength(lines, line);
  const indent = /^\s*/.exec(lines[target]!)![0];
  const own = /^\s*/.exec(lines[line]!)![0].length;
  let at = side === "before" ? target : target + messageLength(lines, target);
  const block = lines.splice(line, length).map((text) => indent + text.slice(Math.min(own, /^\s*/.exec(text)![0].length)));
  if (at > line) at -= length;
  lines.splice(at, 0, ...block);
  return { source: lines.join("\n"), line: at };
}

/** `order` lists every participant from left to right, as they should end up. */
export function orderParticipants(source: string, order: string[], moved: string): EditResult {
  const lines = source.split("\n");
  if (lines.some((line) => /^\s*box\b/i.test(line))) {
    return refuse("These participants sit in a box. Reorder them in the code.");
  }
  if (lines.some((line) => readDeclaration(line, "sequence") && /\border\s+\d+/i.test(line))) {
    return refuse('The code sets the order with "order". Change the numbers there.');
  }
  const declared = order.map((name) => findDeclaration(lines, "sequence", name));
  const texts = order.map((name, i) => {
    const line = declared[i]?.line;
    if (line !== undefined) return lines[line]!;
    const raw = reference(lines, "sequence", name);
    return raw && `participant ${raw}`;
  });
  if (texts.some((text) => !text)) return refuse("A participant is made by the code around it. Reorder them there.");
  const slots = declared.flatMap((found) => (found ? [found.line] : [])).sort((a, b) => a - b);
  const movedAt = order.indexOf(moved);
  if (slots.length === order.length) {
    // Everyone is declared, so trade places and leave the lines between alone.
    for (const [i, slot] of slots.entries()) lines[slot] = texts[i]!;
    return { source: lines.join("\n"), line: slots[movedAt]! };
  }
  const firstUse = lines.findIndex((line) => {
    const scanned = scanLine(line, "sequence");
    return scanned.names.some((name) => order.includes(name.text));
  });
  const at = Math.min(slots[0] ?? Infinity, firstUse);
  const rest = lines.filter((_, i) => !slots.includes(i));
  rest.splice(at, 0, ...(texts as string[]));
  return { source: rest.join("\n"), line: at + movedAt };
}
