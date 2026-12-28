import { describe, expect, test } from "vitest";
import { starters, suggest } from "../src/index.ts";

/** `^` marks the cursor. Gives the suggested texts. */
function at(code: string, asked = false): string[] {
  const before = code.slice(0, code.indexOf("^")).split("\n");
  const found = suggest(code.replace("^", ""), before.length - 1, before.at(-1)!.length, asked);
  return found?.options.map((option) => option.text) ?? [];
}
const uml = (body: string) => `@startuml\n${body}\n@enduml`;
const talk = (line: string) => uml(`actor Ann\nparticipant "Front desk" as Desk\nparticipant Bob\n${line}\nAnn -> Bob : hi`);
const pets = (line: string) => uml(`class Cat {\n  +name\n}\nclass "Big dog" as Dog\nCat --> Dog\n${line}`);
const parts = (line: string) => uml(`[Web shop] --> [Stock]\ndatabase Orders\n${line}`);

describe("names", () => {
  test("follow an arrow, and are found by the text they show", () => {
    expect(at(talk("Ann -> ^"))).toEqual(["Ann", "Desk", "Bob"]);
    expect(at(talk("Ann -> b^"))).toEqual(["Bob"]);
    expect(at(talk("Ann -> fro^"))).toEqual(["Desk"]);
    expect(at(talk("Ann->b^"))).toEqual(["Bob"]);
    expect(at(pets('Cat "1" --> "2" d^'))).toEqual(["Dog"]);
    expect(at(pets("Cat <|-- d^"))).toEqual(["Dog"]);
  });
  test("keep the brackets or quotes that other lines need", () => {
    expect(at(parts("Orders --> w^"))).toEqual(["[Web shop]"]);
    expect(at(parts("Orders --> [Web s^"))).toEqual(["[Web shop]"]);
    expect(at(uml('"Web app" -> Bob\nBob -> "We^'))).toEqual(['"Web app"']);
    expect(at(uml("Member --> (Return a tool)\nMember --> (Ret^"))).toEqual(["(Return a tool)"]);
  });
  test("start a line, together with words", () => {
    expect(at(talk("a^"))).toEqual(["Ann", "actor", "activate", "alt", "autonumber"]);
    expect(at(talk("activate ^"))).toEqual(["Ann", "Desk", "Bob"]);
    expect(at(talk("note over Ann, d^"))).toEqual(["Desk"]);
    expect(at(uml("[*] --> Idle\nIdle --> ^"))).toEqual(["Idle", "[*]"]);
  });
  test("leave out the line being typed", () => expect(at(talk("Ann -> Zo^"))).toEqual([]));
});

describe("arrows", () => {
  test("follow a known name", () => {
    expect(at(talk("Ann ^"))).toEqual(["->", "-->", "->>"]);
    expect(at(talk("Ann --^"))).toEqual(["-->"]);
    expect(at(pets("Cat ^"))).toEqual(["-->", "--|>", "..|>", "*--", "o--"]);
    expect(at(pets("Cat o^"))).toEqual(["o--"]);
    expect(at(parts("[Stock] ^"))).toEqual(["-->", "..>"]);
  });
  test("do not follow a new name or a declaration", () => {
    expect(at(talk("Zoe ^"))).toEqual([]);
    expect(at(talk("participant Ann ^"))).toEqual([]);
  });
});

describe("words", () => {
  test("fit the kind of diagram", () => {
    expect(at(pets("abs^"))).toEqual(["abstract class"]);
    expect(at(talk("cl^"))).toEqual([]);
    expect(at(uml("cl^"))).toEqual(["class"]);
    expect(at("^", true)).toEqual(["@startuml", "@startmindmap"]);
    expect(at("@^")).toEqual(["@startuml", "@startmindmap"]);
    expect(at("@startuml\nA -> B\n@e^")).toEqual(["@enduml"]);
  });
  test("close only what is open", () => {
    expect(at(talk("e^"))).toEqual(["entity"]);
    expect(at(uml("Ann -> Bob\nalt yes\n  Ann -> Bob\ne^\nend"))).toEqual(["else", "end", "entity"]);
    expect(at(uml("start\nif (a) then (b)\n  :c;\nel^\nendif"))).toEqual(["else", "elseif"]);
  });
  test("cover themes, colours, settings and notes", () => {
    expect(at("@startuml\n!theme pl^\nA -> B\n@enduml")).toEqual(["plain"]);
    expect(at("@startuml\n!theme crt-^\nA -> B\n@enduml")).toEqual(["crt-amber", "crt-green"]);
    expect(at(pets("class Fox #lightb^"))).toEqual(["#LightBlue"]);
    expect(at(pets("Cat -[#lightb^"))).toEqual(["#LightBlue"]);
    expect(at(talk("skinparam ba^"))).toEqual(["backgroundColor"]);
    expect(at(talk("note r^"))).toEqual(["right of", "right"]);
    expect(at(pets("note ^"))).toEqual(["right of", "left of", "top of", "bottom of", "on link"]);
  });
});

describe("quiet", () => {
  test.each([
    ["in a label", talk("Ann -> Bob : an^")],
    ["in a comment", talk("' an^")],
    ["in a long comment", uml("Ann -> Bob\n/' about\nan^\n'/")],
    ["in a note", uml("Ann -> Bob\nnote right\n  an^\nend note")],
    ["among class members", uml("class Cat {\n  +na^\n}\nclass Name")],
    ["in a title", talk("title An^")],
    ["while naming something new", talk("participant An^")],
    ["inside a word", talk("A^nn -> Bob")],
    ["on an empty line", talk("^")],
    ["after a finished word", talk("Ann -> Bob^")],
    ["after a finished name at the start", talk("Ann^")],
    ["in a gantt chart", "@startgantt\n[Task] lasts 3 days\nT^\n@endgantt"],
    ["in a mind map", "@startmindmap\n* Root\n** T^\n@endmindmap"],
    ["in an activity step", uml("start\n:st^")],
  ])("%s", (_, code) => expect(at(code)).toEqual([]));
  test("but opens when asked", () => expect(at(talk("^"), true)).toContain("participant"));
});

test("never fails, whatever is typed", () => {
  for (const { source } of starters) {
    const lines = source.split("\n");
    for (const [i, line] of lines.entries()) {
      for (let column = 0; column <= line.length; column++) {
        const cut = lines.with(i, line.slice(0, column)).join("\n");
        for (const asked of [true, false]) {
          const found = suggest(cut, i, column, asked);
          if (found) expect(found.from).toBeLessThanOrEqual(column);
        }
      }
    }
  }
});
