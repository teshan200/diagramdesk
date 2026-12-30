import { typeNames, typeWords } from "@diagramdesk/puml";
import type { ListedSheet } from "./api.ts";

/** Matches the server's limit. */
const MAX_NAME = 80;

// Without punctuation, "Shop (copy)" comes before "Shop (copy 2)".
const inOrder = new Intl.Collator(undefined, { numeric: true, sensitivity: "base", ignorePunctuation: true }).compare;
const named = (sheet: ListedSheet) => sheet.name || "Untitled";
const newestFirst = (a: ListedSheet, b: ListedSheet) => b.changedAt - a.changedAt;

export const orders = {
  changed: { label: "Last changed", compare: newestFirst },
  name: { label: "Name", compare: (a: ListedSheet, b: ListedSheet) => inOrder(named(a), named(b)) || newestFirst(a, b) },
  type: { label: "Type", compare: (a: ListedSheet, b: ListedSheet) => inOrder(typeNames[a.type], typeNames[b.type]) || newestFirst(a, b) },
};
export type Order = keyof typeof orders;

/** Lower case and without accents, so "resume" also finds "Résumé". */
const plain = (text: string) => text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();

/** The diagrams whose name and type hold every word that was typed. */
export function findSheets(sheets: ListedSheet[], typed: string, order: Order): ListedSheet[] {
  const words = plain(typed).split(/\s+/).filter(Boolean);
  return sheets
    .filter((sheet) => {
      const text = plain(`${named(sheet)} ${typeNames[sheet.type]} ${typeWords(sheet.type)}`);
      return words.every((word) => text.includes(word));
    })
    .sort(orders[order].compare);
}

/** "Shop (copy)", then "Shop (copy 2)". A copy of a copy does not pile them up. */
export function copyName(name: string, taken: string[]): string {
  const base = (name || "Untitled").replace(/ \(copy(?: \d+)?\)$/, "");
  const used = new Set(taken.map((other) => other.toLowerCase()));
  for (let count = 1; ; count++) {
    const end = count === 1 ? " (copy)" : ` (copy ${count})`;
    const wanted = base.slice(0, MAX_NAME - end.length).trimEnd() + end;
    if (!used.has(wanted.toLowerCase())) return wanted;
  }
}
