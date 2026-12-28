import type { DiagramType } from "./detect.ts";

export type InsertIcon =
  | "actor" | "box" | "arrow" | "return" | "note" | "group" | "class" | "interface"
  | "inherit" | "state" | "start" | "end" | "step" | "decision" | "component"
  | "database" | "usecase" | "entity" | "relation" | "branch";

export interface Insert {
  label: string;
  icon: InsertIcon;
  lines: string[];
}

const note: Insert = {
  label: "Note",
  icon: "note",
  lines: ["note as N1", "  Write the note here", "end note"],
};

const inserts: Record<DiagramType, Insert[]> = {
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

export const insertsFor = (type: DiagramType): Insert[] => inserts[type];

/**
 * Works out where new lines go: after the cursor line, but always between the
 * @start and @end markers. Lines are 0-based.
 */
export function insertLines(source: string, cursorLine: number, lines: string[]) {
  const existing = source.split("\n");
  const start = existing.findIndex((line) => /^\s*@start/.test(line));
  const end = existing.findIndex((line) => /^\s*@end/.test(line));
  const last = end < 0 ? existing.length - 1 : end - 1;
  const after = Math.max(start, Math.min(cursorLine, last));
  const indent = after > start ? /^\s*/.exec(existing[after] ?? "")![0] : "";
  return { after, text: lines.map((line) => indent + line).join("\n") };
}
