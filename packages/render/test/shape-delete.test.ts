import { afterAll, describe, expect, test } from "vitest";
import { addNote, deleteArrow, deletePart, detectType, type Target } from "../../puml/src/index.ts";
import { ServerRenderer } from "../src/server.ts";
import { body, done, draw as drawWith, drawings, uml, wordsOn } from "./shapes.ts";

const renderer = new ServerRenderer();
afterAll(() => renderer.close());
const draw = (source: string) => drawWith(renderer, source);

describe.each(drawings)("%s: %#", (type, source) => {
  test.skipIf(type === "chen")("every part and arrow takes a note", async () => {
    const before = await draw(source);
    const targets: Target[] = [
      ...before.names.map((name): Target => ({ kind: "part", name })),
      ...before.arrows.map((line): Target => ({ kind: "arrow", line })),
    ];
    for (const target of targets) {
      const result = done(addNote(source, type, target, "Ask: why?"));
      const { svg, names, lineOf } = await draw(result.source);
      expect(wordsOn(svg), result.source).toContain("Ask: why?");
      const note = names.find((name) => !before.names.includes(name));
      if (note) expect(done(deletePart(result.source, type, note, lineOf(note))).source).toBe(source);
    }
  });

  test("deleting an arrow removes just that", async () => {
    const before = await draw(source);
    for (const line of before.arrows) {
      const after = await draw(done(deleteArrow(source, type, line)).source);
      expect([[...after.names].sort(), after.arrows.length], source.split("\n")[line]).toEqual([[...before.names].sort(), before.arrows.length - 1]);
    }
  });

  test("deleting a part removes just that and its arrows", async () => {
    const before = await draw(source);
    for (const name of before.names) {
      const result = done(deletePart(source, type, name, before.lineOf(name)));
      const after = await draw(result.source);
      expect([...after.names].sort(), name).toEqual(before.names.filter((other) => other !== name && !(type === "chen" && other.startsWith(`${name}/`))).sort());
      expect(after.arrows.length).toBe(before.arrows.length - result.arrows);
    }
  });
});

describe("deleting", () => {
  const remove = (code: string, name: string, type = detectType(uml(code))) => {
    const result = deletePart(uml(code), type, name, 1);
    return "refused" in result ? result.refused : body(result.source);
  };
  test("takes members, notes and settings of the part along, and nothing that only looks alike", () => {
    expect(remove("class Cat {\n  +friend: Dog\n}\nclass Dog {\n  +bark()\n}\nnote right of Dog\n  Dog loves Cat\nend note\nCat --> Dog\nhide Dog methods\n' Dog\nclass Dogma", "Dog")).toBe(
      "class Cat {\n  +friend: Dog\n}\n' Dog\nclass Dogma",
    );
    expect(remove("class Cat extends Pet\nclass Dog extends Pet, Friend {\n}\nclass Pet", "Pet")).toBe("class Cat\nclass Dog extends Friend {\n}");
    expect(remove("Ann -> Bob : hi\nnote right : wave\nactivate Bob\nBob -> Cy\ndeactivate Bob\nnote over Bob, Cy : both", "Bob")).toBe(
      "participant Ann\nnote over Cy : both",
    );
    expect(remove("state Empty : nothing here\nEmpty : really\n[*] --> Empty\nEmpty --> Full", "Empty")).toBe("state Full");
  });
  test("says why it cannot", () => {
    expect(remove("package Shop {\n  [Till]\n}", "Shop")).toContain("Other parts sit inside");
    expect(remove("class Cat", "Cat")).toContain("last part");
    expect(remove("class Cat", "Dog")).toContain("made by the code around it");
    const call = uml("Ann -> Bob ++ : ask\nreturn answer");
    expect(deleteArrow(call, "sequence", 1)).toEqual({ refused: expect.stringContaining('"return"') });
    expect(body(done(deleteArrow(call, "sequence", 2)).source)).toBe("Ann -> Bob ++ : ask");
  });
  test("takes a named note with its line", () => {
    expect(remove('class Cat\nnote "hi" as N1\nN1 .. Cat', "N1")).toBe("class Cat");
    expect(remove("class Cat\nnote as N1\n  hi\nend note\nN1 .. Cat", "N1")).toBe("class Cat");
  });
  test("counts what went with it", () => {
    expect(deletePart(uml("class Cat\nclass Dog\nCat --> Dog\nDog --> Cat\nnote left of Dog : woof"), "class", "Dog", 2)).toMatchObject({ arrows: 2, notes: 1 });
  });
  test("finds a note from any line inside it", async () => {
    const code = uml("class Cat\nnote left of Cat\n  one\n  two\nend note\nclass Dog");
    const { names, lineOf } = await draw(code);
    const note = names.find((name) => name.startsWith("GMN"))!;
    expect(body(done(deletePart(code, "class", note, lineOf(note))).source)).toBe("class Cat\nclass Dog");
  });
});
