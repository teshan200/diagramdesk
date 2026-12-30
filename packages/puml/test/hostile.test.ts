import { expect, test } from "vitest";
import { chenKinds, detectType, insertsFor, linkShapes, partName, suggest, useShippedLibraries } from "../src/index.ts";

const SIZE = 100_000;
const fill = (piece: string) => piece.repeat(SIZE / piece.length);
/** Lines just short enough to be read, as many as a sheet can hold. */
const rows = (piece: string) => `${piece.repeat(990 / piece.length)}\n`.repeat(100);
const site = "!include https://raw.githubusercontent.com/plantuml-stdlib/";

test.each([
  ["blank lines", fill("\n")],
  ["lines of spaces", fill(" \n")],
  ["one row of dashes", fill("-")],
  ["rows of dashes", rows("-")],
  ["rows of arrow turns", rows("-l")],
  ["rows of brackets", rows("-[")],
  ["comments that never end", fill("/' ")],
  ["includes", rows("!include C4")],
  ["a long C4 address", `${site}C4-PlantUML/${fill("C4_")}`],
  ["a long Azure address", `${site}Azure-PlantUML/${fill("dist/")}`],
  ...[
    ["boxes that never end", "entity A {\n"], ["rows of attribute names", rows("a ")], ["rows of spaces", `x${rows(" ")}`], ["rows of marks", `x ${rows("<<a>> ")}`],
    ["rows of open marks", `x ${rows("<<")}`], ["rows of quotes", rows('"a" ')], ["rows of colons", `a${rows(" : a")}`], ["lists that never end", `A ->- d {${rows("a, ")}`],
    ["rows of counts", `A -${rows("(1,")}`], ["rows of dashes", rows("-")], ["boxes in boxes", "a {\n"], ["thousands of boxes", "}\nentity B {\n"],
    ["thousands of lines", "}\nrelationship R {\n}\nR -1- A\nentity A {\n"], ["comments that never end", "/' "],
  ].map(([name, piece]): [string, string] => [`Chen: ${name}`, `@startchen\nentity A {\n${fill(piece!)}`]),
] as [string, string][])("%s cannot keep the server busy", (_, source) => {
  // Work done, not time passed, so that a busy computer does not fail this.
  const start = process.cpuUsage();
  detectType(source);
  useShippedLibraries(source);
  linkShapes("<svg></svg>", source);
  if (source.startsWith("@startchen")) {
    // The browser does these while someone types or clicks.
    chenKinds(source, { kind: "part", name: "A" });
    partName(source, "chen", "A/b");
    insertsFor("chen", source);
    suggest(source, 2, 0, true);
  }
  // Milliseconds in practice. The slow patterns these replaced took from seconds to minutes.
  expect(process.cpuUsage(start).user / 1000).toBeLessThan(1000);
});
