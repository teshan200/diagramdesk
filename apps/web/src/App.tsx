import { detectType, insertLines, insertsFor, starters, typeNames } from "@diagramdesk/puml";
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { CodeEditor, type CodeEditorHandle } from "./CodeEditor.tsx";
import { savePng, saveSource, saveSvg } from "./export.ts";
import { Icon } from "./icons.tsx";
import { Menu } from "./Menu.tsx";
import { Sheet, type SheetHandle } from "./Sheet.tsx";
import { clearHandoff, readHandoff, readSheet, saveSheet } from "./storage.ts";
import { TitleBlock } from "./TitleBlock.tsx";
import { useDrawing } from "./useDrawing.ts";

const REPOSITORY = "https://github.com/teshan200/diagramdesk";
export function App() {
  const [initial] = useState(() => readHandoff() ?? readSheet() ?? starters[0]!);
  const [name, setName] = useState(initial.name);
  const [source, setSource] = useState(initial.source);
  const { svg, problem, setProblem, stale, upToDate } = useDrawing(source);
  const [activeLine, setActiveLine] = useState<number | null>(null);
  const [hoverLine, setHoverLine] = useState<number | null>(null);
  const [scale, setScale] = useState(1);
  const [codeOpen, setCodeOpen] = useState(false);
  const [codeWidth, setCodeWidth] = useState(420);
  const editor = useRef<CodeEditorHandle>(null);
  const sheet = useRef<SheetHandle>(null);
  const file = useRef<HTMLInputElement>(null);

  useEffect(clearHandoff, []);

  useEffect(() => {
    const timer = setTimeout(() => saveSheet({ name, source }), 300);
    return () => clearTimeout(timer);
  }, [name, source]);

  useEffect(() => {
    document.title = `${name || "Untitled"} - Diagram Desk`;
  }, [name]);

  const replaceSheet = useCallback((nextName: string, nextSource: string) => {
    setName(nextName);
    editor.current!.replaceAll(nextSource);
    sheet.current!.fit();
  }, []);

  async function openFile(chosen: File | undefined) {
    if (chosen) replaceSheet(chosen.name.replace(/\.[^.]+$/, ""), await chosen.text());
  }

  function insert(lines: string[]) {
    const { after, text } = insertLines(source, editor.current!.cursorLine(), lines);
    editor.current!.insertAfter(after, text);
  }

  const type = detectType(source);

  return (
    <div
      className="app"
      style={{ "--code-width": `${codeWidth}px` } as React.CSSProperties}
      data-code-open={codeOpen || undefined}
    >
      <header className="bar">
        <h1>
          <a href="../">Diagram Desk</a>
        </h1>
        <Menu
          label="New"
          items={starters.map((starter) => ({
            label: typeNames[starter.type],
            detail: starter.name,
            onSelect: () => replaceSheet(starter.name, starter.source),
          }))}
        />
        <button type="button" className="bar-button" onClick={() => file.current!.click()}>
          Open
        </button>
        <input
          ref={file}
          type="file"
          hidden
          accept=".puml,.plantuml,.pu,.iuml,.wsd,.txt"
          onChange={(event) => {
            void openFile(event.target.files?.[0]);
            event.target.value = "";
          }}
        />
        <Menu
          label="Export"
          items={[
            { label: "SVG", detail: "Sharp at any size", disabled: !svg, onSelect: () => saveSvg(name, svg!) },
            {
              label: "PNG",
              detail: "For documents and chat",
              disabled: !svg,
              onSelect: () =>
                void savePng(name, svg!).catch((error: Error) => setProblem({ line: null, message: error.message })),
            },
            { label: "PUML", detail: "The code", onSelect: () => saveSource(name, source) },
          ]}
        />
        <a className="bar-button bar-end" href={REPOSITORY}>
          Source code
        </a>
      </header>

      <main className="desk">
        <section className="code-panel" aria-label="Code">
          <CodeEditor
            ref={editor}
            initialSource={initial.source}
            problem={problem}
            hoverLine={stale ? null : hoverLine}
            onChange={setSource}
            onCursorLine={setActiveLine}
          />
        </section>
        <Divider width={codeWidth} onResize={setCodeWidth} />
        <nav className="tools" aria-label="Insert">
          {insertsFor(type).map((item) => (
            <button key={item.label} type="button" onClick={() => insert(item.lines)}>
              <Icon name={item.icon} />
              <span>{item.label}</span>
            </button>
          ))}
        </nav>
        <div className="sheet">
          <Sheet
            ref={sheet}
            svg={svg}
            label={`${name || "Untitled"}, ${typeNames[type].toLowerCase()} diagram`}
            stale={stale}
            status={svg ? (problem ? "Showing the last drawing that worked" : null) : problem ? null : "Loading the drawing engine"}
            activeLine={stale ? null : activeLine}
            hoverLine={stale ? null : hoverLine}
            onHoverLine={setHoverLine}
            onPickLine={(line) => {
              if (!stale) editor.current!.goToLine(line, false);
            }}
            editing={{
              type,
              source,
              ready: upToDate,
              onEdit: (next, line) => editor.current!.applyEdit(next, line),
              onUndo: () => editor.current!.undo(),
              onRedo: () => editor.current!.redo(),
            }}
            onZoom={setScale}
          />
          <TitleBlock
            name={name}
            type={typeNames[type]}
            scale={scale}
            problem={problem}
            onRename={setName}
            onGoToProblem={(line) => {
              setCodeOpen(true);
              editor.current!.goToLine(line);
            }}
            onZoom={(factor) => sheet.current!.zoomBy(factor)}
            onFit={() => sheet.current!.fit()}
          />
        </div>
      </main>
      <button type="button" className="code-toggle" aria-expanded={codeOpen} onClick={() => setCodeOpen(!codeOpen)}>
        {codeOpen ? "Hide code" : "Edit code"}
      </button>
    </div>
  );
}

function Divider({ width, onResize }: { width: number; onResize(width: number): void }) {
  const limit = (value: number) => Math.round(Math.min(Math.max(value, 260), innerWidth - 420));
  const start = useRef<{ x: number; width: number } | null>(null);
  return (
    <div
      className="divider"
      role="separator"
      aria-label="Resize code panel"
      aria-orientation="vertical"
      aria-valuenow={width}
      aria-valuemin={260}
      tabIndex={0}
      onPointerDown={(event: PointerEvent<HTMLDivElement>) => {
        start.current = { x: event.clientX, width };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        if (start.current) onResize(limit(start.current.width + event.clientX - start.current.x));
      }}
      onPointerUp={() => (start.current = null)}
      onPointerCancel={() => (start.current = null)}
      onKeyDown={(event: KeyboardEvent) => {
        const step = { ArrowLeft: -20, ArrowRight: 20 }[event.key];
        if (step) onResize(limit(width + step));
      }}
    />
  );
}
