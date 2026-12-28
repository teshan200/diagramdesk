import { describe, expect, test } from "vitest";
import { clashesIn, diffLines, followLine, joinMerged, merge } from "../src/index.ts";

const text = (...lines: string[]) => lines.join("\n");
const apply = (before: string, after: string) => {
  const lines = before.split("\n");
  for (const change of diffLines(before, after).reverse()) {
    lines.splice(change.start, change.end - change.start, ...change.lines);
  }
  return lines.join("\n");
};
/** A small repeatable random source, so a failure can be run again. */
function random(seed: number) {
  return (limit: number) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return Math.floor((seed / 2147483648) * limit);
  };
}
function scramble(source: string, pick: (limit: number) => number, tag: string) {
  const lines = source.split("\n");
  for (let i = pick(4); i >= 0; i--) {
    lines.splice(pick(lines.length + 1), pick(3), ...Array.from({ length: pick(3) }, () => tag + pick(4)));
  }
  return lines.join("\n");
}

describe("merging", () => {
  const base = text("a", "b", "c", "d", "e");
  const merged = (mine: string, theirs: string) => merge(base, mine, theirs);

  test("edits to different lines both stay", () => {
    expect(joinMerged(merged(text("A", "b", "c", "d", "e"), text("a", "b", "c", "d", "E", "f")))).toBe(
      text("A", "b", "c", "d", "E", "f"),
    );
    expect(joinMerged(merged(text("a", "B", "c", "d", "e"), text("a", "b", "C", "d", "e")))).toBe(text("a", "B", "C", "d", "e"));
  });
  test("lines added at the same spot both stay", () => {
    const parts = merged(text("a", "b", "mine", "c", "d", "e"), text("a", "b", "theirs", "c", "d", "e"));
    expect(clashesIn(parts)).toEqual([]);
    expect(joinMerged(parts)).toBe(text("a", "b", "theirs", "mine", "c", "d", "e"));
  });
  test("a line added next to a changed line is not a clash", () => {
    for (const [mine, theirs, both] of [
      [text("a", "B", "c", "d", "e"), text("a", "new", "b", "c", "d", "e"), text("a", "new", "B", "c", "d", "e")],
      [text("a", "B", "c", "d", "e"), text("a", "b", "new", "c", "d", "e"), text("a", "B", "new", "c", "d", "e")],
    ] as const) {
      for (const parts of [merged(mine, theirs), merged(theirs, mine)]) {
        expect(clashesIn(parts)).toEqual([]);
        expect(joinMerged(parts)).toBe(both);
      }
    }
  });
  test("the same edit on both sides counts once", () => {
    expect(joinMerged(merged(text("a", "X", "c", "d", "e"), text("a", "X", "c", "d", "e")))).toBe(text("a", "X", "c", "d", "e"));
  });
  test("different edits to one line clash, and either can be kept", () => {
    const parts = merged(text("a", "mine", "c", "d", "E"), text("a", "theirs", "c", "d", "e"));
    expect(clashesIn(parts)).toEqual([{ mine: ["mine"], theirs: ["theirs"] }]);
    expect(joinMerged(parts, ["mine"])).toBe(text("a", "mine", "c", "d", "E"));
    expect(joinMerged(parts, ["theirs"])).toBe(text("a", "theirs", "c", "d", "E"));
  });
  test("deleting a line someone else changed is a clash", () => {
    expect(clashesIn(merged(text("a", "c", "d", "e"), text("a", "B", "c", "d", "e")))).toEqual([{ mine: [], theirs: ["B"] }]);
  });
  test("random edits: diffs rebuild the text, and no added line is lost", () => {
    const pick = random(7);
    for (let round = 0; round < 3000; round++) {
      const start = scramble(text("a", "b", "c", "a", "b"), pick, "s");
      const mine = scramble(start, pick, "m");
      const theirs = scramble(start, pick, "t");
      expect(apply(start, mine)).toBe(mine);
      expect(joinMerged(merge(start, mine, start))).toBe(mine);
      expect(joinMerged(merge(start, start, theirs))).toBe(theirs);
      const parts = merge(start, mine, theirs);
      const everything = parts.flatMap((part) => (Array.isArray(part) ? part : [...part.mine, ...part.theirs]));
      for (const line of [...mine.split("\n"), ...theirs.split("\n")]) {
        if (/^[mt]/.test(line)) expect(everything, JSON.stringify({ start, mine, theirs })).toContain(line);
      }
    }
  });
  test("a complete rewrite of a very long sheet stays quick", () => {
    const long = (tag: string) => Array.from({ length: 40_000 }, (_, i) => tag + i).join("\n");
    const began = performance.now();
    expect(clashesIn(merge(long("a"), long("b"), long("c")))).toHaveLength(1);
    expect(performance.now() - began).toBeLessThan(2000);
  });
});

test("a line can be followed through an edit", () => {
  const changes = diffLines(text("a", "b", "c", "d"), text("new", "a", "B", "d"));
  expect([0, 3].map((line) => followLine(changes, line))).toEqual([1, 3]);
  expect(followLine(diffLines(text("a", "b"), text("a", "B")), 1)).toBe(1);
  expect(followLine(diffLines(text("a", "b"), "a"), 1)).toBeNull();
});
