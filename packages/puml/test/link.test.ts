import { deflateRawSync, deflateSync, inflateRawSync } from "node:zlib";
import { describe, expect, test } from "vitest";
import { readLink, readPasted, starters, writeLinks } from "../src/index.ts";

const hello = "@startuml\nBob -> Alice : hello\n@enduml\n";
const source = async (link: string) => {
  const result = await readLink(link);
  return "refused" in result ? result.refused : result.source;
};
const kroki = (text: string) => deflateSync(text, { level: 9 }).toString("base64url");

describe("reading what someone pasted", () => {
  const read = async (text: string) => {
    const result = await readPasted(text);
    return "refused" in result ? result.refused : result.source;
  };
  test.each([
    ["code", hello],
    ["code without its first and last line", "Bob -> Alice : hello"],
    ["Windows line ends", hello.replaceAll("\n", "\r\n")],
    ["a link", "https://www.plantuml.com/plantuml/uml/SyfFKj2rKt3CoKnELR1Io4ZDoSa70000"],
    ["a picture in Markdown", "![hello there](https://www.plantuml.com/plantuml/svg/SyfFKj2rKt3CoKnELR1Io4ZDoSa70000)"],
    ["a document", `# Greeting\n\n\`\`\`plantuml\n${hello}\`\`\`\n\nThat is all.`],
    ["a code block without the first and last line", "```plantuml\nBob -> Alice : hello\n```"],
  ])("reads %s", async (_, text) => expect(await read(text)).toBe(hello));
  test("keeps an address that is part of the code", async () => {
    expect(await read("Bob -> Alice : see https://example.com/some-long-page")).toContain("see https://example.com");
  });
  test("keeps every starter as it is", async () => {
    for (const starter of starters) expect(await read(starter.source)).toBe(`${starter.source.trim()}\n`);
  });
  test("keeps code that has no last line yet", async () => expect(await read("@startuml\nA -> B\nB -> C")).toBe("@startuml\nA -> B\nB -> C\n"));
  test.each([
    ["  \n", "nothing here"],
    [hello + hello, "2 diagrams"],
    ["sequenceDiagram\n  A->>B: hi", "Mermaid"],
    ["https://example.com/", "no diagram in this link"],
    ["A -> B\n".repeat(20_000), "100 KB"],
  ])("explains why it cannot open %#", async (text, reason) => expect(await read(text)).toContain(reason));
});

describe("reading links", () => {
  test("reads the examples in PlantUML's own documentation", async () => {
    expect(await source("https://www.plantuml.com/plantuml/uml/SyfFKj2rKt3CoKnELR1Io4ZDoSa70000")).toBe(hello);
    expect(await source("https://www.plantuml.com/plantuml/uml/Syp9J4vLqBLJSCfFib9mB2t9ICqhoKnEBCdCprC8IYqiJIqkuGBAAUW2rO0LOr5LN92VLvpA1G00")).toBe(
      "@startuml\nAlice -> Bob: Authentication Request\nBob --> Alice: Authentication Response\n@enduml\n",
    );
    expect(await source("http://www.plantuml.com/plantuml/uml/~h407374617274756d6c0a416c6963652d3e426f62203a204920616d207573696e67206865780a40656e64756d6c")).toBe(
      "@startuml\nAlice->Bob : I am using hex\n@enduml\n",
    );
  });
  test.each([
    "http://localhost:8080/svg/SyfFKj2rKt3CoKnELR1Io4ZDoSa70000",
    "www.plantuml.com/plantuml/png/SyfFKj2rKt3CoKnELR1Io4ZDoSa70000",
    "//www.plantuml.com/plantuml/png/SyfFKj2rKt3CoKnELR1Io4ZDoSa70000",
    "https://www.plantuml.com/plantuml/svg/~1SyfFKj2rKt3CoKnELR1Io4ZDoSa70000",
    "https://www.plantuml.com/plantuml/png/0/SyfFKj2rKt3CoKnELR1Io4ZDoSa70000",
    "https://www.planttext.com/?text=SyfFKj2rKt3CoKnELR1Io4ZDoSa70000",
    "![hello](https://www.plantuml.com/plantuml/svg/SyfFKj2rKt3CoKnELR1Io4ZDoSa70000)",
    '<img src="https://www.plantuml.com/plantuml/svg/SyfFKj2rKt3CoKnELR1Io4ZDoSa70000">',
    "  SyfFKj2rKt3CoKnELR1Io4ZDoSa70000\n",
    `https://kroki.io/plantuml/svg/${kroki(hello)}`,
    `https://kroki.io/plantuml/svg/${kroki(hello)}==`,
  ])("reads %s", async (link) => expect(await source(link)).toBe(hello));
  test("names the sheet after its title", async () => {
    const { page } = await writeLinks("@startuml\ntitle Book loan\nA -> B\n@enduml");
    expect(await readLink(page)).toMatchObject({ name: "Book loan" });
    expect(await readLink("SyfFKj2rKt3CoKnELR1Io4ZDoSa70000")).toMatchObject({ name: "Linked diagram" });
  });
  test.each([
    ["", "no diagram in this link"],
    ["hello there", "no diagram in this link"],
    ["https://www.plantuml.com/", "no diagram in this link"],
    ["https://example.com/some-long-article-name", "cannot be read"],
    ["https://www.plantuml.com/plantuml/uml/SyfFKj2rKt3Co", "cannot be read"],
    ["https://www.plantuml.com/plantuml/uml/~h4073746", "cannot be read"],
    ["https://www.plantuml.com/plantuml/proxy?src=https://example.com/a.puml", "points to a file"],
    [`https://kroki.io/graphviz/svg/${kroki("digraph G { a -> b }")}`, "not PlantUML"],
  ])("explains what is wrong with %j", async (link, reason) => expect(await source(link)).toContain(reason));
  test("does not pass off a cut link as a whole diagram", async () => {
    const { page } = await writeLinks(starters[0]!.source);
    for (let cut = 4; cut < 60; cut++) expect(await source(page.slice(0, -cut)), `${cut} letters missing`).toContain("cannot be read");
  });
  test("stops a small link that unpacks into something huge", async () => {
    const bomb = "a".repeat(50_000_000);
    expect(await source(`https://kroki.io/plantuml/svg/${kroki(bomb)}`)).toContain("larger than 100 KB");
  });
});

describe("writing links", () => {
  test("holds the exact code, whatever is in it", async () => {
    const texts = [...starters.map((starter) => starter.source), "@startuml\nA -> B : Grüße, 你好 🙂\n@enduml\n"];
    for (let n = 0; n < 40; n++) texts.push(`@startuml\nA -> B : ${"x7é".repeat(n)}${n * 7919}\n@enduml\n`);
    for (const text of texts) {
      const { page, picture } = await writeLinks(text);
      expect(page).toMatch(/^https:\/\/www\.plantuml\.com\/plantuml\/uml\/[\w-]+$/);
      expect(await source(page)).toBe(text);
      expect(await source(picture)).toBe(text);
    }
  });
  test("is packed the way PlantUML unpacks it", async () => {
    const { page } = await writeLinks(hello);
    const alphabet = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-_";
    const bits = [...page.split("/").at(-1)!].map((letter) => alphabet.indexOf(letter).toString(2).padStart(6, "0")).join("");
    const bytes = Buffer.from(bits.match(/.{8}/g)!.map((byte) => parseInt(byte, 2)));
    expect(inflateRawSync(bytes).toString()).toBe(hello);
    expect(bytes.length).toBeLessThanOrEqual(deflateRawSync(hello).length + 2);
  });
});
