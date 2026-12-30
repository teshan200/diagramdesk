/** What the actions on a drawing answer with, and small helpers they share. */

/** The outcome of an action on the drawing: new code, or the reason it cannot be done. */
export type EditResult = Edited | { refused: string };
interface Edited {
  source: string;
  line: number;
  /** Set when connecting made a new part to name, rather than only an arrow. */
  madePart?: true;
}

export type Deleted = { source: string; line: number; arrows: number; notes: number; attributes?: number } | { refused: string };

export interface ArrowKind {
  label: string;
  code: string;
}

export type Target = { kind: "part"; name: string } | { kind: "arrow"; line: number };

export const refuse = (refused: string): { refused: string } => ({ refused });
export const MADE_ELSEWHERE = "This is made by the code around it. Change it there.";
export const LAST_PART = "This is the last part, and a drawing cannot be empty.";

export function cleanText(text: string) {
  return text.replace(/\s*[\r\n]+\s*/g, " ").trim();
}

/** Where a new last line goes. */
export function endOf(lines: string[]): number {
  let at = lines.findIndex((line) => /^\s*@end/.test(line));
  if (at < 0) at = lines.length;
  while (at > 0 && !lines[at - 1]!.trim()) at--;
  return at;
}

export const indentOf = (line: string) => /^\s*/.exec(line)![0];
