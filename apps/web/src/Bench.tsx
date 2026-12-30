import { detectType, starters, typeInText, typeNames } from "@diagramdesk/puml";
import { useEffect, useRef, useState } from "react";
import { CodeEditor, type CodeEditorHandle } from "./CodeEditor.tsx";
import { Sheet, type SheetHandle } from "./Sheet.tsx";
import { mayReplaceSaved, saveHandoff } from "./storage.ts";
import { TitleBlock } from "./TitleBlock.tsx";
import { useDrawing } from "./useDrawing.ts";

const first = starters[0]!;
const FIRST_LINE = first.source.split("\n").findIndex((line) => line.includes("->"));

/** The working sheet on the landing page. It uses the same parts as the editor. */
export function Bench() {
  const [sample, setSample] = useState(first);
  const [sampleSvg, setSampleSvg] = useState<string | null>(null);
  const [name, setName] = useState(first.name);
  const [source, setSource] = useState(first.source);
  const [activeLine, setActiveLine] = useState<number | null>(FIRST_LINE);
  const [hoverLine, setHoverLine] = useState<number | null>(null);
  const [scale, setScale] = useState(1);
  const editor = useRef<CodeEditorHandle>(null);
  const sheet = useRef<SheetHandle>(null);
  const root = useRef<HTMLDivElement>(null);
  const { svg, problem, stale, startEngine } = useDrawing(source, { source: sample.source, svg: sampleSvg });

  useEffect(() => {
    const request = new AbortController();
    setSampleSvg(null);
    fetch(`${import.meta.env.BASE_URL}samples/${sample.type}.svg`, { signal: request.signal })
      .then((response) => (response.ok ? response.text() : Promise.reject(new Error("missing"))))
      .then(setSampleSvg)
      .catch(() => {
        // Without the finished drawing, the sheet waits for the first edit.
      });
    return () => request.abort();
  }, [sample]);

  useEffect(() => {
    for (const link of document.querySelectorAll<HTMLAnchorElement>("[data-sample]")) {
      if (link.dataset.sample === sample.type) link.setAttribute("aria-current", "true");
      else link.removeAttribute("aria-current");
    }
  }, [sample]);

  useEffect(() => {
    const links = document.querySelectorAll<HTMLAnchorElement>("[data-sample]");
    const onPick = (event: MouseEvent) => {
      if (event.ctrlKey || event.metaKey || event.shiftKey) return;
      const type = (event.currentTarget as HTMLElement).dataset.sample;
      const next = starters.find((starter) => starter.type === type);
      if (!next) return;
      event.preventDefault();
      setSample(next);
      setName(next.name);
      editor.current!.replaceAll(next.source);
      sheet.current!.fit();
      const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
      // Where there is room, the kinds stay in view above the sheet.
      root.current!.scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "nearest" });
    };
    for (const link of links) link.addEventListener("click", onPick);
    return () => {
      for (const link of links) link.removeEventListener("click", onPick);
    };
  }, []);

  function continueInEditor(event: React.MouseEvent) {
    if (source === first.source) return;
    if (!mayReplaceSaved({ name, source })) {
      event.preventDefault();
      return;
    }
    saveHandoff({ name, source });
  }

  const type = detectType(source);
  return (
    <div ref={root} className="bench-frame">
      <div className="bench-bar">
        <p>
          {sample === first
            ? "This sheet is live. Change “Dune” to another book, or click an arrow."
            : "This sheet is live. Change a name and watch the drawing."}
        </p>
        <a href="edit/" onClick={continueInEditor}>
          Continue in the editor
        </a>
      </div>
      <div className="bench">
        <div className="bench-code" onFocus={startEngine}>
          <CodeEditor
            ref={editor}
            initialSource={first.source}
            initialLine={FIRST_LINE}
            problem={problem}
            hoverLine={stale ? null : hoverLine}
            onChange={setSource}
            onCursorLine={setActiveLine}
          />
        </div>
        <div className="sheet">
          <Sheet
            ref={sheet}
            inPage
            svg={svg}
            label={`${name || "Untitled"}, ${typeInText(type)} diagram`}
            stale={stale}
            status={stale ? "Showing the last drawing that worked" : null}
            activeLine={stale ? null : activeLine}
            hoverLine={stale ? null : hoverLine}
            onHoverLine={setHoverLine}
            onPickLine={(line) => {
              if (!stale) editor.current!.goToLine(line);
            }}
            onZoom={setScale}
          />
          <TitleBlock
            name={name}
            type={typeNames[type]}
            scale={scale}
            problem={problem}
            onRename={setName}
            onGoToProblem={(line) => editor.current!.goToLine(line)}
            onZoom={(factor) => sheet.current!.zoomBy(factor)}
            onFit={() => sheet.current!.fit()}
          />
        </div>
      </div>
    </div>
  );
}
