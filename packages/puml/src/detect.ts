export const typeNames = {
  sequence: "Sequence",
  class: "Class",
  state: "State",
  activity: "Activity",
  component: "Component",
  usecase: "Use case",
  er: "Entity relation",
  mindmap: "Mind map",
  other: "Other",
} as const;

export type DiagramType = keyof typeof typeNames;

const arrow = String.raw`[-.=]+(?:\[[^\]]*\])?(?:left|right|up|down|[lrud])?[-.=]*`;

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
  ["sequence", /<?<?-+(\[[^\]]*\])?-*>?>/],
];

export function detectType(source: string): DiagramType {
  const start = /^\s*@start(\w+)/m.exec(source)?.[1]?.toLowerCase();
  if (start === "mindmap") return "mindmap";
  if (start && start !== "uml") return "other";
  const lines = source
    .replace(/\/'[\s\S]*?'\//g, "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !/^['@!]/.test(line));
  for (const [type, pattern] of rules) {
    if (lines.some((line) => pattern.test(line))) return type;
  }
  return "other";
}
