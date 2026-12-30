import { readCall } from "./c4.ts";
import { chenColour, deleteChen, deleteChenJoin, setChenColour } from "./chen.ts";
import { hasCalls, type DiagramType } from "./detect.ts";
import { findDeclaration, findId, isDisplayText, messageLength, reference } from "./edit.ts";
import { cleanText, endOf, indentOf, LAST_PART, MADE_ELSEWHERE, refuse, type Deleted, type EditResult, type Target } from "./result.ts";
import { codeLines, readDeclaration, scanLine } from "./scan.ts";

/** Colour, notes and deleting: what the tools beside a shape do besides naming and connecting. */

export interface Colour {
  label: string;
  code: string;
}
// Red is left out. On the sheet it marks what is selected or has changed.
const fills: Colour[] = [
  { label: "Yellow", code: "#F6E7A8" },
  { label: "Orange", code: "#F5D3B5" },
  { label: "Green", code: "#CFE3C4" },
  { label: "Blue", code: "#C9DFEC" },
  { label: "Grey", code: "#DADFDE" },
];
const strokes: Colour[] = [
  { label: "Orange", code: "#B8621B" },
  { label: "Green", code: "#3F7A3A" },
  { label: "Blue", code: "#2F7199" },
  { label: "Violet", code: "#73508F" },
  { label: "Grey", code: "#7A8587" },
];
export const coloursFor = (kind: Target["kind"]): Colour[] => (kind === "part" ? fills : strokes);

/** Blanks out quoted and bracketed text, so that what is left is only syntax. */
const mask = (line: string) => line.replace(/"[^"]*"|\[[^\]]*\]|\([^()]*\)|<<.*?>>/g, (text) => "_".repeat(text.length));

/** The colour written on a line that declares a part. */
function fillOn(line: string) {
  const found = /(?<=\s)#[^\s{#]+/.exec(mask(line));
  return found && { start: found.index, end: found.index + found[0].length, text: found[0] };
}

/** The line of an arrow, with the options some have in brackets: `-[#red,dashed]`. */
function strokeOn(line: string, type: DiagramType) {
  const { arrowAt } = scanLine(line, type);
  if (arrowAt === null) return null;
  const found = /^[-.=~]+(?:\[([^\]]*)\])?/.exec(line.slice(arrowAt))!;
  const options = found[1]?.split(",").map((option) => option.trim()) ?? null;
  return { start: arrowAt, end: arrowAt + found[0].length, text: found[0], options };
}

/** Notes can have names too, as in `note "Hello" as N1`. */
const isNamedNote = (lines: string[], id: string) =>
  lines.some((line) => /^\s*note\b/i.test(line) && new RegExp(`\\sas\\s+${id}\\s*(?:#\\S+\\s*)?$`, "i").test(line));

/** The colour the code gives something. Null for the usual one, undefined when it cannot have one. */
export function colourOf(source: string, type: DiagramType, target: Target): string | null | undefined {
  if (type === "chen") return chenColour(source, target);
  const lines = source.split("\n");
  if (target.kind === "arrow") {
    const stroke = strokeOn(lines[target.line] ?? "", type);
    return stroke ? (stroke.options?.find((option) => option.startsWith("#")) ?? null) : undefined;
  }
  const id = findId(lines, type, target.name);
  if (id === null || isNamedNote(lines, id)) return undefined;
  const declared = findDeclaration(lines, type, id);
  if (!declared) return type === "other" ? undefined : null;
  // In C4 the colour says what kind of part it is, and Azure icons have their own.
  if (hasCalls(type) && readCall(lines[declared.line]!)) return undefined;
  return fillOn(lines[declared.line]!)?.text ?? null;
}

