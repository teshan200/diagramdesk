import { expect, test } from "vitest";
import { detectType, useShippedLibraries } from "../src/index.ts";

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
])("%s cannot keep the server busy", (_, source) => {
  // Work done, not time passed, so that a busy computer does not fail this.
  const start = process.cpuUsage();
  detectType(source);
  useShippedLibraries(source);
  // Milliseconds in practice. The slow patterns these replaced took from seconds to minutes.
  expect(process.cpuUsage(start).user / 1000).toBeLessThan(1000);
});
