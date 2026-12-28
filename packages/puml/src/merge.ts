/** Lines `start` to `end` (not included) of the old text became `lines`. */
export interface Change {
  start: number;
  end: number;
  lines: string[];
}

// Past this many comparisons, a rewritten stretch counts as one change.
const MAX_CELLS = 4_000_000;

export function diffLines(before: string, after: string): Change[] {
  const a = before.split("\n");
  const b = after.split("\n");
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a.at(-1 - tail) === b.at(-1 - tail)) tail++;
  const n = a.length - head - tail;
  const m = b.length - head - tail;
  if (!n && !m) return [];
  if (!n || !m || n * m > MAX_CELLS) return [{ start: head, end: head + n, lines: b.slice(head, head + m) }];

  // Longest common run of lines, counted from the end so changes read top down.
  const width = m + 1;
  const common = new Uint32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      common[i * width + j] =
        a[head + i] === b[head + j]
          ? common[(i + 1) * width + j + 1]! + 1
          : Math.max(common[(i + 1) * width + j]!, common[i * width + j + 1]!);
    }
  }
  const changes: Change[] = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[head + i] === b[head + j]) {
      i++;
      j++;
      continue;
    }
    const change: Change = { start: head + i, end: head + i, lines: [] };
    while ((i < n || j < m) && !(i < n && j < m && a[head + i] === b[head + j])) {
      if (j >= m || (i < n && common[(i + 1) * width + j]! >= common[i * width + j + 1]!)) i++;
      else change.lines.push(b[head + j++]!);
    }
    change.end = head + i;
    changes.push(change);
  }
  return changes;
}

/** Where a line ended up after an edit, or null when the edit changed it. */
export function followLine(changes: Change[], line: number): number | null {
  let moved = line;
  for (const { start, end, lines } of changes) {
    if (line < start) break;
    if (line < end) {
      // A line rewritten in place is still the same line.
      return end - start === lines.length ? moved : null;
    }
    moved += lines.length - (end - start);
  }
  return moved;
}

export interface Clash {
  mine: string[];
  theirs: string[];
}
export type Merged = (string[] | Clash)[];

/** Combines two edits of the same text. Only edits to the same lines clash. */
export function merge(base: string, mine: string, theirs: string): Merged {
  const lines = base.split("\n");
  const left = diffLines(base, mine);
  const right = diffLines(base, theirs);
  const parts: Merged = [];
  const keep = (text: string[]) => {
    const last = parts.at(-1);
    if (Array.isArray(last)) last.push(...text);
    else if (text.length) parts.push([...text]);
  };
  let at = 0;
  while (left.length || right.length) {
    const start = Math.min(left[0]?.start ?? Infinity, right[0]?.start ?? Infinity);
    keep(lines.slice(at, start));
    // Lines added here go in first. They do not touch the lines that follow.
    const added = [right, left].flatMap((side) => {
      const next = side[0];
      return next?.start === start && next.end === start ? [side.shift()!.lines] : [];
    });
    if (added.length) {
      const [first, second] = added;
      keep(first!);
      if (second && second.join("\n") !== first!.join("\n")) keep(second);
      at = start;
      continue;
    }

    // Gather every change that overlaps, from either side.
    let end = start;
    const mineHere: Change[] = [];
    const theirsHere: Change[] = [];
    const touches = (change: Change | undefined) =>
      change && (change.start < end || (change.start === start && end === start));
    for (;;) {
      const [from, into] = touches(right[0]) ? [right, theirsHere] : touches(left[0]) ? [left, mineHere] : [];
      if (!from || !into) break;
      const change = from.shift()!;
      into.push(change);
      end = Math.max(end, change.end);
    }
    const apply = (changes: Change[]) => {
      const text: string[] = [];
      let i = start;
      for (const change of changes) {
        text.push(...lines.slice(i, change.start), ...change.lines);
        i = change.end;
      }
      return [...text, ...lines.slice(i, end)];
    };
    const ours = apply(mineHere);
    const other = apply(theirsHere);
    if (!theirsHere.length || ours.join("\n") === other.join("\n")) keep(ours);
    else if (!mineHere.length) keep(other);
    else parts.push({ mine: ours, theirs: other });
    at = end;
  }
  keep(lines.slice(at));
  return parts;
}

export const clashesIn = (merged: Merged): Clash[] => merged.filter((part): part is Clash => !Array.isArray(part));

/** Writes out a merge. `choices` settles the clashes, in order. */
export function joinMerged(merged: Merged, choices: ("mine" | "theirs")[] = []): string {
  let clash = 0;
  return merged.flatMap((part) => (Array.isArray(part) ? part : part[choices[clash++] ?? "mine"])).join("\n");
}
