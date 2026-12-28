export interface Problem {
  /** 1-based line in the source, when the engine names one. */
  line: number | null;
  message: string;
}

const entities: Record<string, string> = {
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#160;": " ",
  "&amp;": "&",
};

/**
 * PlantUML reports mistakes by drawing them, so an error arrives as a normal
 * SVG. This recognises that drawing and returns what it says.
 */
export function findProblem(svg: string): Problem | null {
  const texts = [...svg.matchAll(/<text\b[^>]*>([^<]*)<\/text>/g)].map((match) =>
    match[1]!.replace(/&(?:lt|gt|quot|amp|#160);/g, (entity) => entities[entity]!).trim(),
  );
  const at = texts.findIndex((text) => /^\[From .*\(line \d+\)\s*\]$/.test(text));
  if (at < 0) return null;
  const line = Number(/\(line (\d+)\)/.exec(texts[at]!)![1]);
  const detail = texts.slice(at + 1).filter(Boolean).at(-1) ?? "";
  const message = /syntax error/i.test(detail) ? "" : detail;
  return { line, message: message || "not valid PlantUML" };
}
