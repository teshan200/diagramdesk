import { azureService, fullName, missingIncludes, type AzureService } from "./azure.ts";
import { c4Level } from "./c4.ts";
import * as chen from "./chen.ts";
import { detectType, type DiagramType } from "./detect.ts";
import { codeLines, endOfBlock, keyword, readDeclaration, scanLine } from "./scan.ts";

export type InsertIcon =
  | "actor" | "box" | "arrow" | "return" | "note" | "group" | "class" | "interface"
  | "inherit" | "state" | "start" | "end" | "step" | "decision" | "component"
  | "database" | "cloud" | "usecase" | "entity" | "relation" | "branch"
  | "rectangle" | "join" | "subtype";

export interface Insert {
  label: string;
  icon: InsertIcon;
  lines: string[];
  /** Lines the sheet needs higher up before these can work. */
  needs?: string[];
}

const note: Insert = {
  label: "Note",
  icon: "note",
  lines: ["note as N1", "  Write the note here", "end note"],
};

const inserts: Record<Exclude<DiagramType, "c4" | "azure" | "chen">, Insert[]> = {
  sequence: [
    { label: "Actor", icon: "actor", lines: ["actor Person"] },
    { label: "Participant", icon: "box", lines: ["participant Service"] },
    { label: "Message", icon: "arrow", lines: ["Person -> Service : request"] },
    { label: "Reply", icon: "return", lines: ["Service --> Person : reply"] },
    { label: "Group", icon: "group", lines: ["alt first case", "  Person -> Service : one way", "else second case", "  Person -> Service : another way", "end"] },
    { label: "Note", icon: "note", lines: ["note over Service : Write the note here"] },
  ],
  class: [
    { label: "Class", icon: "class", lines: ["class Thing {", "  +name: String", "  +rename()", "}"] },
    { label: "Interface", icon: "interface", lines: ["interface Shape"] },
    { label: "Relation", icon: "arrow", lines: ["Thing --> Shape : uses"] },
    { label: "Inherits", icon: "inherit", lines: ["Shape <|-- Thing"] },
    note,
  ],
  state: [
    { label: "State", icon: "state", lines: ["state Waiting"] },
    { label: "Transition", icon: "arrow", lines: ["Waiting --> Done : finish"] },
    { label: "Start", icon: "start", lines: ["[*] --> Waiting"] },
    { label: "End", icon: "end", lines: ["Done --> [*]"] },
    note,
  ],
  activity: [
    { label: "Step", icon: "step", lines: [":Next step;"] },
    { label: "Decision", icon: "decision", lines: ["if (Ready?) then (yes)", "  :Continue;", "else (no)", "  :Wait;", "endif"] },
    { label: "Note", icon: "note", lines: ["note right : Write the note here"] },
  ],
  component: [
    { label: "Component", icon: "component", lines: ["[Service]"] },
    { label: "Database", icon: "database", lines: ["database Store"] },
    { label: "Connection", icon: "arrow", lines: ["[Service] --> Store : reads"] },
    note,
  ],
  usecase: [
    { label: "Actor", icon: "actor", lines: ["actor Person"] },
    { label: "Use case", icon: "usecase", lines: ["(Do something)"] },
    { label: "Link", icon: "arrow", lines: ["Person --> (Do something)"] },
    note,
  ],
  er: [
    { label: "Entity", icon: "entity", lines: ["entity Item {", "  * id : number", "  --", "  name : text", "}"] },
    { label: "Relation", icon: "relation", lines: ["Item ||--o{ Entry"] },
    note,
  ],
  mindmap: [{ label: "Branch", icon: "branch", lines: ["** New branch"] }],
  other: [],
};

/** A C4 sheet only knows the parts of the file it includes. */
function c4Inserts(source: string): Insert[] {
  const level = c4Level(source);
  const parts: Insert[] = [
    { label: "Person", icon: "actor", lines: ['Person(person, "Person")'] },
    { label: "System", icon: "box", lines: ['System(system, "System")'] },
  ];
  if (level !== "context") {
    parts.push(
      { label: "Container", icon: "component", lines: ['Container(app, "App", "Technology")'] },
      { label: "Database", icon: "database", lines: ['ContainerDb(store, "Store", "Technology")'] },
    );
  }
  if (level === "component") parts.push({ label: "Component", icon: "component", lines: ['Component(part, "Part", "Technology")'] });
  if (level === "deployment") parts.push({ label: "Server", icon: "box", lines: ['Deployment_Node(server, "Server", "Technology") {', '  Container(service, "Service", "Technology")', "}"] });
  return [
    ...parts,
    { label: "Relation", icon: "arrow", lines: ['Rel(person, system, "Uses")'] },
    { label: "Boundary", icon: "group", lines: ['System_Boundary(area, "Area") {', '  System(inner, "Inner system")', "}"] },
    note,
  ];
}

