import { expect, test } from "vitest";
import { argument, arrowText, readCall } from "../src/c4.ts";
import {
  arrowLabel, colourOf, connectParts, deleteArrow, deletePart, detectType, insertLines, insertsFor, partName, renamePart, setArrowLabel,
  setColour, suggest, useShippedLibraries,
} from "../src/index.ts";

const sheet = (body: string, file = "Container") => `@startuml\n!include <C4/C4_${file}>\n${body}\n@enduml`;
const bodyOf = (result: { source: string } | { refused: string }) =>
  "refused" in result ? result.refused : result.source.split("\n").slice(2, -1).join("\n");

test("reads calls, also with commas and brackets in the text", () => {
  const call = readCall('  Rel(a, b, "Asks, (twice)", $techn="x, y")')!;
  expect(call.args.map(({ value }) => value.text)).toEqual(["a", "b", "Asks, (twice)", "x, y"]);
  expect(argument(call, "techn", 3)!.text).toBe("x, y");
  expect(arrowText(readCall('RelIndex(Index(), a, b, "Third")')!)!.text).toBe("Third");
  expect(readCall("SHOW_LEGEND()")).toEqual({ word: "SHOW_LEGEND", kind: "other", args: [] });
  expect(readCall('Person(a, "not closed')).toBeNull();
  expect(readCall("Cat --> Dog : (x)")).toBeNull();
});

test("knows a C4 sheet by what it includes", () => {
  expect(detectType(sheet('Person(a, "A")'))).toBe("c4");
  expect(detectType("@startuml\n!include <C4/C4>\n@enduml")).toBe("c4");
  const web = "@startuml\n!include https://raw.githubusercontent.com/plantuml-stdlib/C4-PlantUML/master/C4_Context.puml\nPerson(a, \"A\")\n@enduml";
  expect(detectType(web)).toBe("c4");
  expect(useShippedLibraries(web)).toBe('@startuml\n!include <C4/C4_Context>\nPerson(a, "A")\n@enduml');
  expect(useShippedLibraries("!include https://example.com/C4_Context.puml")).toContain("example.com");
  expect(detectType("@startuml\nclass C4_Context\n@enduml")).toBe("class");
});

test("renames what is shown and keeps the short name", () => {
  const source = sheet('Person(a, "Ann, (boss)", "Runs it")\nSystem(b, $label="Shop")\nRel(a, b, "Uses")\nRel(a, c, "Calls")');
  expect(partName(source, "c4", "a")).toBe("Ann, (boss)");
  expect(bodyOf(renamePart(source, "c4", "a", "Bo Ek"))).toContain('Person(a, "Bo Ek", "Runs it")\n');
  expect(bodyOf(renamePart(source, "c4", "area.b", "Store"))).toContain('System(b, $label="Store")');
  expect(bodyOf(renamePart(source, "c4", "c", "Bank"))).toContain('Rel(a, Bank, "Calls")');
  expect(bodyOf(renamePart(source, "c4", "c", "The bank"))).toContain("Only an arrow mentions this");
});

test("labels, connects and deletes arrows", () => {
  const source = sheet('Person(a, "A")\nSystem(b, "B")\nRel(a, b, "Uses, a lot", "HTTPS")\nRel(a, b)\nLay_R(a, b)');
  expect(arrowLabel(source, "c4", 4)).toBe("Uses, a lot");
  expect(arrowLabel(source, "c4", 6)).toBeNull();
  expect(bodyOf(setArrowLabel(source, "c4", 4, "Asks"))).toContain('Rel(a, b, "Asks", "HTTPS")');
  expect(bodyOf(setArrowLabel(source, "c4", 5, "Asks"))).toContain('\nRel(a, b, "Asks")');
  expect(bodyOf(setArrowLabel(source, "c4", 4, 'Say "hi"'))).toContain("cannot contain quotes");
  expect(bodyOf(connectParts(source, "c4", "b", "a", "Rel"))).toMatch(/\nRel\(b, a, ""\)$/);
  expect(bodyOf(deleteArrow(source, "c4", 4))).toBe('Person(a, "A")\nSystem(b, "B")\nRel(a, b)\nLay_R(a, b)');
  expect(deletePart(source, "c4", "b", 3)).toMatchObject({ arrows: 2 });
  expect(bodyOf(deletePart(source, "c4", "b", 3))).toBe('Person(a, "A")');
  expect(bodyOf(deletePart(sheet('SHOW_LEGEND()\nPerson(a, "A")'), "c4", "a", 3))).toContain("last part");
  expect(bodyOf(deletePart(sheet('System_Boundary(s, "S") {\n  System(b, "B")\n}'), "c4", "s", 2))).toContain("Other parts sit inside");
});

test("new parts go below the library, which has to come first", () => {
  expect(insertLines(sheet('Person(a, "A")'), 0, ["x"]).after).toBe(1);
  expect(insertLines(sheet('Person(a, "A")'), 2, ["x"]).after).toBe(2);
});

test("leaves colours alone, because they show the kind of part", () => {
  const source = sheet('Person(a, "A")\nRel(a, b, "x")');
  expect(colourOf(source, "c4", { kind: "part", name: "a" })).toBeUndefined();
  expect(colourOf(source, "c4", { kind: "arrow", line: 3 })).toBeUndefined();
  expect(bodyOf(setColour(source, "c4", { kind: "part", name: "a" }, "#CFE3C4"))).toContain("Change that in the code");
});

test("offers only what the included file knows", () => {
  const labels = (file: string) => insertsFor("c4", sheet("", file)).map(({ label }) => label);
  expect(labels("Context")).not.toContain("Container");
  expect(labels("Container")).toContain("Container");
  expect(labels("Component")).toContain("Component");
  expect(labels("Deployment")).toContain("Server");
  const words = (typed: string, file = "Container") => {
    const source = sheet(`Person(ann, "Boss")\nSystem(shop, "Shop")\n${typed}`, file);
    return suggest(source, 4, typed.length)?.options.map(({ text }) => text) ?? null;
  };
  expect(words("con")).toEqual(["Container", "ContainerDb", "ContainerQueue", "Container_Ext"]);
  expect(words("con", "Context")).toBeNull();
  expect(words("Rel(")).toEqual(["ann", "shop"]);
  expect(words("Rel(ann, bo")).toEqual(["ann"]);
  expect(words('Rel(ann, shop, "a')).toBeNull();
  expect(words("!inc")).toContain("!include <C4/C4_Context>");
});
