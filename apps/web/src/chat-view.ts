/** Shows a drawing inside a Claude or ChatGPT conversation. */
import { App } from "@modelcontextprotocol/ext-apps";
import DOMPurify from "dompurify";
import css from "./chat-view.css?inline";

DOMPurify.addHook("uponSanitizeElement", (node, { tagName }) => {
  if (tagName !== "image") return;
  const icon = [...(node as Element).attributes].filter(({ name }) => /(?:^|:)(?:href|src)$/i.test(name));
  if (!icon.length || icon.some(({ value }) => !/^data:image\/png;base64,[\w+/=]*$/.test(value))) (node as Element).remove();
});

interface Sheet {
  id: string;
  name: string;
  type: string;
  revision: number;
  url: string;
}
interface Drawing {
  svg: string | null;
  code: string;
  changedLines: number[];
}

const MIN = 0.1;
const MAX = 6;

const make = (tag: string, className = "", text = "") => {
  const element = document.createElement(tag);
  element.className = className;
  element.textContent = text;
  return element;
};
const button = (label: string, text: string, action: () => void) => {
  const element = make("button", "", text) as HTMLButtonElement;
  element.type = "button";
  element.setAttribute("aria-label", label);
  element.onclick = action;
  return element;
};

const style = make("style");
style.textContent = css;
document.head.append(style);

const root = document.getElementById("root")!;
const paper = make("div", "paper");
const block = make("div", "title-block");
const status = make("p", "status", "Waiting for the drawing");
status.setAttribute("role", "status");
root.append(paper, block, status);

const app = new App({ name: "Diagram Desk", version: "0.1.0" });
const view = { x: 0, y: 0, scale: 1 };
let size = { w: 0, h: 0 };
let drawn: SVGSVGElement | null = null;

const place = () => {
  if (drawn) drawn.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.scale})`;
};
function fit() {
  const [w, h] = [paper.clientWidth, paper.clientHeight];
  view.scale = Math.min(1.25, Math.max(MIN, Math.min((w - 32) / size.w, (h - 32) / size.h)));
  view.x = (w - size.w * view.scale) / 2;
  view.y = (h - size.h * view.scale) / 2;
  place();
}
function zoom(factor: number, x = paper.clientWidth / 2, y = paper.clientHeight / 2) {
  const next = Math.min(MAX, Math.max(MIN, view.scale * factor));
  view.x = x - ((x - view.x) * next) / view.scale;
  view.y = y - ((y - view.y) * next) / view.scale;
  view.scale = next;
  place();
}

/** Tells the assistant which part was clicked, so "make this one blue" makes sense. */
function select(line: number, sheet: Sheet, code: string) {
  for (const part of drawn!.querySelectorAll("[data-source-line]")) {
    part.classList.toggle("is-picked", Number(part.getAttribute("data-source-line")) === line);
  }
  const text = code.split("\n")[line]?.trim() ?? "";
  status.textContent = `Selected line ${line + 1}: ${text}`;
  if (!app.getHostCapabilities()?.updateModelContext) return;
  void app
    .updateModelContext({
      content: [{ type: "text", text: `In the diagram "${sheet.name}" (${sheet.url}), the user selected line ${line + 1}: ${text}` }],
    })
    .catch(() => {});
}

function show(sheet: Sheet, { svg, code, changedLines }: Drawing) {
  const open = button("Open in Diagram Desk", "Open in Diagram Desk", () => void app.openLink({ url: sheet.url }));
  open.className = "open";
  const cell = (label: string, value: string, className = "") => {
    const element = make("div", `cell ${className}`);
    element.append(make("span", "label", label), make("span", "value", value));
    return element;
  };
  block.replaceChildren(
    cell("Drawing", sheet.name || "Untitled", "name"),
    cell("Type", sheet.type),
    cell("Revision", String(sheet.revision)),
    open,
  );

  // Labels are written by people. Nothing in them may run, load or lead elsewhere.
  // The only pictures are icons that the drawing holds itself.
  const clean = DOMPurify.sanitize(svg ?? "", {
    USE_PROFILES: { svg: true, svgFilters: true },
    FORBID_TAGS: ["style", "foreignObject", "a"],
    RETURN_DOM_FRAGMENT: true,
  });
  drawn = clean?.querySelector("svg") ?? null;
  if (!drawn) {
    paper.replaceChildren();
    paper.hidden = true;
    status.textContent = "This drawing cannot be shown here. Open it in Diagram Desk.";
    return;
  }
  paper.hidden = false;
  const box = drawn.viewBox.baseVal;
  size = { w: box.width || 400, h: box.height || 300 };
  drawn.setAttribute("width", String(size.w));
  drawn.setAttribute("height", String(size.h));
  drawn.setAttribute("role", "img");
  drawn.setAttribute("aria-label", `${sheet.name || "Untitled"}, ${sheet.type.toLowerCase()} diagram`);
  for (const part of drawn.querySelectorAll("[data-source-line]")) {
    part.classList.toggle("is-changed", changedLines.includes(Number(part.getAttribute("data-source-line"))));
  }
  const tools = make("div", "tools");
  tools.append(button("Zoom out", "−", () => zoom(1 / 1.25)), button("Zoom in", "+", () => zoom(1.25)), button("Fit the drawing", "Fit", fit));
  paper.replaceChildren(drawn, tools);
  paper.style.height = `${Math.min(440, Math.max(180, size.h + 40))}px`;
  status.textContent = changedLines.length ? "Changes are marked in red." : "";
  fit();

  let from: { x: number; y: number; moved: boolean } | null = null;
  paper.onpointerdown = (event) => {
    if ((event.target as Element).closest(".tools")) return;
    from = { x: event.clientX, y: event.clientY, moved: false };
  };
  paper.onpointermove = (event) => {
    if (!from) return;
    const [dx, dy] = [event.clientX - from.x, event.clientY - from.y];
    if (!from.moved && Math.hypot(dx, dy) < 4) return;
    if (!from.moved) paper.setPointerCapture(event.pointerId);
    view.x += dx;
    view.y += dy;
    from = { x: event.clientX, y: event.clientY, moved: true };
    place();
  };
  paper.onpointerup = (event) => {
    const wasClick = from && !from.moved;
    from = null;
    const line = (event.target as Element).closest("[data-source-line]")?.getAttribute("data-source-line");
    if (wasClick && line) select(Number(line), sheet, code);
  };
  paper.onpointercancel = () => void (from = null);
}

// A plain wheel keeps scrolling the conversation.
paper.addEventListener(
  "wheel",
  (event) => {
    if (!event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    const { left, top } = paper.getBoundingClientRect();
    zoom(Math.exp(-event.deltaY / 300), event.clientX - left, event.clientY - top);
  },
  { passive: false },
);
new ResizeObserver(() => drawn && fit()).observe(paper);

app.addEventListener("toolresult", (result) => {
  const drawing = (result._meta as { diagramdesk?: Drawing } | undefined)?.diagramdesk;
  if (!result.isError && drawing && result.structuredContent) {
    return show(result.structuredContent as unknown as Sheet, drawing);
  }
  paper.hidden = true;
  block.replaceChildren();
  status.textContent = result.isError ? "Nothing was drawn. The reason is in the chat." : "There is no drawing to show.";
});
app.addEventListener("toolcancelled", () => void (status.textContent = "Cancelled."));
const follow = (theme?: string) => theme && (document.documentElement.dataset.theme = theme);
app.addEventListener("hostcontextchanged", ({ theme }) => void follow(theme));
void app.connect().then(() => follow(app.getHostContext()?.theme));
