import { afterAll, describe, expect, test } from "vitest";
import {
  arrowLabel, arrowsFor, connectParts, detectType, findProblem, moveMessage, orderParticipants, partName,
  renamePart, setArrowLabel, starters, type EditResult,
} from "../../puml/src/index.ts";
import { ServerRenderer } from "../src/server.ts";
import { wordsOn } from "./shapes.ts";

const renderer = new ServerRenderer();
afterAll(() => renderer.close());

const uml = (body: string) => `@startuml\n${body}\n@enduml`;
const body = (source: string) => source.split("\n").slice(1, -1).join("\n");

function done(result: EditResult) {
  if ("refused" in result) throw new Error(result.refused);
  return result;
}
async function draw(source: string) {
  const svg = await renderer.render(source);
  expect(findProblem(svg), source).toBeNull();
  const names = [...svg.matchAll(/class="(?:entity|participant participant-head)" data-qualified-name="([^"]+)"/g)].map((m) => m[1]!);
  const arrows = svg.match(/<g [^>]*class="link"/g)?.length ?? new Set(svg.match(/id="msg\d+"/g)).size;
  return { svg, names, arrows };
}

const linked = starters.filter(({ type }) => type !== "activity" && type !== "mindmap");

describe.each(linked.map((starter) => [starter.type, starter.source] as const))("%s starter", (type, source) => {
  test("every part takes a plain name and one with spaces", async () => {
    const before = await draw(source);
    for (const name of before.names) {
      for (const text of ["Zebra", "Blue zebra 2"]) {
        const after = await draw(done(renamePart(source, type, name, text)).source);
        expect(wordsOn(after.svg)).toContain(text);
        expect([after.names.length, after.arrows], `${name} to ${text}`).toEqual([before.names.length, before.arrows]);
      }
    }
  });
  // Chen has its own rules for this. See chen.test.ts.
  test.skipIf(type === "chen")("every kind of arrow connects two parts without adding a part", async () => {
    const before = await draw(source);
    for (const { code } of arrowsFor(type)) {
      const result = done(connectParts(source, type, before.names[0]!, before.names.at(-1)!, code));
      const after = await draw(result.source);
      expect([after.names, after.arrows]).toEqual([before.names, before.arrows + 1]);
      const labelled = done(setArrowLabel(result.source, type, result.line, "new label"));
      expect(wordsOn((await draw(labelled.source)).svg)).toContain("new label");
    }
  });
});

describe("renaming", () => {
  const rename = (code: string, name: string, text: string) => {
    const source = uml(code);
    return body(done(renamePart(source, detectType(source), name, text)).source);
  };
  test("changes only the shown text when there is an alias", () => {
    expect(rename('participant "Web App" as W\nW -> DB', "W", "Shop")).toBe('participant "Shop" as W\nW -> DB');
    expect(rename("[Rain gauge] as Rain\nRain --> [Log]", "Rain", "Snow gauge")).toBe("[Snow gauge] as Rain\nRain --> [Log]");
  });
  test("leaves labels, comments, members and longer names alone", () => {
    expect(rename("' Foo\nclass Foo {\n  Foo next\n}\nclass Foo2\nFoo --> Foo2 : Foo to Foo2", "Foo", "Bar")).toBe(
      "' Foo\nclass Bar {\n  Foo next\n}\nclass Foo2\nBar --> Foo2 : Foo to Foo2",
    );
    expect(rename("Bob -> Al : Bob\nalt Bob is in\nAl -> Bob\nend\nnote over Bob\nBob\nend note", "Bob", "Cy")).toBe(
      "Cy -> Al : Bob\nalt Bob is in\nAl -> Cy\nend\nnote over Cy\nBob\nend note",
    );
  });
  test("keeps brackets, round shapes and quotes", () => {
    expect(rename("[Data Store] --> [Log]", "Data Store", "Big Store")).toBe("[Big Store] --> [Log]");
    expect(rename(":Big User: --> (Log in)", "Big User", "Guest")).toBe(":Guest: --> (Log in)");
    expect(rename("class A\nA o-- o2\nA --o o2", "o2", "Zed")).toBe("class A\nA o-- Zed\nA --o Zed");
  });
  test("finds parts inside a package", () => {
    expect(rename("package P {\nclass In\n}\nclass Out\nIn --> Out", "P.In", "New")).toBe("package P {\nclass New\n}\nclass Out\nNew --> Out");
  });
  test("refuses names that clash or are computed", () => {
    expect(renamePart(uml("class A\nclass B"), "class", "A", "B")).toHaveProperty("refused");
    expect(renamePart(uml('!$x = "Foo"\nclass $x'), "class", "Foo", "Bar")).toHaveProperty("refused");
    expect(renamePart(uml("class A"), "class", "A", "  ")).toHaveProperty("refused");
    expect(renamePart(uml("class A"), "class", "A", 'x" as Y')).toHaveProperty("refused");
  });
  test("offers the code's own text for editing", () => {
    expect(partName(uml('participant "Front desk" as D\nD -> X'), "sequence", "D")).toBe("Front desk");
    expect(arrowLabel(uml("A -> B : one\\ntwo"), "sequence", 1)).toBe("one\\ntwo");
    expect(arrowLabel(uml("A -> B"), "sequence", 1)).toBe("");
    expect(arrowLabel(uml("class A extends B"), "class", 1)).toBeNull();
  });
  test("labels can be cleared, and replies keep their keyword", () => {
    expect(body(done(setArrowLabel(uml("A -> B ++ : go\nreturn ok"), "sequence", 1, "")).source)).toBe("A -> B ++\nreturn ok");
    expect(body(done(setArrowLabel(uml("A -> B ++ : go\nreturn ok"), "sequence", 2, "done")).source)).toBe("A -> B ++ : go\nreturn done");
  });
});

describe("reordering", () => {
  const code = uml("A -> B : 1\nnote right: about 1\nB -> A : 2\nalt x\n  A -> B : 3\nend");
  test("a message takes its note along and joins the block it lands in", async () => {
    const result = done(moveMessage(code, 1, 5, "after"));
    expect(body(result.source)).toBe("B -> A : 2\nalt x\n  A -> B : 3\n  A -> B : 1\n  note right: about 1\nend");
    expect(result.line).toBe(4);
    await draw(result.source);
  });
  test("a message can move up and out of a block", () => {
    expect(body(done(moveMessage(code, 5, 1, "before")).source)).toBe("A -> B : 3\nA -> B : 1\nnote right: about 1\nB -> A : 2\nalt x\nend");
  });
  test("declared participants trade lines, and comments stay put", async () => {
    const source = uml("actor A\n' keep\nparticipant B\ndatabase C\nA -> B\nB -> C");
    const result = done(orderParticipants(source, ["C", "A", "B"], "C"));
    expect(body(result.source)).toBe("database C\n' keep\nactor A\nparticipant B\nA -> B\nB -> C");
    expect((await draw(result.source)).names).toEqual(["C", "A", "B"]);
  });
  test("undeclared participants get declared", async () => {
    const source = uml('!theme plain\nactor A\nA -> "Web App"\n"Web App" -> C');
    const result = done(orderParticipants(source, ["C", "Web App", "A"], "C"));
    expect((await draw(result.source)).names).toEqual(["C", "Web App", "A"]);
  });
  test("boxes are left to the code", () => {
    expect(orderParticipants(uml("box X\nparticipant A\nend box\nA -> B"), ["B", "A"], "B")).toHaveProperty("refused");
  });
});
