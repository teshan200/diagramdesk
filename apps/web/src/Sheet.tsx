import DOMPurify from "dompurify";
import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type Ref,
} from "react";

export interface SheetHandle {
  fit(): void;
  zoomBy(factor: number): void;
}

interface Props {
  ref: Ref<SheetHandle>;
  svg: string | null;
  label: string;
  stale: boolean;
  status: string | null;
  /** Set when the sheet sits in a page that scrolls. Zooming then needs Ctrl. */
  inPage?: boolean;
  activeLine: number | null;
  hoverLine: number | null;
  onHoverLine(line: number | null): void;
  onPickLine(line: number): void;
  onZoom(scale: number): void;
}

interface Size {
  w: number;
  h: number;
}
/** Where the drawing's top-left corner sits on screen, and its scale. */
interface View {
  x: number;
  y: number;
  s: number;
}
/** The paper's rectangle, in the drawing's own units. */
interface Paper extends Size {
  x: number;
  y: number;
}

const COLUMNS = ["1", "2", "3", "4", "5", "6"];
const ROWS = ["A", "B", "C", "D"];
const EDGE = 16;
const ZONE = 18;
const MIN_SCALE = 0.1;
const MAX_SCALE = 6;

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

function fitView(viewport: Size, drawing: Size) {
  const small = viewport.w < 640;
  const margin = small ? 30 : 60;
  const titleBlock = small ? 0 : 84;
  const width = viewport.w - 2 * EDGE;
  const height = viewport.h - 2 * EDGE;
  const s = clamp(
    Math.min((width - 2 * margin) / drawing.w, (height - 2 * margin - titleBlock) / drawing.h),
    MIN_SCALE,
    1.25,
  );
  const paper = {
    w: width / s,
    h: height / s,
    x: (drawing.w - width / s) / 2,
    y: (drawing.h - (height - titleBlock) / s) / 2,
  };
  return { paper, view: { s, x: EDGE - paper.x * s, y: EDGE - paper.y * s } };
}

/** Grows the paper when an edited drawing no longer fits on it. */
function growPaper(paper: Paper, drawing: Size): Paper {
  const margin = 48;
  const x = Math.min(paper.x, -margin);
  const y = Math.min(paper.y, -margin);
  return {
    x,
    y,
    w: Math.max(paper.x + paper.w, drawing.w + margin) - x,
    h: Math.max(paper.y + paper.h, drawing.h + margin) - y,
  };
}

function toElement(markup: string): SVGSVGElement | null {
  const clean = DOMPurify.sanitize(markup, {
    USE_PROFILES: { svg: true, svgFilters: true },
    FORBID_TAGS: ["style", "foreignObject"],
    RETURN_DOM_FRAGMENT: true,
  });
  const svg = clean?.querySelector("svg");
  if (!svg) return null;
  // Lines are one pixel wide, so each gets a wide invisible twin to point at.
  for (const line of svg.querySelectorAll<SVGElement>("g[data-source-line] :is(line, path[fill=none])")) {
    const target = line.cloneNode() as SVGElement;
    target.removeAttribute("id");
    target.removeAttribute("style");
    target.setAttribute("class", "hit");
    line.after(target);
  }
  return svg;
}

const lineOf = (target: EventTarget | null) => {
  const part = (target as Element | null)?.closest?.("[data-source-line]");
  return part ? Number(part.getAttribute("data-source-line")) : null;
};

