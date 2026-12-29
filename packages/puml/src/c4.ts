import { isAzureCall } from "./azure.ts";
import { changeDirectives, directives } from "./lines.ts";
import type { Name } from "./scan.ts";

/** C4 diagrams are written as calls: `Person(user, "Reader")` or `Rel(user, app, "Uses")`. Azure icons are too. */

export interface Call {
  word: string;
  kind: "part" | "arrow" | "layout" | "other";
  args: { key: string | null; value: Name }[];
}

const part = /^(?:(?:Person|(?:System|Container|Component)(?:Db|Queue)?)(?:_Ext)?|(?:Deployment_)?Node(?:_[LR])?|(?:(?:Enterprise|System|Container)_)?Boundary)$/;
const arrow = /^(?:Bi)?Rel(?:Index)?(?:_Back)?(?:_(?:Neighbor|[DULR]|Down|Up|Left|Right))?$/;

const kindOf = (word: string): Call["kind"] =>
  part.test(word) || isAzureCall(word) ? "part" : arrow.test(word) ? "arrow" : word.startsWith("Lay_") ? "layout" : "other";

export function readCall(line: string): Call | null {
  const start = /^\s*([A-Z]\w*)\(/.exec(line);
  if (!start) return null;
  const word = start[1]!;
  const args: Call["args"] = [];
  let from = start[0].length;
  let depth = 0;
  let quoted = false;
  for (let at = from; at < line.length; at++) {
    const letter = line[at]!;
    if (letter === '"') quoted = !quoted;
    if (quoted) continue;
    const isEnd = letter === ")" && depth === 0;
    if (letter === "(") depth++;
    else if (letter === ")") depth--;
    if (!isEnd && !(letter === "," && depth === 0)) continue;
    const text = line.slice(from, at);
    const key = /^\s*\$(\w+)\s*=/.exec(text);
    const lead = key ? key[0].length : 0;
    const raw = text.slice(lead).trim();
    const begins = from + lead + text.slice(lead).indexOf(raw);
    if (raw || !isEnd || args.length) {
      args.push({
        key: key?.[1] ?? null,
        value: { raw, text: raw.replace(/^"([^"]*)"$/, "$1"), start: begins, end: begins + raw.length },
      });
    }
    if (isEnd) return { word, kind: kindOf(word), args };
    from = at + 1;
  }
  return null;
}

/** An argument, by its name when that is written out, and else by its place. */
export function argument(call: Call, key: string, place: number): Name | null {
  const named = call.args.find((arg) => arg.key === key);
  if (named) return named.value;
  const arg = call.args[place];
  return arg && arg.key === null ? arg.value : null;
}

/** The first of a numbered arrow's arguments is its number. */
const shift = (call: Call) => (call.word.includes("Index") ? 1 : 0);
export const arrowEnds = (call: Call): Name[] =>
  [argument(call, "from", shift(call)), argument(call, "to", shift(call) + 1)].filter((name) => name !== null && name.raw !== "") as Name[];
export const arrowText = (call: Call) => argument(call, "label", shift(call) + 2);

export type C4Level = "context" | "container" | "component" | "deployment";

/** Which of the library's words a sheet can use. Each file brings in those before it. */
export function c4Level(source: string): C4Level {
  const file = directives(source)
    .map((line) => /^\s*!include.*\bC4_(\w+)/i.exec(line)?.[1]?.toLowerCase())
    .find(Boolean);
  if (file === "container" || file === "component" || file === "deployment") return file;
  return file === "dynamic" || file === "sequence" ? "component" : "context";
}

/** The library's own web address is what most examples use. The same files are shipped here. */
export const useShippedC4 = (source: string) =>
  changeDirectives(source, (line) =>
    line.replace(
    /^(\s*!include)(?:url)?\s+https:\/\/raw\.githubusercontent\.com\/(?:plantuml-stdlib|RicardoNiepel)\/C4-PlantUML\/\S*?\b(C4(?:_\w+)?)\.puml[ \t]*$/i,
    "$1 <C4/$2>",
  ));
