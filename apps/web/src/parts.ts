/** Finding diagram parts in a drawing, and where they sit on screen. */
import type { DiagramType } from "@diagramdesk/puml";

export type PartRef = { kind: "part"; name: string } | { kind: "arrow"; line: number };

/** ER diagrams have lines, not arrows. */
export const arrowWord = (type: DiagramType) => (type === "er" || type === "chen" ? "line" : "arrow");

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

// A stem is the line from an attribute to its entity. Pointing at it means the attribute.
const PART = ".entity, .cluster, .participant, .participant-lifeline, .stem";
const ARROW = ".message, .link";

export function partAt(target: EventTarget | null): PartRef | null {
  const group = (target as Element | null)?.closest?.("[data-source-line]");
  if (!group) return null;
  if (group.matches(ARROW)) return { kind: "arrow", line: Number(group.getAttribute("data-source-line")) };
  const name = group.matches(PART) && group.getAttribute("data-qualified-name");
  return name ? { kind: "part", name } : null;
}

export const sameRef = (a: PartRef | null, b: PartRef | null) =>
  a === b || (a?.kind === "part" && b?.kind === "part" ? a.name === b.name : a?.kind === "arrow" && b?.kind === "arrow" && a.line === b.line);

export function elementsOf(root: Element, ref: PartRef): Element[] {
  if (ref.kind === "arrow") return [...root.querySelectorAll(`:is(${ARROW})[data-source-line="${ref.line}"]`)];
  // A participant is drawn at the top and the bottom. The top one stands for it.
  return [...root.querySelectorAll(":is(.entity, .cluster, .participant-head)")].filter(
    (element) => element.getAttribute("data-qualified-name") === ref.name,
  );
}

/** The box around some elements, measured from the viewport's corner. */
export function boxOf(viewport: Element, elements: Element[]): Box | null {
  const rects = elements.map((element) => element.getBoundingClientRect()).filter((rect) => rect.width || rect.height);
  if (!rects.length) return null;
  const origin = viewport.getBoundingClientRect();
  const left = Math.min(...rects.map((rect) => rect.left));
  const top = Math.min(...rects.map((rect) => rect.top));
  return {
    left: left - origin.left,
    top: top - origin.top,
    width: Math.max(...rects.map((rect) => rect.right)) - left,
    height: Math.max(...rects.map((rect) => rect.bottom)) - top,
  };
}

/** Everything that can be connected, in drawing order, without repeats. */
export function partNames(root: Element): string[] {
  const names = [...root.querySelectorAll(":is(.entity, .cluster, .participant-head)")].map(
    (element) => element.getAttribute("data-qualified-name") ?? "",
  );
  return [...new Set(names)].filter(Boolean);
}

export interface Placed<T> {
  value: T;
  box: Box;
}

/** Message lines from top to bottom. */
export function messagesInOrder(viewport: Element): Placed<number>[] {
  const lines = new Set([...viewport.querySelectorAll(".message")].map((m) => Number(m.getAttribute("data-source-line"))));
  return [...lines]
    .flatMap((value) => {
      const box = boxOf(viewport, elementsOf(viewport, { kind: "arrow", line: value }));
      return box ? [{ value, box }] : [];
    })
    .sort((a, b) => a.box.top - b.box.top);
}

/** Participant names from left to right. */
export function participantsInOrder(viewport: Element): Placed<string>[] {
  return partNames(viewport)
    .flatMap((value) => {
      const box = boxOf(viewport, elementsOf(viewport, { kind: "part", name: value }));
      return box ? [{ value, box }] : [];
    })
    .sort((a, b) => a.box.left - b.box.left);
}