export function Sheet(props: Props) {
  const { ref, svg, label, stale, status, inPage = false, activeLine, hoverLine, onHoverLine, onPickLine, onZoom } = props;
  const viewport = useRef<HTMLDivElement>(null);
  const drawing = useRef<HTMLDivElement>(null);
  const size = useRef<Size | null>(null);
  const fitted = useRef(true);
  const drag = useRef<{ x: number; y: number; moved: boolean; line: number | null } | null>(null);
  const [view, setView] = useState<View>({ x: EDGE, y: EDGE, s: 1 });
  const [paper, setPaper] = useState<Paper | null>(null);
  const [bounds, setBounds] = useState<Size>({ w: 0, h: 0 });
  const [panning, setPanning] = useState(false);

  const fit = useCallback(() => {
    const box = viewport.current!;
    const next = fitView({ w: box.clientWidth, h: box.clientHeight }, size.current ?? { w: 400, h: 300 });
    fitted.current = true;
    setPaper(next.paper);
    setView(next.view);
  }, []);

  const zoomAt = useCallback((factor: number, px: number, py: number) => {
    fitted.current = false;
    setView((v) => {
      const s = clamp(v.s * factor, MIN_SCALE, MAX_SCALE);
      const k = s / v.s;
      return { s, x: px - (px - v.x) * k, y: py - (py - v.y) * k };
    });
  }, []);

  const pan = useCallback((dx: number, dy: number) => {
    fitted.current = false;
    setView((v) => ({ ...v, x: v.x + dx, y: v.y + dy }));
  }, []);

  const zoomBy = useCallback(
    (factor: number) => {
      const box = viewport.current!;
      zoomAt(factor, box.clientWidth / 2, box.clientHeight / 2);
    },
    [zoomAt],
  );

  useImperativeHandle(ref, () => ({ fit, zoomBy }), [fit, zoomBy]);

  useLayoutEffect(() => {
    const element = svg ? toElement(svg) : null;
    drawing.current!.replaceChildren(...(element ? [element] : []));
    if (!element) return;
    const [, , w, h] = (element.getAttribute("viewBox") ?? "").split(/[\s,]+/).map(Number);
    if (!w || !h) return;
    size.current = { w, h };
    element.removeAttribute("width");
    element.removeAttribute("height");
    element.style.cssText = "display:block;width:100%;height:100%;";
    if (fitted.current) fit();
    else setPaper((old) => old && growPaper(old, { w, h }));
  }, [svg, fit]);

  useEffect(() => {
    const box = viewport.current!;
    const observer = new ResizeObserver(() => {
      setBounds({ w: box.clientWidth, h: box.clientHeight });
      if (fitted.current) fit();
    });
    observer.observe(box);
    // React attaches wheel listeners as passive, which cannot stop page zoom.
    const onWheel = (event: WheelEvent) => {
      if (inPage && !event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const unit = event.deltaMode === 1 ? 16 : 1;
      if (event.ctrlKey || event.metaKey) {
        const rect = box.getBoundingClientRect();
        const step = clamp(event.deltaY * unit, -60, 60);
        zoomAt(Math.exp(-step * 0.006), event.clientX - rect.left, event.clientY - rect.top);
      } else if (event.shiftKey && !event.deltaX) {
        pan(-event.deltaY * unit, 0);
      } else {
        pan(-event.deltaX * unit, -event.deltaY * unit);
      }
    };
    box.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      observer.disconnect();
      box.removeEventListener("wheel", onWheel);
    };
  }, [fit, pan, zoomAt, inPage]);

  useEffect(() => onZoom(view.s), [view.s, onZoom]);

  useLayoutEffect(() => {
    for (const part of drawing.current!.querySelectorAll("[data-source-line]")) {
      const line = Number(part.getAttribute("data-source-line"));
      part.classList.toggle("is-active", line === activeLine);
      part.classList.toggle("is-hovered", line === hoverLine);
    }
  }, [svg, activeLine, hoverLine]);

  function onPointerDown(event: PointerEvent) {
    if (event.button > 1) return;
    drag.current = { x: event.clientX, y: event.clientY, moved: false, line: lineOf(event.target) };
    viewport.current!.setPointerCapture(event.pointerId);
  }
  function onPointerMove(event: PointerEvent) {
    const start = drag.current;
    if (!start) {
      onHoverLine(lineOf(event.target));
      return;
    }
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    if (!start.moved && Math.hypot(dx, dy) < 4) return;
    if (!start.moved) {
      start.moved = true;
      setPanning(true);
      onHoverLine(null);
    }
    pan(dx, dy);
    start.x = event.clientX;
    start.y = event.clientY;
  }
  function onPointerUp() {
    const start = drag.current;
    drag.current = null;
    setPanning(false);
    if (start && !start.moved && start.line !== null) onPickLine(start.line);
  }
  function onKeyDown(event: KeyboardEvent) {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const keys: Record<string, () => void> = {
      "+": () => zoomBy(1.2),
      "=": () => zoomBy(1.2),
      "-": () => zoomBy(1 / 1.2),
      "0": fit,
      ArrowLeft: () => pan(48, 0),
      ArrowRight: () => pan(-48, 0),
      ArrowUp: () => pan(0, 48),
      ArrowDown: () => pan(0, -48),
    };
    const action = keys[event.key];
    if (!action) return;
    event.preventDefault();
    action();
  }

  const edge = paper && {
    left: view.x + paper.x * view.s,
    top: view.y + paper.y * view.s,
    width: paper.w * view.s,
    height: paper.h * view.s,
  };

  return (
    <div
      ref={viewport}
      className="viewport"
      data-in-page={inPage || undefined}
      data-panning={panning || undefined}
      role="application"
      aria-label={`${label}. Arrow keys move the sheet, plus and minus zoom, zero fits it.`}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => {
        drag.current = null;
        setPanning(false);
      }}
      onPointerLeave={() => onHoverLine(null)}
      onKeyDown={onKeyDown}
    >
      {edge && <div className="paper" style={edge} />}
      <div
        ref={drawing}
        className="drawing"
        data-stale={stale || undefined}
        style={{
          left: view.x,
          top: view.y,
          width: (size.current?.w ?? 0) * view.s,
          height: (size.current?.h ?? 0) * view.s,
        }}
      />
      {edge && <Zones edge={edge} bounds={bounds} />}
      {status && <p className="sheet-status">{status}</p>}
    </div>
  );
}

/**
 * The lettered and numbered border of a technical drawing. It belongs to the
 * paper, but sticks to the window edge once you zoom in, so "C4" stays readable.
 */
function Zones({ edge, bounds }: { edge: { left: number; top: number; width: number; height: number }; bounds: Size }) {
  const right = edge.left + edge.width;
  const bottom = edge.top + edge.height;
  const left = Math.max(0, edge.left);
  const top = Math.max(0, edge.top);
  const visibleRight = Math.min(bounds.w, right);
  const visibleBottom = Math.min(bounds.h, bottom);
  if (visibleRight - left < ZONE * 3 || visibleBottom - top < ZONE * 3) return null;
  const column = edge.width / COLUMNS.length;
  const row = edge.height / ROWS.length;
  return (
    <div
      className="zones"
      aria-hidden="true"
      style={{ left, top, width: visibleRight - left, height: visibleBottom - top }}
    >
      <div className="zones-inner" style={{ inset: ZONE }} />
      {COLUMNS.map((name, i) => (
        <span key={name} className="zone zone-column" style={{ left: edge.left - left + i * column, width: column, height: ZONE }}>
          {name}
        </span>
      ))}
      {ROWS.map((name, i) => (
        <span key={name} className="zone zone-row" style={{ top: edge.top - top + i * row, height: row, width: ZONE }}>
          {name}
        </span>
      ))}
    </div>
  );
}
