/**
 * Code comes from strangers and is read on the server, where one slow pattern
 * would keep everyone waiting. Patterns that look back and forth take far longer
 * on long texts, so they only ever see one line, and never a very long one.
 */
export const LONGEST_LINE = 1000;

/** Changes the lines that start with `!`, such as `!include`. All else stays as it is. */
export const changeDirectives = (source: string, change: (line: string) => string) =>
  source.replace(/[^\r\n]+/g, (line) => (line.length <= LONGEST_LINE && /^[ \t]*!/.test(line) ? change(line) : line));

/** The lines that start with `!`. */
export function directives(source: string): string[] {
  const found: string[] = [];
  changeDirectives(source, (line) => (found.push(line), line));
  return found;
}

/** A legend goes on below only when nothing but its position follows the word. */
export const opensLegend = (line: string) => /^\s*legend(?:\s+(?:left|right|top|bottom|center))*\s*$/i.test(line);

/** Leaves out everything between `/'` and `'/`. */
export function withoutComments(source: string): string {
  let kept = "";
  let at = 0;
  for (;;) {
    const start = source.indexOf("/'", at);
    const end = start < 0 ? -1 : source.indexOf("'/", start + 2);
    if (end < 0) return kept + source.slice(at);
    kept += source.slice(at, start);
    at = end + 2;
  }
}
