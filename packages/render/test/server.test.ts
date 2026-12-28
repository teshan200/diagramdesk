import { afterAll, describe, expect, test } from "vitest";
import { addPart, findProblem, insertLines, insertsFor, starters } from "../../puml/src/index.ts";
import { MAX_SOURCE_BYTES, ServerRenderer } from "../src/server.ts";

const renderer = new ServerRenderer();
afterAll(() => renderer.close());

const uml = (body: string) => `@startuml\n${body}\n@enduml`;

function linked(svg: string): Record<string, number> {
  const parts = [...svg.matchAll(/data-qualified-name="([^"]+)"[^>]*data-source-line="(\d+)"/g)];
  return Object.fromEntries(parts.map((part) => [part[1], Number(part[2])]));
}

describe("starters", () => {
  test.each(starters.map((starter) => [starter.type, starter]))("%s draws, and so does it with every insert", async (type, starter) => {
    expect(findProblem(await renderer.render(starter.source))).toBeNull();
    for (const insert of insertsFor(type, starter.source)) {
      const lines = starter.source.split("\n");
      // The line before @end, where every diagram type accepts another entry.
      const { after, text } = insertLines(starter.source, lines.length, insert.lines);
      if (type === "activity" && lines[after] === "stop") lines[after] = "";
      lines.splice(after + 1, 0, text);
      const whole = insert.needs?.length ? addPart(starter.source, lines.length, insert).source : lines.join("\n");
      const svg = await renderer.render(whole);
      expect(findProblem(svg), insert.label).toBeNull();
    }
  });
});

describe("links between drawing and code", () => {
  test("survive comments", async () => {
    const svg = await renderer.render(uml("' c\n\nclass Foo\n/' a\nb '/\nclass Bar"));
    expect(linked(svg)).toEqual({ Foo: 3, Bar: 6 });
  });
  test("use the alias for a renamed participant", async () => {
    expect(linked(await renderer.render(uml('participant "Web App" as W\nW -> DB')))).toMatchObject({ W: 1, DB: 2 });
  });
  test("survive conditions and variables", async () => {
    const svg = await renderer.render(uml('!$x = "Foo"\n!if (1==1)\nclass $x\n!endif\nclass Bar'));
    expect(linked(svg)).toEqual({ Foo: 3, Bar: 5 });
  });
});

test("text carries the width it was laid out with", async () => {
  const svg = await renderer.render(uml("!theme plain\nclass WWWWWWWW\nclass iiiiiiii"));
  const width = (name: string) => Number(new RegExp(`textLength="([\\d.]+)"[^>]*>${name}<`).exec(svg)?.[1]);
  expect(width("WWWWWWWW")).toBeGreaterThan(width("iiiiiiii") * 2);
});

describe("limits", () => {
  test("names the broken line", async () => {
    expect(findProblem(await renderer.render(uml("A -> B\nfoo ((")))).toEqual({ line: 3, message: "not valid PlantUML" });
  });
  test.each(["C:/Windows/win.ini", "/etc/passwd", "https://example.com/a.puml"])("refuses to include %s", async (path) => {
    const problem = findProblem(await renderer.render(uml(`!include ${path}\nclass A`)));
    expect(problem?.message).toContain("cannot include");
  });
  test("refuses very large input", async () => {
    await expect(renderer.render("x".repeat(MAX_SOURCE_BYTES + 1))).rejects.toMatchObject({ reason: "too-large" });
  });
  test("stops a slow drawing and still draws the next one", async () => {
    const impatient = new ServerRenderer({ timeoutMs: 2500 });
    const links = Array.from({ length: 900 }, (_, i) => `A${i} --> A${(i * 7) % 900}\nA${i} --> A${(i * 13 + 5) % 900}`);
    const slow = impatient.render(uml(`class A0\n${links.join("\n")}`));
    const next = impatient.render(uml("class Fine"));
    await expect(slow).rejects.toMatchObject({ reason: "timeout" });
    expect(linked(await next)).toEqual({ Fine: 1 });
    await impatient.close();
  });
});
