import { describe, expect, test } from "vitest";
import type { ListedSheet } from "../src/api.ts";
import { copyName, findSheets } from "../src/diagram-list.ts";

const sheet = (name: string, type: ListedSheet["type"], changedAt: number): ListedSheet => ({
  id: `${name}-${changedAt}`, name, type, changedAt, role: "owner", public: false, hasEditLink: false,
});
const sheets = [
  sheet("Web shop 10", "class", 3),
  sheet("Web shop 9", "sequence", 5),
  sheet("Résumé upload", "sequence", 4),
  sheet("", "state", 1),
  sheet("anna's garden", "class", 2),
];
const names = (typed: string, order: Parameters<typeof findSheets>[2] = "changed") => findSheets(sheets, typed, order).map(({ name }) => name);

describe("finding diagrams", () => {
  test("by parts of the name and by type, in any order", () => {
    expect(names("shop")).toEqual(["Web shop 9", "Web shop 10"]);
    expect(names("CLASS web")).toEqual(["Web shop 10"]);
    expect(names("sequence")).toEqual(["Web shop 9", "Résumé upload"]);
    expect(names("resume")).toEqual(["Résumé upload"]);
    expect(names("untitled")).toEqual([""]);
    expect(names("zebra")).toEqual([]);
    const er = [sheet("Dogs", "chen", 2), sheet("Recipes", "er", 1), sheet("Shop", "class", 3)];
    for (const typed of ["er (", "entity relationship", "database"]) expect(findSheets(er, typed, "changed").map(({ name }) => name), typed).toEqual(["Dogs", "Recipes"]);
    expect(findSheets(er, "chen", "changed").map(({ name }) => name)).toEqual(["Dogs"]);
  });

  test("in the order that was chosen, and without touching the list itself", () => {
    const before = [...sheets];
    expect(names("  ")).toEqual(["Web shop 9", "Résumé upload", "Web shop 10", "anna's garden", ""]);
    expect(names("", "name")).toEqual(["anna's garden", "Résumé upload", "", "Web shop 9", "Web shop 10"]);
    const copies = ["Shop (copy 10)", "Shop (copy 2)", "Shop (copy)", "Shop"].map((name, i) => sheet(name, "class", i));
    expect(findSheets(copies, "", "name").map(({ name }) => name)).toEqual(["Shop", "Shop (copy)", "Shop (copy 2)", "Shop (copy 10)"]);
    expect(names("", "type")).toEqual(["Web shop 10", "anna's garden", "Web shop 9", "Résumé upload", ""]);
    expect(sheets).toEqual(before);
  });
});

describe("the name of a copy", () => {
  test("says so, and counts up", () => {
    expect(copyName("Shop", ["Shop"])).toBe("Shop (copy)");
    expect(copyName("Shop", ["Shop", "shop (COPY)"])).toBe("Shop (copy 2)");
    expect(copyName("Shop (copy)", ["Shop", "Shop (copy)"])).toBe("Shop (copy 2)");
    expect(copyName("Shop (copy 2)", ["Shop (copy)", "Shop (copy 2)"])).toBe("Shop (copy 3)");
    expect(copyName("", [])).toBe("Untitled (copy)");
  });

  test("fits what the server keeps", () => {
    const long = "x".repeat(80);
    const first = copyName(long, [long]);
    expect(first).toHaveLength(80);
    expect(first.endsWith("x (copy)")).toBe(true);
    expect(copyName(long, [long, first]).endsWith("x (copy 2)")).toBe(true);
  });
});
