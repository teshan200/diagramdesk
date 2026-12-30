import { argument, arrowEnds, readCall } from "./c4.ts";
import { hasCalls, type DiagramType } from "./detect.ts";
import { LONGEST_LINE, opensLegend } from "./lines.ts";

/** A name as written in one line of code. `text` leaves out quotes and brackets. */
export interface Name {
  text: string;
  raw: string;
  start: number;
  end: number;
}

export interface ScannedLine {
  names: Name[];
  /** Where the ":" of a label sits, if the line has one. */
  labelAt: number | null;
  hasArrow: boolean;
  /** Where the line of the arrow starts, after any head on its left. */
  arrowAt: number | null;
}

export const keyword =
  /^\s*(?:(?:abstract\s+class|static\s+class|abstract|class|interface|enum|annotation|object|entity|state|participant|actor|boundary|control|database|collections|queue|component|usecase|node|cloud|artifact|folder|frame|package|rectangle|storage|card|file|agent|person|stack|hexagon|circle)\/?\s+)/i;

// Lines whose words are free text, or settings rather than parts.
const notParts =
  /^\s*(?:(?:title|header|footer|caption|skinparam|legend|alt|else|loop|opt|group|par|break|critical|return|autonumber|mainframe|scale)\b|[!@']|==|\.\.\.|\|\|)/i;

const arrow =
  /^[-.=~]+(?:\[[^\]]*\])?(?:(?:left|right|up|down|le|ri|do|[lrud])(?=[-.=~]))?[-.=~]*(?:[<>|*o}{\\/x^+#]+(?=[\s"[(:]|$)|[<>|]+)?/;

const bracketed: DiagramType[] = ["usecase", "component", "c4", "azure", "other"];

export function scanLine(line: string, type: DiagramType): ScannedLine {
  if (line.length > LONGEST_LINE) return { names: [], labelAt: null, hasArrow: false, arrowAt: null };
  const call = hasCalls(type) ? readCall(line) : null;
  if (call) {
    const isArrow = call.kind === "arrow" || call.kind === "layout";
    const alias = call.kind === "part" ? argument(call, "alias", 0) : null;
    return { names: isArrow ? arrowEnds(call) : alias?.raw ? [alias] : [], labelAt: null, hasArrow: isArrow, arrowAt: null };
  }
  const names: Name[] = [];
  let hasArrow = false;
  let arrowAt: number | null = null;
  if (notParts.test(line)) return { names, labelAt: null, hasArrow, arrowAt };
  let at = keyword.exec(line)?.[0].length ?? 0;
  let afterName = false;
  const add = (text: string, length: number) => {
    names.push({ text, raw: line.slice(at, at + length), start: at, end: at + length });
    at += length;
    afterName = true;
  };
  while (at < line.length) {
    const rest = line.slice(at);
    let match: RegExpExecArray | null;
    if ((match = /^\s+/.exec(rest))) at += match[0].length;
    else if ((match = /^"([^"]*)"/.exec(rest))) add(match[1]!, match[0].length);
    else if (bracketed.includes(type) && (match = /^\[([^\]]+)\]/.exec(rest))) add(match[1]!, match[0].length);
    else if (bracketed.includes(type) && (match = /^\(([^()]+)\)/.exec(rest))) add(match[1]!, match[0].length);
    else if (!afterName && bracketed.includes(type) && (match = /^:([^:]+):(?=\s|$)/.exec(rest))) add(match[1]!, match[0].length);
    else if (rest.startsWith("::")) at += 2;
    else if (rest[0] === ":") return { names, labelAt: at, hasArrow, arrowAt };
    else if ((match = /^<<.*?>>|^#\w+/.exec(rest))) at += match[0].length;
    else if (/^[ox](?=[-.])/.test(rest)) at += 1;
    else if ((match = arrow.exec(rest))) {
      arrowAt ??= at;
      at += match[0].length;
      hasArrow = true;
      afterName = false;
    } else if ((match = /^[\p{L}\p{N}_]+/u.exec(rest))) add(match[0], match[0].length);
    else at += 1;
  }
  return { names, labelAt: null, hasArrow, arrowAt };
}

function readLines(lines: string[]) {
  let until: RegExp | null = null;
  const isCode = (line: string) => {
    if (until) {
      if (until.test(line)) until = null;
      return false;
    }
    if (/^\s*\/'/.test(line)) {
      if (!line.includes("'/")) until = /'\//;
      return false;
    }
    if (/^\s*<style>/i.test(line)) {
      until = /<\/style>/i;
      return false;
    }
    if (/^\s*legend\b/i.test(line)) {
      if (opensLegend(line)) until = /^\s*end\s?legend/i;
      return false;
    }
    const note = /^\s*([hr]?note|ref)\b/i.exec(line);
    if (note && !line.includes(":") && !/"\s+as\s/.test(line)) {
      until = new RegExp(`^\\s*end\\s?${note[1]}\\b`, "i");
    } else if (/^\s*(?:abstract|static|class|interface|enum|entity|annotation|object|map|json)\b.*\{\s*$/i.test(line)) {
      until = /^\s*\}/;
    }
    return !/^\s*'/.test(line);
  };
  return lines.map((line) => ({ isCode: isCode(line), goesOn: until !== null }));
}

/** Marks which lines hold parts of the diagram, not comments, notes or class members. */
export const codeLines = (lines: string[]): boolean[] => readLines(lines).map(({ isCode }) => isCode);

/** The line where a class, a note or a comment that this line is part of ends. Otherwise the line itself. */
export function endOfBlock(lines: string[], line: number): number {
  const read = readLines(lines);
  while (line < lines.length - 1 && read[line]!.goesOn) line++;
  return line;
}

export interface Declaration {
  /** The name other lines use. */
  id: Name;
  /** The separate text shown on the drawing, when there is one. */
  label: Name | null;
}

const isWrapped = (name: Name) => name.raw !== name.text;

/** Reads lines such as `participant "Front desk" as Desk`, `[Logger]` or `class A {`. */
export function readDeclaration(line: string, type: DiagramType): Declaration | null {
  const scanned = scanLine(line, type);
  const call = hasCalls(type) ? readCall(line) : null;
  if (call) {
    const id = call.kind === "part" && scanned.names[0];
    return id ? { id, label: argument(call, "label", 1) } : null;
  }
  const [first, second] = scanned.names;
  if (!first || scanned.hasArrow) return null;
  const known = keyword.test(line) || (first.start === /^\s*/.exec(line)![0].length && /^[[(:]/.test(first.raw));
  if (!known) return null;
  if (second?.text === "as" && scanned.names[2]) {
    const third = scanned.names[2];
    if (isWrapped(first) || !isWrapped(third)) return { id: third, label: first };
    return { id: first, label: third };
  }
  return { id: first, label: null };
}