/** Here a name may be used only below the line that makes it, and only once. */
function chenInserts(source: string): Insert[] {
  const lines = source.split("\n");
  const item = chen.freeName("Item", lines);
  const relates = chen.freeName("Relates", lines);
  const subtype = chen.freeName("Subtype", lines);
  const detail = chen.freeName("Detail", lines);
  const { relationship, entities, parent } = chen.nextToJoin(lines);
  const newItem = [`entity ${item} {`, "}"];
  const newRelates = [`relationship ${relates} {`, "}"];
  const boxes = entities.length ? entities : [item];
  return [
    { label: "Entity", icon: "rectangle", lines: [`entity ${item} {`, "  Number <<key>>", "  Name", "}"] },
    { label: "Relationship", icon: "decision", lines: newRelates },
    { label: "Attribute", icon: "usecase", lines: chen.shapesIn(lines).length ? [detail] : [`entity ${item} {`, `  ${detail}`, "}"] },
    {
      label: "Connection",
      icon: "join",
      lines: [
        ...(relationship ? [] : newRelates),
        ...(entities.length ? [] : newItem),
        ...boxes.map((name, i) => `${relationship ?? relates} ${i < boxes.length - 1 ? "-1-" : "-N-"} ${name}`),
      ],
    },
    {
      label: "Subtype",
      icon: "subtype",
      lines: [...(parent ? [] : newItem), `entity ${subtype} {`, "}", `${parent ?? item} ->- ${subtype}`],
    },
  ];
}

/** The names already used on a sheet, in order. */
function namesIn(source: string): string[] {
  const type = detectType(source);
  const lines = source.split("\n");
  const code = codeLines(lines);
  return lines.flatMap((line, i) => (code[i] ? scanLine(line, type).names.map((name) => name.text) : []));
}

/** A short name that is free, and that PlantUML does not take for a word of its own. */
function freeName(label: string, taken: string[]): string {
  const [first = "part", ...rest] = label.split(" ");
  const name = first.toLowerCase() + rest.map((word) => word[0]!.toUpperCase() + word.slice(1).toLowerCase()).join("");
  const isFree = (wanted: string) => !taken.includes(wanted) && !keyword.test(`${wanted} `);
  for (let count = 1; ; count++) {
    const wanted = count === 1 ? name : `${name}${count}`;
    if (isFree(wanted)) return wanted;
  }
}

export function azureInsert(service: AzureService, source: string): Insert {
  const id = freeName(service.label, namesIn(source));
  return {
    label: service.label,
    icon: "cloud",
    lines: [`${service.name}(${id}, "${service.label}", "${fullName(service)}")`],
    needs: missingIncludes(source, service),
  };
}

function azureInserts(source: string): Insert[] {
  const common = (name: string, label: string, icon: InsertIcon): Insert => ({ ...azureInsert(azureService(name), source), label, icon });
  const lines = source.split("\n");
  const parts = lines.flatMap((line) => readDeclaration(line, "azure")?.id.raw ?? []);
  const [from, to] = parts.length > 1 ? parts.slice(-2) : ["app", "store"];
  const area = freeName("area", namesIn(source));
  return [
    common("AzureFunction", "Function", "step"),
    common("AzureWebApp", "Web app", "component"),
    common("AzureSqlDatabase", "Database", "database"),
    common("AzureBlobStorage", "Storage", "box"),
    { label: "Connection", icon: "arrow", lines: [`${from} --> ${to} : uses`] },
    { label: "Group", icon: "group", lines: [`rectangle "Resource group" as ${area} {`, `  rectangle "Part" as ${freeName("part", namesIn(source))}`, "}"] },
    note,
  ];
}

export const insertsFor = (type: DiagramType, source: string): Insert[] =>
  type === "c4" ? c4Inserts(source) : type === "azure" ? azureInserts(source) : type === "chen" ? chenInserts(source) : inserts[type];

/** The line that new `!include` lines go below. */
export const includeAfter = (source: string) => source.split("\n").findLastIndex((line) => /^\s*(?:@start|!include|!theme|!define)/.test(line));

/** Adds something together with the `!include` lines it needs. */
export function addPart(source: string, cursorLine: number, { lines, needs = [] }: Insert): { source: string; line: number } {
  const all = source.split("\n");
  const top = includeAfter(source);
  all.splice(top + 1, 0, ...needs);
  const { after, text } = insertLines(all.join("\n"), cursorLine > top ? cursorLine + needs.length : cursorLine, lines);
  all.splice(after + 1, 0, ...text.split("\n"));
  return { source: all.join("\n"), line: after + lines.length };
}

/**
 * Works out where new lines go: after the cursor line, but always between the
 * @start and @end markers and below any library. When the cursor is in a class
 * or a note, they go below that. Lines are 0-based.
 */
export function insertLines(source: string, cursorLine: number, lines: string[]) {
  const existing = source.split("\n");
  const start = Math.max(
    existing.findIndex((line) => /^\s*@start/.test(line)),
    existing.findLastIndex((line) => /^\s*!include/.test(line)),
  );
  const end = existing.findIndex((line) => /^\s*@end/.test(line));
  const last = end < 0 ? existing.length - 1 : end - 1;
  const near = Math.max(start, Math.min(cursorLine, last));
  const write = (after: number, indent: string) => ({ after, text: lines.map((line) => indent + line).join("\n") });
  if (detectType(source) === "chen") {
    const { after, indent } = chen.placeInChen(existing, near, lines);
    return write(after, indent);
  }
  const after = Math.min(endOfBlock(existing, near), last);
  return write(after, after > start ? /^\s*/.exec(existing[after] ?? "")![0] : "");
}
