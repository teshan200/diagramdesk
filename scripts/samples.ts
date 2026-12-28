/** Draws each starter once, so the landing page can show them without loading the engine. */
import { writeFile } from "node:fs/promises";
import { findProblem, starters } from "../packages/puml/src/index.ts";
import { ServerRenderer } from "../packages/render/src/server.ts";

const renderer = new ServerRenderer();
for (const { type, source } of starters) {
  const svg = await renderer.render(source);
  const problem = findProblem(svg);
  if (problem) throw new Error(`${type}, line ${problem.line}: ${problem.message}`);
  await writeFile(new URL(`../apps/web/public/samples/${type}.svg`, import.meta.url), svg);
}
await renderer.close();
