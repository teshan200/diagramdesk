/** Runs inside a Web Worker. Text is measured with the visitor's own fonts. */
import { linkLibraries, useShippedLibraries } from "@diagramdesk/puml";
import { offerLibraries, type Library } from "./library.ts";
import { MiniDocument, MiniSerializer, type MeasureText } from "./mini-dom.ts";

const context = new OffscreenCanvas(1, 1).getContext("2d")!;
const measure: MeasureText = (font, text) => {
  context.font = /px\s+\S/.test(font) ? font : `${font} sans-serif`;
  const box = context.measureText(text);
  return {
    width: box.width,
    ascent: box.fontBoundingBoxAscent,
    descent: box.fontBoundingBoxDescent,
  };
};

const scope = globalThis as unknown as Record<string, unknown>;

type Viz = { instance?: unknown; default?: Viz };
const loaded = (await import("@plantuml/core/viz-global.js" as string)) as Viz;
scope.PLANTUML_VIZ = [loaded, loaded.default, scope.Viz as Viz].find(
  (viz) => typeof viz?.instance === "function",
);

scope.window = globalThis;
scope.document = new MiniDocument(measure);
scope.XMLSerializer = MiniSerializer;

// Each file is only fetched when a sheet asks for it.
offerLibraries(scope, {
  c4: async () => ((await import("../vendor/c4/library.json" as string)) as { default: Library }).default,
  azure: async () => ((await import("../vendor/azure/library.json" as string)) as { default: Library }).default,
});

await import("@plantuml/core/themes.js" as string);
const { renderToString } = (await import("@plantuml/core" as string)) as {
  renderToString(
    lines: string[],
    ok: (svg: string) => void,
    fail: (message: string) => void,
    options?: { dark?: boolean },
  ): void;
};

addEventListener("message", (event: MessageEvent<{ id: number; source: string; dark: boolean }>) => {
  const { id, source, dark } = event.data;
  renderToString(
    useShippedLibraries(source).split(/\r\n|\r|\n/),
    (svg) => postMessage({ id, svg: linkLibraries(svg, source) }),
    (error) => postMessage({ id, error: String(error) }),
    { dark },
  );
});
postMessage({ ready: true });
