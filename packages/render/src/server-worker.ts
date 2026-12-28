/** Runs inside a Node worker thread. See server.ts for the side that owns it. */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import { parentPort } from "node:worker_threads";
import * as fontkit from "fontkit";
import { MiniDocument, MiniSerializer, type MeasureText } from "./mini-dom.ts";

const require = createRequire(import.meta.url);

// Arimo has the same letter widths as Arial, which is what browsers usually
// pick for PlantUML's default "sans-serif", so both sides lay out alike.
function loadFont(weight: 400 | 700) {
  const path = require.resolve(`@fontsource/arimo/files/arimo-latin-${weight}-normal.woff2`);
  return fontkit.create(readFileSync(path)) as fontkit.Font;
}
const regular = loadFont(400);
const bold = loadFont(700);

const measure: MeasureText = (font, text) => {
  const size = Number(/([\d.]+)px/.exec(font)?.[1] ?? 12);
  const face = /bold|[6-9]00/.test(font) ? bold : regular;
  const scale = size / face.unitsPerEm;
  return {
    width: face.layout(text).advanceWidth * scale,
    ascent: face.ascent * scale,
    descent: -face.descent * scale,
  };
};

const scope = globalThis as unknown as Record<string, unknown>;
const refuse = () => Promise.reject(new Error("Network access is turned off here"));

// The layout engine must load before `document` exists. With one present it
// tries to work out its own address from a script tag that is not there.
scope.location = { href: "https://engine.invalid/viz-global.js" };
vm.runInThisContext(readFileSync(require.resolve("@plantuml/core/viz-global.js"), "utf8"));

scope.window = globalThis;
scope.self = globalThis;
scope.document = new MiniDocument(measure);
scope.XMLSerializer = MiniSerializer;
scope.fetch = refuse;
scope.XMLHttpRequest = undefined;
scope.WebSocket = undefined;

await import("@plantuml/core/themes.js" as string);
const { renderToString } = (await import("@plantuml/core" as string)) as {
  renderToString(
    lines: string[],
    ok: (svg: string) => void,
    fail: (message: string) => void,
    options?: { dark?: boolean; maxSvgSize?: number },
  ): void;
};

parentPort!.on("message", ({ id, source, dark }: { id: number; source: string; dark: boolean }) => {
  renderToString(
    source.split(/\r\n|\r|\n/),
    (svg) => parentPort!.postMessage({ id, svg }),
    (error) => parentPort!.postMessage({ id, error: String(error) }),
    { dark },
  );
});
parentPort!.postMessage({ ready: true });
