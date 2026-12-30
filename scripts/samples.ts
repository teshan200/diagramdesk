/** Draws what the landing page shows, so that it does not have to load the engine first. */
import { writeFile } from "node:fs/promises";
import { diffLines, findProblem, starters } from "../packages/puml/src/index.ts";
import { ServerRenderer } from "../packages/render/src/server.ts";
import { asked } from "./asked.ts";
import { kinds } from "./kinds.ts";

const renderer = new ServerRenderer();
async function draw(name: string, source: string) {
  const svg = await renderer.render(source);
  const problem = findProblem(svg);
  if (problem) throw new Error(`${name}, line ${problem.line}: ${problem.message}`);
  return svg;
}
const save = (name: string, svg: string) => writeFile(new URL(`../apps/web/public/samples/${name}.svg`, import.meta.url), svg);

/** Draws a sheet with what is new since an earlier version in red, the way the editor marks it. */
async function drawChange(name: string, before: string, after: string) {
  const changed: string[] = [];
  let shift = 0;
  for (const { start, end, lines } of diffLines(before, after)) {
    lines.forEach((_, index) => changed.push(`[data-source-line="${start + shift + index}"]`));
    shift += lines.length - (end - start);
  }
  const red = `<style>:is(${changed}) :is(line,path,polygon){stroke:#c8321f!important}:is(${changed}) :is(text,polygon){fill:#c8321f!important}</style>`;
  return (await draw(name, after)).replace(/<svg[^>]*>/, (tag) => tag + red);
}

for (const { type, source } of starters) {
  await save(type, await draw(type, source));
  const small = await draw(`small ${type}`, kinds[type]);
  // Shrunk lines would turn grey.
  const crisp = "<style>line,path,rect,ellipse,polygon{vector-effect:non-scaling-stroke}</style>";
  await save(`kind-${type}`, small.replace(/<svg[^>]*>/, (tag) => tag + crisp));
  // The size it gets on the page. All are shrunk the same, unless they would be too big for their cell.
  const [width, height] = small.match(/viewBox="0 0 (\S+) (\S+)"/)!.slice(1).map(Number) as [number, number];
  const by = Math.min(0.64, 90 / width, 96 / height);
  console.log(`kind-${type}: width="${Math.round(width * by)}" height="${Math.round(height * by)}"`);
}

const renewal = `@startuml
!theme plain
actor Reader
participant "Front desk" as Desk
database Loans
Reader -> Desk : Renew "Dune"
Desk -> Loans : Add 21 days
Desk --> Reader : New due date
@enduml
`;
const checked = renewal.replace("Desk -> Loans : Add 21 days\n", (line) => `Desk -> Loans : Is anyone waiting?\nLoans --> Desk : No\n${line}`);
await save("revision", await drawChange("revision", renewal, checked));

let sheet = "";
for (const [index, { calls }] of asked.entries()) {
  const name = `asked-${index + 1}`;
  // Only the last try counts. The ones before it were refused.
  const { code, edits = [] } = calls.at(-1)!;
  const next = code ?? edits.reduce((source, { find, replace }) => source.replace(find, () => replace), sheet);
  await save(name, await (code ? draw(name, next) : drawChange(name, sheet, next)));
  sheet = next;
}
await renderer.close();
