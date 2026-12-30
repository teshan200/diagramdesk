import { afterAll, describe, expect, test } from "vitest";
import {
  addAttribute, addNote, arrowLabel, arrowsBetween, chenKinds, colourOf, coloursFor, connectParts, deleteArrow, deletePart, detectType,
  insertLines, insertsFor, partName, renamePart, setArrowLabel, setChenKind, setColour, starters, type Target,
} from "../../puml/src/index.ts";
import { ServerRenderer } from "../src/server.ts";
import { body, done, draw as drawWith, wordsOn } from "./shapes.ts";

const renderer = new ServerRenderer();
afterAll(() => renderer.close());
const draw = (source: string) => drawWith(renderer, source);

const chen = (code: string) => `@startchen\n${code}\n@endchen`;
const starter = starters.find(({ type }) => type === "chen")!.source;
const part = (name: string): Target => ({ kind: "part", name });
const at = (source: string, text: string) => source.split("\n").findIndex((line) => line.includes(text));

const family = chen(`entity Parent {
  Name {
    First
    Last
  }
}
entity "Small child" as Child <<weak>> {
}
entity Teen {
}
relationship Has <<identifying>> {
}
Has -1- Parent
Has =N= Child
Parent ->- d { Child, Teen }
Teen -<- Parent`);

