import { afterAll, describe, expect, test } from "vitest";
import { findProblem, starters, suggest, type Suggestion } from "../../puml/src/index.ts";
import { ServerRenderer } from "../src/server.ts";

const renderer = new ServerRenderer();
afterAll(() => renderer.close());

/** Puts each suggestion in the code and fills its gap, the way someone would. */
async function draws(source: string, typed: string, fill: (option: Suggestion) => string, at = source.trimEnd().split("\n").length - 1) {
  const lines = source.trimEnd().split("\n");
  const { from, options } = suggest(lines.toSpliced(at, 0, typed).join("\n"), at, typed.length, true)!;
  const broken: string[] = [];
  for (const option of options) {
    const insert = option.insert ?? option.text;
    const cursor = option.cursor ?? insert.length;
    const text = typed.slice(0, from) + insert.slice(0, cursor) + fill(option) + insert.slice(cursor);
    const problem = findProblem(await renderer.render(lines.toSpliced(at, 0, text).join("\n")));
    if (problem) broken.push(`${text}\n${problem.message}`);
  }
  expect(broken).toEqual([]);
  return options.length;
}

describe.each(starters.filter(({ type }) => type !== "mindmap").map((starter) => [starter.type, starter.source] as const))("%s", (type, source) => {
  const first = suggest(source, source.trimEnd().split("\n").length - 1, 0, true);
  test("every word at the start of a line gives code that draws", async () => {
    const name = /^(?:actor|participant|class|entity|\[)[ ]?"?([\w ]+)/m.exec(source)?.[1] ?? "Empty";
    const fills: Record<string, string> = {
      skinparam: "shadowing true", Rel: "owner, site, \"x\")'", BiRel: "owner, site, \"x\")'", activate: name, destroy: name, note: type === "sequence" ? `over ${name} : hi` : "as N9\nhi\nend note",
    };
    const shown = new Set(["left to right direction", "autonumber", "start", "stop", "end"]);
    const count = await draws(source, "", (option) => {
      if (shown.has(option.text) || option.text.startsWith("hide") || option.text.endsWith("()")) return "";
      if (option.text === "deactivate") return `${name}\n`;
      // A name on its own is the start of an arrow.
      if (type === "chen" && !option.insert) return ` -1- ${option.text === "Adopts" ? "Dog" : "Adopts"}`;
      if (!option.detail || !option.insert) return type === "state" ? " --> Zebra" : ` ${type === "er" ? "||--||" : "-->"} ${option.text === "[*]" ? "Zebra" : option.text}`;
      return fills[option.text] ?? "Zebra";
    });
    expect(count).toBeGreaterThan(3);
  });
  test("settings and themes draw", async () => {
    await draws(source, "skinparam ", (option) => (option.insert?.endsWith("#") ? "LightBlue" : ""));
    if (type === "sequence") await draws(source, "!theme ", () => "");
  });
  test("offers something when asked on the last line", () => expect(first === null || first.options.length > 0).toBe(true));
});

test("lines, counts, names, kinds and colours draw in a Chen diagram", async () => {
  const source = "@startchen\nentity Cat {\n}\nentity Dog {\n}\nrelationship Chases {\n}\n@endchen";
  expect(await draws(source, "Cat ", (option) => (option.text === "->-" ? "Dog" : "Chases"))).toBe(5);
  expect(await draws(source, "Chases -N- ", () => "")).toBe(2);
  expect(await draws(source, "Cat ->- ", (option) => (option.insert ? "Dog" : ""))).toBe(3);
  expect(await draws(source, "Cat ->- d { D", (option) => (option.text === "Dog" ? " }" : ""))).toBe(1);
  await draws(source, "entity Fox <<", () => " {\n}");
  await draws(source, "relationship Eats <", () => " {\n}");
  await draws(source, "Cat -1- Chases #light", () => "");
  // On the second line, which is inside the first box.
  expect(await draws(source, "  Name <<", () => "", 2)).toBe(3);
  await draws(source, "  Name <<key>> #light", () => "", 2);
});
test("every colour draws", async () => {
  await draws("@startuml\nclass Cat\n@enduml", "class Fox #", () => "");
});
test("every place for a note draws", async () => {
  await draws("@startuml\nAnn -> Bob\n@enduml", "note ", (option) => (option.cursor ? "hi" : "Bob : hi"));
  await draws("@startuml\nclass Cat\nclass Dog\nCat --> Dog\n@enduml", "note ", (option) => (option.cursor ? "hi" : "Cat : hi"));
});
