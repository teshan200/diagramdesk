import { includesAzure, isAzureCall } from "./azure.ts";
import { directives, LONGEST_LINE, withoutComments } from "./lines.ts";

export const typeNames = {
  sequence: "Sequence",
  class: "Class",
  state: "State",
  activity: "Activity",
  component: "Component",
  usecase: "Use case",
  er: "ER (crow's foot)",
  chen: "ER (Chen)",
  c4: "C4",
  azure: "Azure",
  mindmap: "Mind map",
  other: "Other",
} as const;

export type DiagramType = keyof typeof typeNames;

/** These get their shapes from a library, by calls such as `System(shop, "Shop")`. */
export const hasCalls = (type: DiagramType) => type === "c4" || type === "azure";

/** The name of a type inside a sentence. Some hold names of their own, which keep their capitals. */
export const typeInText = (type: DiagramType) => (/^(?:c4|azure|er|chen)$/.test(type) ? typeNames[type] : typeNames[type].toLowerCase());

/** Other words people look for when they want one of these. */
export const typeWords = (type: DiagramType) => (type === "er" || type === "chen" ? "entity relationship erd database" : "");

// Only one way to read any row of dashes, or a long row would take ages.
const turn = "(?:left|right|up|down|[lrud])";
const arrow = String.raw`(?<![-.=])[-.=]+(?:\[[^\]]*\]${turn}?[-.=]*|${turn}[-.=]*)?`;

// Checked in order: the first rule with a matching line wins. Rules that rest
// on a distinctive keyword come before rules that rest on arrow shape.
const rules: [DiagramType, RegExp][] = [
  ["activity", /^(start|stop|:.*[;|<>/\]}]|if\s*\(.*\)\s*then\b.*|\|[^|]+\|)$/i],
  ["state", /^(state\s|\[\*\]\s*-|.*->\s*\[\*\])/i],
  ["er", /^(entity\s+[^:]*\{|.*[|}][|o]--|.*--[|o][|{])/i],
  ["class", /^((abstract\s+)?class|interface|enum|annotation|abstract|object)\s/i],
  ["usecase", /^(usecase\s|.*(^|\s)\([^()]+\)(\s|$))/i],
  ["component", /^(component|node|cloud|artifact|package|frame|storage|\[[^\]*]+\])/i],
  ["sequence", /^(participant|activate|deactivate|autonumber|alt|loop|opt|return)\b/i],
  ["class", new RegExp(String.raw`(<\||\*|\bo)${arrow}|${arrow}(\|>|\*|o\s)`)],
  ["sequence", /(?<!-)-+(?:\[[^\]]*\]-*)?>/],
];

export function detectType(source: string): DiagramType {
  const start = /^[ \t]*@start(\w+)/m.exec(source)?.[1]?.toLowerCase();
  if (start === "mindmap" || start === "chen") return start;
  if (start && start !== "uml") return "other";
  if (directives(source).some((line) => /^\s*!include(?:url)?\s.*\bC4(?:_\w+)?(?:\.puml|>)\s*$/i.test(line))) return "c4";
  const lines = withoutComments(source)
    .split(/\r?\n/)
    .map((line) => line.trim().slice(0, LONGEST_LINE))
    .filter((line) => line && !/^['@!]/.test(line));
  // The icons can also decorate another kind of diagram, which then stays what it is.
  const azure = includesAzure(source);
  if (azure && lines.some((line) => isAzureCall(/^(\w+)\(/.exec(line)?.[1] ?? ""))) return "azure";
  for (const [type, pattern] of rules) {
    if (lines.some((line) => pattern.test(line))) return type;
  }
  return azure ? "azure" : "other";
}
