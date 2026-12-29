/** Runs inside a Node worker thread. See server.ts for the side that owns it. */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import { parentPort } from "node:worker_threads";
import * as fontkit from "fontkit";
import { linkLibraries, useShippedLibraries } from "@diagramdesk/puml";
import { offerLibraries, type Library } from "./library.ts";
import { MiniDocument, MiniSerializer, type MeasureText } from "./mini-dom.ts";

const require = createRequire(import.meta.url);

function loadFont(family: string, weight: 400 | 700) {
  const path = require.resolve(`@fontsource/${family}/files/${family}-latin-${weight}-normal.woff2`);
  return fontkit.create(readFileSync(path)) as fontkit.Font;
}
const loadFamily = (family: string) => ({ regular: loadFont(family, 400), bold: loadFont(family, 700) });
// Open fonts with the letter widths of the ones PlantUML drawings ask for:
// Arimo matches Arial, the usual "sans-serif", and DejaVu Sans is close to Verdana.
const arimo = loadFamily("arimo");
const dejavu = loadFamily("dejavu-sans");

const measure: MeasureText = (font, text) => {
  const size = Number(/([\d.]+)px/.exec(font)?.[1] ?? 12);
  const family = /verdana|dejavu/i.test(font) ? dejavu : arimo;
  const face = /bold|[6-9]00/.test(font) ? family.bold : family.regular;
  const scale = size / face.unitsPerEm;
  return {
    // Common fixed-width fonts are all six tenths of their height.
    width: /mono|courier/i.test(font) ? text.length * size * 0.6 : face.layout(text).advanceWidth * scale,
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

const readLibrary = async (name: string) => JSON.parse(readFileSync(new URL(`../vendor/${name}/library.json`, import.meta.url), "utf8")) as Library;
offerLibraries(scope, { c4: () => readLibrary("c4"), azure: () => readLibrary("azure") });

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
    useShippedLibraries(source).split(/\r\n|\r|\n/),
    (svg) => parentPort!.postMessage({ id, svg: linkLibraries(svg, source) }),
    (error) => parentPort!.postMessage({ id, error: String(error) }),
    { dark },
  );
});
// First drawings are slow, and so is loading a library. Done here, that does not use up the time of a real diagram.
const warmUp = [["!include <C4/C4_Context>", 'Person(a, "A")'], ["!include <azure/AzureCommon>", "[A] --> [B]"], ["A -> B"]];
for (const lines of warmUp) await new Promise<void>((done) => renderToString(["@startuml", ...lines, "@enduml"], () => done(), () => done()));
parentPort!.postMessage({ ready: true });
