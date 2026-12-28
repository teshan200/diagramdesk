import { expect } from "vitest";
import { findProblem, starters, type DiagramType } from "../../puml/src/index.ts";
import type { ServerRenderer } from "../src/server.ts";

export const uml = (body: string) => `@startuml\n${body}\n@enduml`;
export const body = (source: string) => source.split("\n").slice(1, -1).join("\n");
export function done<T extends object>(result: T | { refused: string }): T {
  if ("refused" in result) throw new Error(result.refused);
  return result;
}
/** Every word on the sheet. Long labels are split over several lines. */
export const wordsOn = (svg: string) => [...svg.matchAll(/<text[^>]*>([^<]*)</g)].map((m) => m[1]).join(" ").replace(/\s+/g, " ");
export async function draw(renderer: ServerRenderer, source: string) {
  const svg = await renderer.render(source);
  expect(findProblem(svg), source).toBeNull();
  const parts = [...svg.matchAll(/class="(?:entity|participant participant-head)" data-qualified-name="([^"]+)"[^>]*?data-source-line="(\d+)"/g)];
  const arrows = [...svg.matchAll(/<g [^>]*class="(?:link|message)"[^>]*?data-source-line="(\d+)"/g)].map((m) => Number(m[1]));
  return {
    svg,
    names: [...new Set(parts.map((m) => m[1]!))],
    lineOf: (name: string) => Number(parts.find((m) => m[1] === name)![2]),
    arrows: [...new Set(arrows)],
    /** Where each part's name is written on the sheet. */
    places: Object.fromEntries(
      [...svg.matchAll(/data-qualified-name="([^"]+)"(?:(?!data-qualified-name)[^])*?<text x="([\d.]+)" y="([\d.]+)"/g)]
        // Start and end dots have no words of their own.
        .filter((m) => !m[1]!.startsWith("."))
        .map((m) => [m[1]!, `${Math.round(Number(m[2]))},${Math.round(Number(m[3]))}`] as const)
        .reverse(),
    ),
  };
}

const linked = starters.filter(({ type }) => type !== "activity" && type !== "mindmap");
// The same drawings with nothing declared, which is how many people write them.
const bare: [DiagramType, string][] = [
  ["sequence", uml("Ann -> Bob : hi\nBob --> Ann : yo\nBob -> Cy : hey")],
  ["class", uml("Cat --|> Pet\nDog --|> Pet\nCat *-- \"4\" Leg")],
  ["component", uml("[Web shop] --> [Stock]\n[Stock] --> Feed")],
  ["state", uml("[*] --> Empty\nEmpty --> Holding\nEmpty --> Broken\nHolding --> Open")],
  ["er", uml("entity Book {\n}\nBook ||--o{ Loan\nReader ||--o{ Loan")],
  ["usecase", uml(":Ann: --> (Buy a book)\nMember --> (Buy a book)")],
];

export const drawings = [...linked.map(({ type, source }): [DiagramType, string] => [type, source]), ...bare];