/** A line that makes a part which so far was only mentioned. */
function declare(type: DiagramType, raw: string): string | null {
  const wrapped = /^[[(:]/.test(raw);
  switch (type) {
    case "sequence":
      return `participant ${raw}`;
    case "class":
      return `class ${raw}`;
    case "state":
      return `state ${raw}`;
    case "er":
      return `entity ${raw}`;
    case "usecase":
      return wrapped ? raw : `actor ${raw}`;
    case "component":
    case "c4":
    case "azure":
      // This is what the engine draws for a bare name between two arrows.
      return wrapped ? raw : `interface ${raw}`;
    default:
      return null;
  }
}

function setFill(line: string, colour: string | null): string | null {
  const old = fillOn(line);
  if (old) {
    // Such as #back:pink;line:blue, which says more than one colour.
    if (/[;:]/.test(old.text)) return null;
    return colour ? line.slice(0, old.start) + colour + line.slice(old.end) : line.slice(0, old.start).trimEnd() + line.slice(old.end);
  }
  if (!colour) return line;
  const plain = mask(line);
  if (/\[\s*$/.test(plain)) return null;
  const after = /\s+(?:extends|implements)\s|\s*\{|\s*:/.exec(plain);
  const at = after ? after.index : line.trimEnd().length;
  return `${line.slice(0, at)} ${colour}${line.slice(at)}`;
}

export function setColour(source: string, type: DiagramType, target: Target, colour: string | null): EditResult {
  if (type === "chen") return setChenColour(source, target, colour);
  const lines = source.split("\n");
  if (target.kind === "arrow") {
    const line = lines[target.line] ?? "";
    const stroke = strokeOn(line, type);
    if (!stroke) return refuse("This line cannot have a colour.");
    const options = (stroke.options ?? []).filter((option) => option && !option.startsWith("#"));
    if (colour) options.unshift(colour);
    const bare = stroke.text.replace(/\[.*$/, "");
    const inside = options.length ? `[${options.join(",")}]` : "";
    // The options go after the first dash, or stay where they were.
    const drawn = stroke.options ? bare + inside : bare[0] + inside + bare.slice(1);
    lines[target.line] = line.slice(0, stroke.start) + drawn + line.slice(stroke.end);
    return { source: lines.join("\n"), line: target.line };
  }

  const id = findId(lines, type, target.name);
  if (id === null || isNamedNote(lines, id)) return refuse(MADE_ELSEWHERE);
  const declared = findDeclaration(lines, type, id);
  if (declared && hasCalls(type) && readCall(lines[declared.line]!)) {
    return refuse(type === "c4" ? "C4 colours show the kind of part. Change that in the code." : "Azure icons have colours of their own.");
  }
  if (declared) {
    const changed = setFill(lines[declared.line]!, colour);
    if (changed === null) return refuse("The code gives this a style of its own. Change it there.");
    lines[declared.line] = changed;
    return { source: lines.join("\n"), line: declared.line };
  }
  if (!colour) return { source, line: 0 };

  // Only mentioned so far. Say what it is next to that, and keep the order on the sheet.
  const code = codeLines(lines);
  const at = lines.findIndex((line, i) => code[i] && scanLine(line, type).names.some((name) => name.text === id));
  const raw = scanLine(lines[at]!, type).names.find((name) => name.text === id)!.raw;
  const made = declare(type, raw);
  if (!made) return refuse(MADE_ELSEWHERE);
  const before = type === "sequence" || type === "state" ? mentionedBefore(lines, type, at, id) : [];
  const added = [...before.map((name) => declare(type, name)!), `${made} ${colour}`];
  lines.splice(at, 0, ...added.map((text) => indentOf(lines[at]!) + text));
  return { source: lines.join("\n"), line: at + added.length - 1 };
}

/**
 * Parts that come before this one on the sheet only because arrows name them
 * first. The engine puts declared states ahead of all others, wherever the line
 * is, so every earlier one needs a line too. For participants, those on the same
 * arrow are enough.
 */
function mentionedBefore(lines: string[], type: DiagramType, at: number, id: string): string[] {
  const code = codeLines(lines);
  let from = at;
  if (type === "state") {
    // Stay inside the same { } block.
    for (let depth = 0; from > 0; from--) {
      const plain = mask(lines[from - 1]!);
      depth += plain.split("}").length - plain.split("{").length;
      if (depth < 0) break;
    }
  }
  const earlier = new Set(lines.slice(0, from).flatMap((line, i) => (code[i] ? scanLine(line, type).names.map((name) => name.text) : [])));
  const found = new Map<string, string>();
  for (let i = from; i <= at; i++) {
    if (!code[i] || !scanLine(lines[i]!, type).hasArrow) continue;
    for (const name of endsOf(lines[i]!, type)) {
      if (name.text === id) {
        if (i === at) return [...found.values()];
      } else if (!earlier.has(name.text) && !findDeclaration(lines, type, name.text)) found.set(name.text, name.raw);
    }
  }
  return [...found.values()];
}

/** Every kind of diagram with arrows takes notes, except Chen. */
export const takesNotes = (type: DiagramType) => type !== "chen";

export function addNote(source: string, type: DiagramType, target: Target, words: string): EditResult {
  if (!takesNotes(type)) return refuse("PlantUML has no notes in this kind of diagram.");
  const text = cleanText(words);
  if (!text) return refuse("Write something for the note.");
  const lines = source.split("\n");
  if (target.kind === "arrow") {
    const line = lines[target.line] ?? "";
    const end = target.line + messageLength(lines, target.line);
    if (type !== "sequence" && end > target.line + 1) return refuse("This arrow already has a note. Change it in the code.");
    lines.splice(end, 0, `${indentOf(line)}note ${type === "sequence" ? "right" : "on link"} : ${text}`);
    return { source: lines.join("\n"), line: end };
  }
  const raw = reference(lines, type, target.name);
  if (!raw) return refuse(MADE_ELSEWHERE);
  const at = endOf(lines);
  lines.splice(at, 0, `note ${type === "sequence" ? "over" : "right of"} ${raw} : ${text}`);
  return { source: lines.join("\n"), line: at };
}

const noteStart = /^\s*(?:[hr]?note|ref)\b/i;
const holdsMembers = /^\s*(?:abstract|static|class|interface|enum|annotation|object|entity|map|json)\b/i;
const aboutOne = /^\s*(?:activate|deactivate|destroy|create|hide|show|remove|restore)\b/i;

/** The last line of a note that starts here. */
function noteEnd(lines: string[], start: number): number {
  const line = lines[start]!;
  if (mask(line).includes(":") || /"\s+as\s/i.test(line)) return start;
  for (let i = start + 1; i < lines.length; i++) if (/^\s*end\s?(?:[hr]?note|ref)\b/i.test(lines[i]!)) return i;
  return start;
}

/** The last line of a `{ }` block that starts here. */
function blockEnd(lines: string[], start: number): number {
  let depth = 0;
  for (let i = start; i < lines.length; i++) {
    const plain = lines[i]!.replace(/"[^"]*"/g, "");
    depth += plain.split("{").length - plain.split("}").length;
    if (depth <= 0) return i;
  }
  return start;
}

/** The two ends of an arrow. Counts in quotes, such as "2", sit between them. */
export function endsOf(line: string, type: DiagramType) {
  const { names } = scanLine(line, type);
  return names.length > 1 ? [names[0]!, names.at(-1)!] : names;
}

/**
 * Takes lines out. Parts that only existed because an arrow named them would go
 * too, without anyone asking, so they get a line of their own.
 */
function takeOut(lines: string[], type: DiagramType, gone: Set<number>, id: string | null): Deleted {
  const code = codeLines(lines);
  const arrowLines = [...gone].filter((i) => code[i] && scanLine(lines[i]!, type).hasArrow).sort((a, b) => a - b);
  if (type === "sequence") {
    const answered = arrowLines.some((i) => {
      let next = i + messageLength(lines, i);
      while (/^\s*(?:activate\b.*)?$/i.test(lines[next] ?? "x")) next++;
      const later = lines.slice(i + 1).some((line, k) => !gone.has(i + 1 + k) && /^\s*return\b/i.test(line));
      return later && (/\+\+/.test(lines[i]!) || /^\s*return\b/i.test(lines[next] ?? ""));
    });
    if (answered) return refuse('A "return" further down answers this message. Delete both in the code.');
  }
  const kept = (i: number) => !gone.has(i);
  const stillThere = new Set(
    lines.flatMap((line, i) => (kept(i) && code[i] ? scanLine(line, type).names.map((name) => name.text) : [])),
  );
  const made = new Map<number, string[]>();
  for (const i of arrowLines) {
    for (const end of endsOf(lines[i]!, type)) {
      if (end.text === id || stillThere.has(end.text)) continue;
      stillThere.add(end.text);
      const text = declare(type, end.raw);
      if (text) made.set(i, [...(made.get(i) ?? []), indentOf(lines[i]!) + text]);
    }
  }
  const result: string[] = [];
  let line = -1;
  for (const [i, text] of lines.entries()) {
    if (kept(i)) result.push(text);
    else {
      if (line < 0) line = Math.max(0, result.length - 1);
      result.push(...(made.get(i) ?? []));
    }
  }
  const isEmpty = !result.some((text) => text.trim() && !/^\s*(?:['@!}]|(?:SHOW|HIDE|LAYOUT)_|skinparam\b|title\b|left to right\b|top to bottom\b|hide\b)/i.test(text));
  if (isEmpty) return refuse(LAST_PART);
  return {
    source: result.join("\n"),
    line,
    arrows: arrowLines.filter((i) => readCall(lines[i]!)?.kind !== "layout").length,
    notes: [...gone].filter((i) => code[i] && noteStart.test(lines[i]!)).length,
  };
}

const addRange = (gone: Set<number>, start: number, end: number) => {
  for (let i = start; i <= end; i++) gone.add(i);
};

/** The first line of the note that this line belongs to. The engine may point inside one. */
function noteAt(lines: string[], line: number): number | null {
  for (let i = line; i >= 0; i--) if (noteStart.test(lines[i]!)) return noteEnd(lines, i) >= line ? i : null;
  return null;
}

/** True for a note without a name, which the engine calls something like GMN4. */
export const isNote = (name: string) => /(?:^|\.)GMN\d+$/.test(name);

export function deleteArrow(source: string, type: DiagramType, line: number): Deleted {
  if (type === "chen") return deleteChenJoin(source, line);
  const lines = source.split("\n");
  const text = lines[line] ?? "";
  const gone = new Set<number>();
  if (type === "sequence" && /^\s*return\b/i.test(text)) gone.add(line);
  else if (scanLine(text, type).hasArrow) addRange(gone, line, line + messageLength(lines, line) - 1);
  else return refuse(MADE_ELSEWHERE);
  return takeOut(lines, type, gone, null);
}

/** Deletes a part with its arrows and notes. `line` is where the drawing says it comes from. */
export function deletePart(source: string, type: DiagramType, qualified: string, line: number): Deleted {
  if (type === "chen") return deleteChen(source, qualified);
  const lines = source.split("\n");
  const gone = new Set<number>();
  if (isNote(qualified)) {
    const start = noteAt(lines, line);
    if (start === null) return refuse(MADE_ELSEWHERE);
    addRange(gone, start, noteEnd(lines, start));
    return takeOut(lines, type, gone, null);
  }
  const id = findId(lines, type, qualified);
  if (id === null) return refuse(MADE_ELSEWHERE);
  const code = codeLines(lines);
  for (let i = 0; i < lines.length; i++) {
    if (!code[i] || gone.has(i)) continue;
    const text = lines[i]!;
    const scanned = scanLine(text, type);
    if (!scanned.names.some((name, n) => name.text === id && !isDisplayText(scanned.names, n))) continue;
    const declared = readDeclaration(text, type);
    if (declared?.id.text === id) {
      const end = mask(text).includes("{") ? blockEnd(lines, i) : i;
      const inside = lines.slice(i + 1, end).some((inner) => inner.trim());
      if (inside && !holdsMembers.test(text)) return refuse("Other parts sit inside this one. Delete those first, or do it in the code.");
      addRange(gone, i, end);
    } else if (scanned.hasArrow) {
      addRange(gone, i, i + messageLength(lines, i) - 1);
    } else if (noteStart.test(text)) {
      const over = /\bover\s+/i.exec(text);
      const others = scanned.names.filter((name) => over && name.start >= over.index + over[0].length && name.text !== id);
      if (over && others.length) {
        const last = scanned.names.at(-1)!;
        lines[i] = text.slice(0, over.index + over[0].length) + others.map((name) => name.raw).join(", ") + text.slice(last.end);
      } else addRange(gone, i, noteEnd(lines, i));
    } else if (aboutOne.test(text) || (scanned.names[0]!.text === id && scanned.labelAt !== null)) {
      gone.add(i);
    } else if (declared && /\s(?:extends|implements)\s/.test(text)) {
      lines[i] = text.replace(/\s+(extends|implements)\s+([^{]*?)(?=\s+(?:extends|implements)\s|\s*\{|\s*$)/g, (_, word: string, list: string) => {
        const rest = list.split(",").map((name) => name.trim()).filter((name) => name.replace(/^"|"$/g, "") !== id);
        return rest.length ? ` ${word} ${rest.join(", ")}` : "";
      });
    } else return refuse(`Line ${i + 1} also uses this. Delete it in the code.`);
  }
  return takeOut(lines, type, gone, id);
}
