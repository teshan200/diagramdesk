/** Draws each starter once, so the landing page can show them without loading the engine. */
import { writeFile } from "node:fs/promises";
import { diffLines, findProblem, starters } from "../packages/puml/src/index.ts";
import { ServerRenderer } from "../packages/render/src/server.ts";

const renderer = new ServerRenderer();
async function draw(name: string, source: string) {
  const svg = await renderer.render(source);
  const problem = findProblem(svg);
  if (problem) throw new Error(`${name}, line ${problem.line}: ${problem.message}`);
  return svg;
}
const save = (name: string, svg: string) => writeFile(new URL(`../apps/web/public/samples/${name}.svg`, import.meta.url), svg);

// The landing page shows the drawings that need no library.
for (const { type, source } of starters.filter((starter) => starter.type !== "c4")) await save(type, await draw(type, source));

// One change to a drawing, marked in red the way the editor marks it.
const before = `@startuml
!theme plain
actor Reader
participant "Front desk" as Desk
database Loans
Reader -> Desk : Renew "Dune"
Desk -> Loans : Add 21 days
Desk --> Reader : New due date
@enduml
`;
const after = before.replace(
  "Desk -> Loans : Add 21 days\n",
  `Desk -> Loans : Is anyone waiting?
Loans --> Desk : No
Desk -> Loans : Add 21 days
`,
);
const changed: string[] = [];
let shift = 0;
for (const { start, end, lines } of diffLines(before, after)) {
  lines.forEach((_, index) => changed.push(`[data-source-line="${start + shift + index}"]`));
  shift += lines.length - (end - start);
}
const red = `<style>:is(${changed}) :is(line,path,polygon){stroke:#c8321f!important}:is(${changed}) :is(text,polygon){fill:#c8321f!important}</style>`;
await save("revision", (await draw("revision", after)).replace(/<svg[^>]*>/, (tag) => tag + red));
await renderer.close();
