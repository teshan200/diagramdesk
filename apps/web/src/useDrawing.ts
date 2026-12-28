import { findProblem, type Problem } from "@diagramdesk/puml";
import { BrowserRenderer } from "@diagramdesk/render/browser";
import EngineWorker from "@diagramdesk/render/browser-worker?worker";
import { useCallback, useEffect, useRef, useState } from "react";

const REDRAW_DELAY = 120;

/**
 * Turns code into a drawing. While the code matches `sample`, that finished
 * drawing is shown and the engine, which is several megabytes, stays unloaded.
 */
export function useDrawing(source: string, sample?: { source: string; svg: string | null }) {
  const [drawn, setDrawn] = useState<{ svg: string; source: string } | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const renderer = useRef<BrowserRenderer | null>(null);

  const startEngine = useCallback(() => {
    renderer.current ??= new BrowserRenderer(() => new EngineWorker());
    return renderer.current;
  }, []);

  useEffect(
    () => () => {
      renderer.current?.close();
      renderer.current = null;
    },
    [],
  );

  const isSample = sample?.source === source;
  const sampleSvg = sample?.svg ?? null;
  useEffect(() => {
    if (isSample) {
      setProblem(null);
      if (sampleSvg) setDrawn({ svg: sampleSvg, source });
      return;
    }
    let current = true;
    const timer = setTimeout(() => {
      startEngine().render(source, false, (result) => {
        if (!current) return;
        if ("error" in result) {
          setProblem({ line: null, message: result.error });
          return;
        }
        const found = findProblem(result.svg);
        setProblem(found);
        // Keep the last good drawing on the sheet while the code is broken.
        if (!found) setDrawn({ svg: result.svg, source });
      });
    }, REDRAW_DELAY);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [source, isSample, sampleSvg, startEngine]);

  return {
    svg: drawn?.svg ?? null,
    problem,
    setProblem,
    /** An old drawing's line numbers no longer match the code, so unlink the two. */
    stale: Boolean(problem && drawn),
    /** True once the drawing shows exactly this code. */
    upToDate: drawn?.source === source,
    startEngine,
  };
}
