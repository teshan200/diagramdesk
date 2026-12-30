import { describe, expect, test } from "vitest";
import { detectType, findProblem, insertLines, insertsFor, starters } from "../src/index.ts";

const uml = (body: string) => `@startuml\n${body}\n@enduml`;

describe("detectType", () => {
  test.each(starters.map((starter) => [starter.type, starter.source]))("recognises the %s starter", (type, source) => {
    expect(detectType(source)).toBe(type);
  });
  test.each([
    ["sequence", uml("A -> B")],
    ["sequence", uml("Alice -[#red]> Bob : hi")],
    ["class", uml("A <|-- B")],
    ["state", uml("[*] --> Idle")],
    ["usecase", uml("User --> (Log in)")],
    ["component", uml("[Web] --> [API]")],
    ["other", uml("")],
    ["other", "@startgantt\n[Task] lasts 3 days\n@endgantt"],
    ["sequence", uml("' class Hidden\n/' class Also '/\nA -> B")],
  ])("reads %s from code", (type, source) => {
    expect(detectType(source)).toBe(type);
  });
});

describe("insertLines", () => {
  test("stays out of classes, notes and comments", () => {
    const source = "@startuml\nclass Cat {\n  name\n}\nnote as N1\n  Hi\nend note\n/' Not\nnow '/\npackage Pets {\n  class Dog {\n    name\n  }\n}\n@enduml";
    const under = (cursor: number) => insertLines(source, cursor, ["class New"]);
    for (const cursor of [1, 2, 3]) expect(under(cursor)).toEqual({ after: 3, text: "class New" });
    for (const cursor of [4, 5, 6]) expect(under(cursor)).toEqual({ after: 6, text: "class New" });
    expect(under(7)).toEqual({ after: 8, text: "class New" });
    // A package can hold other parts, so there the line goes right below.
    expect(under(9)).toEqual({ after: 9, text: "class New" });
    for (const cursor of [10, 11, 12]) expect(under(cursor)).toEqual({ after: 12, text: "  class New" });
    expect(insertLines("@startuml\nclass Cat {\n  name\n@enduml", 1, ["X"]).after).toBe(2);
  });
  const source = "@startuml\nactor A\n  A -> B\n@enduml\n";
  test("goes after the cursor and keeps its indent", () => {
    expect(insertLines(source, 2, ["B -> A"])).toEqual({ after: 2, text: "  B -> A" });
  });
  test("never lands outside the start and end markers", () => {
    expect(insertLines(source, 4, ["X"]).after).toBe(2);
    expect(insertLines("' note\n@startuml\n@enduml", 0, ["X"]).after).toBe(1);
  });
});

test("an ordinary drawing is not a problem", () => {
  expect(findProblem("<svg><text>From here (line 4)</text></svg>")).toBeNull();
});

test("every type with a starter offers something to insert", () => {
  for (const { type, source } of starters) expect(insertsFor(type, source).length).toBeGreaterThan(0);
});
