import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { fileNames, zip } from "../src/download.ts";

test("file names work on every system, and are all different", () => {
  const name = fileNames(".puml");
  const given = ["Shop", "shop", "Shop", "a/b\\c:d*e?", "..\\..\\evil", "...", "", "CON", "nul.x", "Ends with dots. .", "tab\tand\nline", "gpj.\u202Epmup", "Café", "Cafe\u0301", "図面"];
  const made = given.map(name);
  expect(made).toEqual([
    "Shop.puml", "shop (2).puml", "Shop (3).puml", "a b c d e.puml", "evil.puml", "Untitled.puml", "Untitled (2).puml", "_CON.puml", "_nul.x.puml",
    "Ends with dots.puml", "tab and line.puml", "gpj. pmup.puml", "Café.puml", "Café (2).puml", "図面.puml",
  ]);
  expect(new Set(made.map((one) => one.toLowerCase())).size).toBe(given.length);
});

describe("the zip file", () => {
  const files = [
    { name: "Shop.puml", text: "@startuml\nclass Shop\n@enduml", changedAt: Date.UTC(2026, 11, 30, 14, 30, 10) },
    { name: "Long one.puml", text: "日本語 ".repeat(5000), changedAt: Date.UTC(2026, 0, 2, 3, 4, 6) },
    { name: "Empty.puml", text: "", changedAt: Date.UTC(2026, 5, 1) },
  ];
  const whole = async (from: typeof files) => {
    const pieces: Uint8Array[] = [];
    for await (const piece of zip(from)) pieces.push(piece);
    return Buffer.concat(pieces);
  };

  // Windows, macOS and most Linux systems ship a tar that reads zip files.
  const tar = process.platform === "win32" ? join(process.env.SystemRoot!, "System32", "tar.exe") : "bsdtar";
  const hasTar = (() => {
    try {
      return /bsdtar/.test(execFileSync(tar, ["--version"], { encoding: "utf8" }));
    } catch {
      return false;
    }
  })();
  test.runIf(hasTar)("opens in another program, with names, text and times", async () => {
    const folder = mkdtempSync(join(tmpdir(), "zip-"));
    try {
      writeFileSync(join(folder, "all.zip"), await whole(files));
      execFileSync(tar, ["-xf", "all.zip"], { cwd: folder });
      rmSync(join(folder, "all.zip"));
      expect(readdirSync(folder).sort()).toEqual(files.map(({ name }) => name).sort());
      for (const { name, text, changedAt } of files) {
        expect(readFileSync(join(folder, name), "utf8"), name).toBe(text);
        expect(statSync(join(folder, name)).mtimeMs, name).toBe(changedAt);
      }
    } finally {
      rmSync(folder, { recursive: true });
    }
  });

  test("says that names are UTF-8", async () => {
    // Windows' own tar cannot show such names, though Explorer can.
    const made = await whole([{ ...files[0]!, name: "図面.puml" }]);
    const headers = [made.subarray(0), made.subarray(made.indexOf("PK\x01\x02", 0, "latin1") + 2)];
    for (const header of headers) expect(header.readUInt16LE(6)).toBe(0x0800);
    expect(made.toString("utf8").split("図面.puml")).toHaveLength(3);
  });

  test("is made one file at a time, and is also right without any", async () => {
    let read = 0;
    const slowly = function* () {
      for (const file of files) {
        read++;
        yield file;
      }
    };
    const pieces = zip(slowly());
    await pieces.next();
    expect(read).toBe(1);
    const empty = await whole([]);
    expect([empty.length, empty.subarray(0, 4).toString("latin1")]).toEqual([22, "PK\x05\x06"]);
  });
});
