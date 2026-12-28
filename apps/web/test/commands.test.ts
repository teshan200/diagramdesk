import { expect, test } from "vitest";
import { findCommands } from "../src/commands.ts";

const commands = [
  { label: "New class diagram", detail: "Bicycle parts" },
  { label: "Export PNG", detail: "For documents and chat", also: "save download picture" },
  { label: "Export PUML", detail: "The code" },
  { label: "Copy code", detail: "To the clipboard" },
  { label: "Insert class" },
];
const find = (typed: string) => findCommands(commands, typed).map(({ label }) => label);

test("finds by the start of any word, in any order", () => {
  expect(find("exp pn")).toEqual(["Export PNG"]);
  expect(find("png EXPORT")).toEqual(["Export PNG"]);
  expect(find("bicycle")).toEqual(["New class diagram"]);
  expect(find("picture")).toEqual(["Export PNG"]);
  expect(find("  ")).toHaveLength(5);
  expect(find("zebra")).toEqual([]);
  expect(find("ort")).toEqual([]);
});
test("puts the closest first", () => {
  expect(find("co")).toEqual(["Copy code", "Export PUML"]);
  expect(find("code")).toEqual(["Copy code", "Export PUML"]);
  expect(find("class")).toEqual(["New class diagram", "Insert class"]);
});
