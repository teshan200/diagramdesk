import { afterAll, expect, test } from "vitest";
import { addPart, azureInsert, azureServices, findProblem } from "../../puml/src/index.ts";
import { ServerRenderer } from "../src/server.ts";
import { uml } from "./shapes.ts";

const renderer = new ServerRenderer();
afterAll(() => renderer.close());
const lineOf = (svg: string, name: string) => {
  const tag = [...svg.matchAll(/<g\s[^>]*>/g)].find(([text]) => text.includes(`data-qualified-name="${name}"`))?.[0];
  return Number(/data-source-line="(\d+)"/.exec(tag ?? "")?.[1] ?? -1);
};

test("every icon draws, and points to its own line", async () => {
  for (let i = 0; i < azureServices.length; i += 24) {
    const some = azureServices.slice(i, i + 24);
    let source = "@startuml\n@enduml";
    for (const service of some) source = addPart(source, source.split("\n").length - 2, azureInsert(service, source)).source;
    const svg = await renderer.render(source);
    expect(findProblem(svg)).toBeNull();
    expect(svg.match(/<image/g)).toHaveLength(some.length);
    for (const [line, text] of source.split("\n").entries()) {
      const id = /^\w+\((\w+),/.exec(text)?.[1];
      if (id) expect(lineOf(svg, id), text).toBe(line);
    }
  }
});

test("the web address from the library's own guide works without the web", async () => {
  const svg = await renderer.render(uml(`!define AzurePuml https://raw.githubusercontent.com/plantuml-stdlib/Azure-PlantUML/release/2-2/dist
!includeurl AzurePuml/AzureCommon.puml
!includeurl AzurePuml/Databases/all.puml
AzureCosmosDb(db, "Orders", "JSON")`));
  expect(findProblem(svg)).toBeNull();
  expect(lineOf(svg, "db")).toBe(4);
});

test("an icon without its include names the line", async () => {
  const svg = await renderer.render(uml('!include <azure/AzureCommon>\nAzureFunction(f, "F", "x")'));
  expect(findProblem(svg)?.line).toBe(3);
});