/** What is written inside each shape, by its name. */
const written = (svg: string) =>
  Object.fromEntries([...svg.matchAll(/<g class="entity" data-qualified-name="([^"]+)"[^>]*>(.*?)<\/g>/g)].map((m) => [m[1]!, wordsOn(m[2]!)]));

describe("links between the drawing and the code", () => {
  test("every box, diamond and oval knows its name and line", async () => {
    expect(detectType(starter)).toBe("chen");
    const { svg, names, lineOf, arrows } = await draw(starter);
    expect(names).toEqual(["Person", "Person/Email", "Person/Phone", "Dog", "Dog/Chip", "Dog/Born", "Dog/Age", "Adopts", "Adopts/Date"]);
    for (const name of names) {
      expect(starter.split("\n")[lineOf(name)], name).toContain(name.split("/").at(-1));
      expect(written(svg)[name]).toBe(name.split("/").at(-1));
    }
    expect(arrows).toEqual([at(starter, "-1-"), at(starter, "-N-")]);
    // The line to an attribute belongs to the attribute.
    expect(svg).toMatch(new RegExp(`<g class="stem" data-qualified-name="Dog/Born"[^>]*data-source-line="${at(starter, "  Born")}"`));
  });

  test("also among comments, titles, labels, parts in parts and circles", async () => {
    const source = chen(`title The Teen, a title
' entity Hidden {
/' entity Also {
'/
skinparam backgroundColor #EEEEEE
left to right direction

entity Shop {

  ' not Shown
  "Size (m²)" as size : INTEGER <<key>>
  Address : VARCHAR {
    Street
  }
}
legend
  entity Other {
end legend
${body(family)}
entity Shop {
  Late
}`);
    const { svg, names, lineOf } = await draw(source);
    const shown = written(svg);
    expect(shown).toMatchObject({ Shop: "Shop", "Shop/size": "Size (m²)", "Shop/Address": "Address : VARCHAR", "Shop/Address/Street": "Street", "Parent/Name/Last": "Last", Child: "Small child", "Shop/Late": "Late" });
    expect(names).toHaveLength(12);
    for (const name of names) expect(source.split("\n")[lineOf(name)]).toContain(name.split("/").at(-1));
    // The circle belongs to the line of code that joins the kinds.
    expect(svg).toMatch(new RegExp(`<g class="link" data-source-line="${at(source, "->- d")}"><circle`));
  });

  test("also below a legend of one line", async () => {
    const { svg, names } = await draw(chen("legend Dogs only\nentity A {\n}\nentity B {\n}"));
    expect(names).toEqual(["A", "B"]);
    expect(wordsOn(svg)).toContain("Dogs only");
  });

  test("are left out when the code is made by other code", async () => {
    for (const code of ["!foreach $i in [1, 2]\nentity E$i {\n}\n!endfor", "!if (1 == 2)\nentity Z {\n}\n!endif\nentity A {\n}", "!define T entity\nT A {\n}\nentity B {\n}", "!define Cat Dog\nentity Cat {\n}"]) {
      const { svg, names } = await draw(chen(code));
      expect(names, code).toEqual([]);
      expect(svg).toContain("<rect");
    }
  });
});

describe("names", () => {
  const rename = (code: string, name: string, text: string) => {
    const result = renamePart(chen(code), "chen", name, text);
    return "refused" in result ? result.refused : body(result.source);
  };
  test("change in every line that uses them, and nowhere else", () => {
    expect(rename("entity A {\n  A\n}\nentity AB {\n}\nrelationship R {\n}\nR -1- A\nR -N- AB\nA ->- d { AB, A }", "A", "Zoo")).toBe(
      "entity Zoo {\n  A\n}\nentity AB {\n}\nrelationship R {\n}\nR -1- Zoo\nR -N- AB\nZoo ->- d { AB, Zoo }",
    );
    expect(rename("entity A {\n  x\n}\nentity B {\n  x\n}\nentity A {\n  y\n}", "A", "C")).toBe("entity C {\n  x\n}\nentity B {\n  x\n}\nentity C {\n  y\n}");
    expect(rename("entity A {\n  x\n}\nentity B {\n  x\n}", "B/x", "y")).toBe("entity A {\n  x\n}\nentity B {\n  y\n}");
  });
  test("of boxes with spaces are only shown, and keep their short form", () => {
    expect(rename("entity A {\n}\nrelationship R {\n}\nR -1- A", "A", "Big house")).toBe('entity "Big house" as A {\n}\nrelationship R {\n}\nR -1- A');
    expect(rename('entity "Big house" as A <<weak>> {\n}', "A", "Hut")).toBe('entity "Hut" as A <<weak>> {\n}');
    expect(partName(chen('entity "Big house" as A {\n}'), "chen", "A")).toBe("Big house");
  });
  test("that clash are refused, with the reason", () => {
    expect(rename("entity A {\n}\nrelationship B {\n}", "A", "B")).toBe('There is already something called "B".');
    expect(rename("entity A {\n  x\n  y\n}", "A/x", "y")).toBe('There is already something called "y" here.');
    expect(rename("entity A {\n}", "A", " ")).toContain("empty");
    expect(rename("entity A {\n}", "A", 'x" as y')).toContain("quotes");
    expect(rename("entity A {\n}", "Z", "x")).toContain("made by the code around it");
  });
  // Several of these would change the whole sheet, or stop the engine, when written as they are.
  test.each([
    "First name", "Size (cm)", "paid?", "in/out", "50% off", "a: b", "no #1", "x << y", "{x}", "caffè", "名前", "first.name", "2", "entity", "}", "title",
    "title of book", "header text", "left header", "left header text", "footer text", "caption x", "scale 2", "scale max 200", "scale factor", "mainframe x",
    "skinparam x", "skinparam a b", "left to right direction", "top to bottom direction", "hide me", "show all", "legend", "legend x", "note", "end", "as", "x as y", "relationship x", "!x", "'x", "@x", "R -1- A",
  ])("an attribute can be called %s", async (words) => {
    for (const source of [done(addAttribute(starter, "Dog", words)).source, done(renamePart(starter, "chen", "Dog/Born", words)).source]) {
      const { svg, names } = await draw(source);
      const own = names.filter((name) => name.startsWith("Dog/") && !["Dog/Chip", "Dog/Born", "Dog/Age"].includes(name));
      expect(own, source).toHaveLength(1);
      const shown = written(svg)[own[0]!]!.replaceAll("&lt;", "<");
      expect(shown).toBe(words);
      expect(partName(source, "chen", own[0]!)).toBe(words);
      expect(svg).not.toContain('class="title"');
    }
  });
});

describe("lines", () => {
  const four = chen("entity A {\n}\nentity B {\n}\nrelationship R {\n}\nrelationship S {\n}");
  test.each([["A", "B"], ["B", "A"], ["A", "A"], ["A", "R"], ["R", "A"]])("from %s to %s of every kind draw", async (from, to) => {
    const kinds = arrowsBetween(four, "chen", from, to);
    expect(kinds.length).toBeGreaterThan(2);
    for (const { label, code } of kinds) {
      const result = done(connectParts(four, "chen", from, to, code));
      const { names, arrows } = await draw(result.source);
      const added = result.source.split("\n").length - four.split("\n").length;
      expect([names.length, arrows.length], label).toEqual("madePart" in result ? [5, 2] : [4, 1]);
      expect(added).toBe("madePart" in result ? 4 : 1);
    }
  });
  test("between boxes go through a new diamond, which is ready to be named", () => {
    const result = done(connectParts(four, "chen", "A", "B", "-1- -N-"));
    expect(result.source).toContain("relationship Relates {\n}\nA -1- Relates\nRelates -N- B\n@endchen");
    expect(result).toMatchObject({ madePart: true, line: at(result.source, "relationship Relates") });
    expect(done(connectParts(result.source, "chen", "B", "A", "-1- -N-")).source).toContain("relationship Relates2 {");
  });
  test("put the general one first", () => {
    expect(done(connectParts(four, "chen", "A", "B", "->-")).source).toContain("B ->- A\n");
  });
  test("cannot join two diamonds", () => {
    expect(arrowsBetween(four, "chen", "R", "S")).toEqual([]);
    expect(connectParts(four, "chen", "R", "S", "-1-")).toEqual({ refused: "Two relationships cannot be joined. Put an entity between them." });
  });
  test("say how many take part, however it is written", async () => {
    const line = at(starter, "-N-");
    expect(arrowLabel(starter, "chen", line)).toBe("N");
    expect(arrowLabel(family, "chen", at(family, "->- d"))).toBeNull();
    for (const [typed, code] of [["M", "-M-"], ["0..1", "-(0,1)-"], ["1..*", "-(1,N)-"], ["(0, N)", "-(0,N)-"], ["*", "-N-"], ["", "--"], ["many", "-many-"]] as const) {
      const { source } = done(setArrowLabel(starter, "chen", line, typed));
      expect(source.split("\n")[line]).toBe(`Adopts ${code} Dog`);
      expect((await draw(source)).arrows).toHaveLength(2);
    }
    for (const typed of ["a few", "1,2,3", "1,", "<b>", "x_y"]) expect(setArrowLabel(starter, "chen", line, typed)).toHaveProperty("refused");
  });
  test("can be deleted", async () => {
    for (const [i, line] of family.split("\n").entries()) {
      if (!/ [-=]\S*[-=] /.test(line)) continue;
      const { source } = done(deleteArrow(family, "chen", i));
      expect(source).toBe(family.split("\n").toSpliced(i, 1).join("\n"));
      expect((await draw(source)).names).toEqual((await draw(family)).names);
    }
  });
});

describe("kinds", () => {
  test.each([["starter", starter], ["family", family]])("of every shape and line draw, and go back: %s", async (_, sheet) => {
    const before = await draw(sheet);
    const targets: Target[] = [...before.names.map(part), ...before.arrows.map((line): Target => ({ kind: "arrow", line }))];
    for (const target of targets) {
      const { now, choices } = chenKinds(sheet, target)!;
      expect(choices.map(({ code }) => code)).toContain(now);
      const seen = new Set<string>();
      for (const { code } of choices) {
        const { source } = done(setChenKind(sheet, target, code));
        expect(chenKinds(source, target)!.now).toBe(code);
        const drawn = await draw(source);
        expect(drawn.names).toEqual(before.names);
        seen.add(drawn.svg.replace(/<\?plantuml-src[^>]*>/, ""));
        expect(done(setChenKind(source, target, now)).source).toBe(sheet);
      }
      // Each kind looks different from the others.
      expect(seen.size, JSON.stringify(target)).toBe(choices.length);
    }
  });
  test("leave marks alone that the site does not know", () => {
    const source = chen("entity A <<big>> #pink {\n  x : INTEGER <<key>> <<note>>\n}");
    expect(done(setChenKind(source, part("A"), "weak")).source).toContain("entity A <<weak>> <<big>> #pink {");
    expect(done(setChenKind(source, part("A/x"), "")).source).toContain("  x : INTEGER <<note>>\n");
  });
});

describe("colours", () => {
  test("fill every shape, and leave a style of its own alone", async () => {
    const [one, two] = coloursFor("part").map(({ code }) => code) as [string, string];
    for (const name of (await draw(family)).names) {
      const first = done(setColour(family, "chen", part(name), one)).source;
      const { svg } = await draw(first);
      expect(svg, name).toMatch(new RegExp(`data-qualified-name="${name}"[^>]*><[^>]*fill="${one}"`));
      expect(colourOf(first, "chen", part(name))).toBe(one);
      const second = done(setColour(first, "chen", part(name), two)).source;
      expect(colourOf(second, "chen", part(name))).toBe(two);
      expect(done(setColour(second, "chen", part(name), null)).source).toBe(family);
    }
    expect(setColour(chen("entity A {\n  x #back:red;line:blue\n}"), "chen", part("A/x"), one)).toEqual({ refused: expect.stringContaining("style of its own") });
  });
  test("are not offered for a circle, whose colour would hide its letter", () => {
    expect(colourOf(family, "chen", { kind: "arrow", line: at(family, "->- d") })).toBeUndefined();
  });
});

describe("deleting", () => {
  const remove = (name: string, source = family) => {
    const result = deletePart(source, "chen", name, 0);
    return "refused" in result ? result : { ...result, source: body(result.source) };
  };
  test("takes attributes and lines along, and keeps the other kinds", async () => {
    const result = done(remove("Teen"));
    expect(result).toMatchObject({ arrows: 2, attributes: 0 });
    expect(result.source).toContain("Parent ->- d { Child }");
    await draw(chen(result.source));
    expect(remove("Parent")).toMatchObject({ arrows: 3, attributes: 3 });
    // An empty list would stop the engine.
    expect(done(remove("B", chen("entity A {\n}\nentity B {\n}\nA ->- d { B }"))).source).toBe("entity A {\n}");
    expect(done(remove("Parent/Name")).source).not.toContain("First");
  });
  test("every shape in turn leaves a drawing that works", async () => {
    const { names } = await draw(family);
    for (const name of names) {
      const after = await draw(chen(done(remove(name)).source));
      expect(after.names).toEqual(names.filter((other) => other !== name && !other.startsWith(`${name}/`)));
    }
  });
  test("refuses the last one", () => {
    expect(remove("A", chen("entity A {\n  x\n}"))).toEqual({ refused: expect.stringContaining("last part") });
    expect(done(remove("A/x", chen("entity A {\n  x\n}"))).source).toBe("entity A {\n}");
  });
});

test("an attribute can get parts of its own", async () => {
  const one = done(addAttribute(starter, "Dog/Born", "Day"));
  expect(one.source).toContain("  Born {\n    Day\n  }\n");
  const two = done(addAttribute(one.source, "Dog/Born", "Year"));
  expect(two.source).toContain("  Born {\n    Day\n    Year\n  }\n");
  expect((await draw(two.source)).names).toContain("Dog/Born/Year");
  expect(addAttribute(two.source, "Dog/Born", "Year")).toHaveProperty("refused");
});

test("the buttons add what is still missing, not the same line twice", async () => {
  const press = (source: string, label: string) => {
    const lines = source.split("\n");
    const { after, text } = insertLines(source, lines.length, insertsFor("chen", source).find((insert) => insert.label === label)!.lines);
    return { source: lines.toSpliced(after + 1, 0, ...text.split("\n")).join("\n"), text };
  };
  // Everything is joined already, so this makes a new diamond.
  expect(press(starter, "Connection").text).toBe("relationship Relates {\n}\nRelates -1- Person\nRelates -N- Dog");
  const lone = press(starter, "Relationship");
  const once = press(lone.source, "Connection");
  const twice = press(once.source, "Connection");
  expect([lone.text, once.text, twice.text]).toEqual(["relationship Relates {\n}", "Relates -N- Dog", "Relates -N- Person"]);
  const two = press(press(twice.source, "Subtype").source, "Subtype");
  expect(two.text).toBe("entity Subtype2 {\n}\nDog ->- Subtype2");
  expect((await draw(two.source)).names).toHaveLength(12);
  const nothing = "@startchen\n@endchen";
  expect(press(nothing, "Connection").text).toBe("relationship Relates {\n}\nentity Item {\n}\nRelates -N- Item");
  expect(press(press(nothing, "Connection").source, "Connection").text).toBe("entity Item2 {\n}\nRelates -N- Item2");
  await draw(press(nothing, "Subtype").source);
});

test("there are no notes", () => expect(addNote(starter, "chen", part("Dog"), "hi")).toHaveProperty("refused"));

test("every insert button works from any line of the code, and on an empty sheet", async () => {
  for (const source of [starter, family, "@startchen\n@endchen"]) {
    const before = source.includes("entity") ? (await draw(source)).names : [];
    for (const [cursor, line] of source.split("\n").entries()) {
      for (const { label, lines } of insertsFor("chen", source)) {
        const { after, text } = insertLines(source, cursor, lines);
        const { names, arrows } = await draw(source.split("\n").toSpliced(after + 1, 0, ...text.split("\n")).join("\n"));
        expect(names, `${label} at ${line}`).toEqual(expect.arrayContaining(before));
        expect(names.length + arrows.length).toBeGreaterThan(before.length);
      }
    }
  }
});
