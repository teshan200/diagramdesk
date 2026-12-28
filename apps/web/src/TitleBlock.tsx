import type { Problem } from "@diagramdesk/puml";

interface Props {
  name: string;
  type: string;
  scale: number;
  problem: Problem | null;
  onRename(name: string): void;
  onGoToProblem(line: number): void;
  onZoom(factor: number): void;
  onFit(): void;
}

/** The information panel in the corner of a technical drawing. */
export function TitleBlock({ name, type, scale, problem, onRename, onGoToProblem, onZoom, onFit }: Props) {
  return (
    <section className="title-block" aria-label="Title block">
      <label className="cell cell-name">
        <span className="cell-label">Drawing</span>
        <input
          value={name}
          maxLength={80}
          placeholder="Untitled"
          spellCheck={false}
          onChange={(event) => onRename(event.target.value)}
          onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()}
        />
      </label>
      <div className="cell cell-type">
        <span className="cell-label">Type</span>
        <span className="cell-value">{type}</span>
      </div>
      <div className="cell cell-check" role="status" data-problem={problem ? true : undefined}>
        <span className="cell-label">Check</span>
        {problem?.line ? (
          <button type="button" className="problem" title={problem.message} onClick={() => onGoToProblem(problem.line! - 1)}>
            Line {problem.line}: {problem.message}
          </button>
        ) : (
          <span className="cell-value">{problem ? problem.message : "No problems"}</span>
        )}
      </div>
      <div className="cell cell-scale">
        <span className="cell-label">Scale</span>
        <div className="scale">
          <button type="button" aria-label="Zoom out" onClick={() => onZoom(1 / 1.2)}>
            −
          </button>
          <output>{Math.round(scale * 100)}%</output>
          <button type="button" aria-label="Zoom in" onClick={() => onZoom(1.2)}>
            +
          </button>
          <button type="button" className="fit" onClick={onFit}>
            Fit
          </button>
        </div>
      </div>
    </section>
  );
}
