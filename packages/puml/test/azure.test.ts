import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import {
  addPart, azureInsert, azureServices, colourOf, connectParts, deletePart, detectType, fullName, insertsFor, partName, renamePart, setColour,
  starters, suggest, useShippedLibraries,
} from "../src/index.ts";

const sheet = (body: string) => `@startuml\n${body}\n@enduml`;
const head = "!include <azure/AzureCommon>\n!include <azure/Compute/AzureFunction>\n";
const web = "https://raw.githubusercontent.com/plantuml-stdlib/Azure-PlantUML/release/2-2/dist";
const service = (name: string) => azureServices.find((one) => one.name === name)!;
const codeOf = (result: { source: string } | { refused: string }) => ("refused" in result ? result.refused : result.source);

test("the list of icons is what the library holds", () => {
  const { files } = JSON.parse(readFileSync(new URL("../../render/vendor/azure/library.json", import.meta.url), "utf8")) as { files: Record<string, string[]> };
  const held = Object.keys(files).filter((file) => file.includes("/") && !file.endsWith("/all"));
  expect(azureServices.map(({ folder, name }) => `${folder}/${name}`.toLowerCase()).toSorted()).toEqual(held.toSorted());
  for (const { folder, name } of azureServices) {
    expect(files[`${folder}/${name}`.toLowerCase()]!.join("\n")).toContain(`!define ${name}(e_alias, e_label, e_techn)`);
  }
  expect(new Set(azureServices.map(fullName)).size).toBe(azureServices.length);
});

test("names read well", () => {
  const names = ["AzureSqlDatabase", "AzureIoTHub", "AzureAzureDDoSProtection", "PowerBI", "Azure", "AzureDatabaseForMySQL", "MicrosoftGenomics"];
  expect(names.map((name) => fullName(service(name)))).toEqual([
    "Azure SQL Database", "Azure IoT Hub", "Azure DDoS Protection", "Power BI", "Azure", "Azure Database for MySQL", "Microsoft Genomics",
  ]);
});

test("a sheet is Azure when it uses the icons as parts", () => {
  expect(detectType(sheet(`${head}AzureFunction(f, "F", "x")\na --> f`))).toBe("azure");
  expect(detectType(sheet(head))).toBe("azure");
  expect(detectType(sheet(`${head}participant "<$AzureFunction>" as F\nA -> F : hi`))).toBe("sequence");
  expect(detectType(sheet('AzureFunction(f, "F", "x")'))).not.toBe("azure");
  expect(detectType(sheet(`!include <C4/C4_Context>\n${head}AzureFunction(f, "F", "x")`))).toBe("c4");
});

test("the library's web address becomes the shipped copy, line for line", () => {
  const direct = sheet(`!includeurl ${web}/AzureCommon.puml\n!include ${web}/Compute/AzureFunction.puml\nAzureFunction(f, "F", "x")`);
  expect(useShippedLibraries(direct)).toBe(sheet(`${head}AzureFunction(f, "F", "x")`));
  const named = sheet(`!define AzurePuml ${web}\n!includeurl AzurePuml/AzureCommon.puml\n!include AzurePuml/Compute/all.puml\nAzureFunction(f, "F", "x")`);
  expect(useShippedLibraries(named).split("\n").slice(2, 4)).toEqual(["!include <azure/AzureCommon>", "!include <azure/Compute/all>"]);
  expect(detectType(named)).toBe("azure");
  expect(useShippedLibraries("!include https://example.com/dist/AzureCommon.puml")).toContain("example.com");
});

test("adding an icon brings only the lines that are missing", () => {
  const add = (source: string, name: string, line: number) => codeOf(addPart(source, line, azureInsert(service(name), source)));
  expect(add("@startuml\n!theme plain\n[A]\n@enduml", "AzureKeyVault", 2)).toBe(
    '@startuml\n!theme plain\n!include <azure/AzureCommon>\n!include <azure/Security/AzureKeyVault>\n[A]\nAzureKeyVault(keyVault, "Key Vault", "Azure Key Vault")\n@enduml',
  );
  const one = sheet(`${head}AzureFunction(function, "F", "x")`);
  expect(add(one, "AzureFunction", 3)).toBe(sheet(`${head}AzureFunction(function, "F", "x")\nAzureFunction(function2, "Function", "Azure Function")`));
  for (const all of ["!include <azure/all>", `!include <azure/AzureCommon>\n!include <azure/Compute/all>`]) {
    expect(azureInsert(service("AzureFunction"), sheet(all)).needs).toEqual([]);
  }
  // A cursor above the library still gives working code.
  expect(add("@startuml\n@enduml", "AzureFunction", 0).split("\n")[3]).toContain("AzureFunction(");
});

test("short names never clash with PlantUML's own words", () => {
  for (const name of ["AzureStorage", "AzureStack"]) {
    expect(azureInsert(service(name), sheet("")).lines[0]).toMatch(/\((?:storage|stack)2,/);
  }
});

const source = sheet(`${head}AzureFunction(f, "Resize", "Node")\nrectangle Web\nWeb --> f : calls`);
test("renaming, connecting, deleting and colours", () => {
  expect(partName(source, "azure", "f")).toBe("Resize");
  expect(codeOf(renamePart(source, "azure", "f", "Make small"))).toContain('AzureFunction(f, "Make small", "Node")');
  expect(codeOf(connectParts(source, "azure", "f", "Web", "-->"))).toContain("\nf --> Web\n");
  expect(codeOf(deletePart(source, "azure", "f", 3))).toBe(sheet(`${head}rectangle Web`));
  expect(colourOf(source, "azure", { kind: "part", name: "f" })).toBeUndefined();
  expect(codeOf(setColour(source, "azure", { kind: "part", name: "f" }, "#CFE3C4"))).toContain("colours of their own");
  expect(codeOf(setColour(source, "azure", { kind: "part", name: "Web" }, "#CFE3C4"))).toContain("rectangle Web #CFE3C4");
});

test("tools and suggestions bring their include lines", () => {
  const tools = insertsFor("azure", source);
  expect(tools.map(({ label }) => label)).toEqual(["Function", "Web app", "Database", "Storage", "Connection", "Group", "Note"]);
  expect(tools.find(({ label }) => label === "Connection")!.lines).toEqual(["f --> Web : uses"]);
  const at = (typed: string) => suggest(sheet(`${head}AzureFunction(f, "F", "x")\n${typed}`), 4, typed.length)?.options ?? [];
  const cosmos = at("cosm").find(({ text }) => text === "AzureCosmosDb")!;
  expect(cosmos.needs).toEqual(["!include <azure/Databases/AzureCosmosDb>"]);
  expect(cosmos.insert).toBe('AzureCosmosDb(, "Cosmos DB", "Azure Cosmos DB")');
  expect(at("AzureFunc")[0]).toMatchObject({ text: "AzureFunction", needs: [] });
  expect(starters.some(({ type }) => type === "azure")).toBe(true);
});
