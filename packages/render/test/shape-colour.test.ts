import { afterAll, describe, expect, test } from "vitest";
import { arrowsFor, colourOf, coloursFor, detectType, setColour, type Target } from "../../puml/src/index.ts";
import { ServerRenderer } from "../src/server.ts";
import { body, done, draw as drawWith, drawings, uml } from "./shapes.ts";

const renderer = new ServerRenderer();
afterAll(() => renderer.close());
const draw = (source: string) => drawWith(renderer, source);

// In C4 the colour says what kind of part something is, and Azure icons have their own.
describe.each(drawings.filter(([type]) => type !== "c4" && type !== "azure"))("%s: %#", (type, source) => {
  test("every part takes a colour, and gives it back", async () => {
    const before = await draw(source);
    for (const name of before.names) {
      const target: Target = { kind: "part", name };
      const [one, two] = coloursFor("part").map(({ code }) => code) as [string, string];
      const first = done(setColour(source, type, target, one));
      const drawn = await draw(first.source);
      expect(drawn.svg.toUpperCase(), name).toContain(one);
      expect(drawn.places, `${name} moved something`).toEqual(before.places);
      expect(colourOf(first.source, type, target)).toBe(one);
      const second = done(setColour(first.source, type, target, two));
      // An oval has "#back:" in front of the digits.
      expect(second.source).toBe(first.source.replace(one.slice(1), two.slice(1)));
      const cleared = done(setColour(first.source, type, target, null));
      expect(cleared.source).not.toContain("#");
      expect((await draw(cleared.source)).places).toEqual(before.places);
    }
  });

  test("every arrow takes a colour, and gives it back", async () => {
    const before = await draw(source);
    const code = coloursFor("arrow")[0]!.code;
    for (const line of before.arrows) {
      const target: Target = { kind: "arrow", line };
      const result = done(setColour(source, type, target, code));
      const drawn = await draw(result.source);
      expect(drawn.svg.toUpperCase()).toContain(code);
      expect([drawn.names, drawn.arrows]).toEqual([before.names, before.arrows]);
      expect(detectType(result.source)).toBe(detectType(source));
      expect(colourOf(result.source, type, target)).toBe(code);
      expect(done(setColour(result.source, type, target, null)).source).toBe(source);
    }
  });
});

describe("colours", () => {
  const paint = (code: string, target: Target, colour: string | null = "#ABCDEF") => {
    const source = uml(code);
    const result = setColour(source, detectType(source), target, colour);
    return "refused" in result ? result.refused : body(result.source);
  };
  test("go where PlantUML looks for them", async () => {
    const cases: [string, string, string][] = [
      ['class "My #1 cat" as Cat <<pet>> extends Pet {\n}', "Cat", 'class "My #1 cat" as Cat <<pet>> #ABCDEF extends Pet {\n}'],
      ["class Cat #pink ##blue {\n}", "Cat", "class Cat #ABCDEF ##blue {\n}"],
      ["participant Bob order 10\nBob -> Al", "Bob", "participant Bob order 10 #ABCDEF\nBob -> Al"],
      ["Ann -> Bob : hi", "Bob", "participant Ann\nparticipant Bob #ABCDEF\nAnn -> Bob : hi"],
      ["state Empty : nothing\n[*] --> Empty", "Empty", "state Empty #ABCDEF : nothing\n[*] --> Empty"],
    ];
    for (const [before, name, after] of cases) {
      expect(paint(before, { kind: "part", name })).toBe(after);
      await draw(uml(after));
    }
  });
  test("keep the order of states, also inside another state", async () => {
    expect(paint("[*] --> A\nA --> B\nA --> C", { kind: "part", name: "C" })).toBe("[*] --> A\nA --> B\nstate A\nstate B\nstate C #ABCDEF\nA --> C");
    const nested = paint("state Out {\n  [*] --> A\n  A --> B\n}\nOut --> Z", { kind: "part", name: "Out.B" });
    expect(nested).toBe("state Out {\n  [*] --> A\n  state A\n  state B #ABCDEF\n  A --> B\n}\nOut --> Z");
    await draw(uml(nested));
  });
  test("say nothing about notes with a name", () => {
    const source = uml('class Cat\nnote "hi" as N1\nN1 .. Cat');
    expect(colourOf(source, "class", { kind: "part", name: "N1" })).toBeUndefined();
    expect(paint(body(source), { kind: "part", name: "N1" })).toContain("made by the code around it");
  });
  test("leave other arrow options alone", () => {
    const arrow: Target = { kind: "arrow", line: 1 };
    expect(paint("Cat -[#red,dashed]-> Dog\nclass Cat", arrow)).toBe("Cat -[#ABCDEF,dashed]-> Dog\nclass Cat");
    expect(paint("Cat -[#red,dashed]-> Dog\nclass Cat", arrow, null)).toBe("Cat -[dashed]-> Dog\nclass Cat");
    expect(paint("Cat <|-down- Dog\nclass Cat", arrow)).toBe("Cat <|-[#ABCDEF]down- Dog\nclass Cat");
  });
  test("do not overwrite a style with several parts", () => {
    expect(paint("class Cat #back:pink;line:blue", { kind: "part", name: "Cat" })).toContain("style of its own");
  });
  test("work on every kind of arrow the site offers", async () => {
    for (const type of ["sequence", "class", "state", "component", "usecase", "er"] as const) {
      const start = { sequence: "participant A\nparticipant B", class: "class A\nclass B", state: "state A\nstate B", component: "component A\ncomponent B", usecase: "usecase A\nusecase B", er: "entity A {\n}\nentity B {\n}" }[type];
      for (const { code } of arrowsFor(type)) {
        const source = uml(`${start}\nA ${code} B : x`);
        const line = source.split("\n").length - 2;
        const { svg } = await draw(done(setColour(source, type, { kind: "arrow", line }, "#ABCDEF")).source);
        expect(svg.toUpperCase(), `${type} ${code}`).toContain("#ABCDEF");
      }
    }
  });
});
