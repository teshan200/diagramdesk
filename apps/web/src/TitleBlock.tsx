import type { Problem } from "@diagramdesk/puml";
import type { LinkStatus } from "./shared-sheet.ts";

interface Link {
  status: LinkStatus;
  people: number;
  viewOnly: boolean;
  isPrivate: boolean;
  note?: string;
  onSignIn?(): void;
  onHistory?(): void;
}
interface Props {
  name: string;
  type: string;
  scale: number;
  problem: Problem | null;
  /** How the shared copy is doing, when there is one. */
  link?: Link;
  /** Offered while the sheet is only in this browser. */
  onSave?(): void;
  onRename?(name: string): void;
  onGoToProblem(line: number): void;
  onZoom(factor: number): void;
  onFit(): void;
}

function describe({ status, viewOnly, isPrivate, note }: Link): string {
  const watching = note ?? "View only, updates live";
  switch (status.kind) {
    case "refused":
    case "ended":
      return status.message;
    case "offline":
      return viewOnly ? "Offline, trying again" : "Offline. Changes are kept here and saved later";
    case "clash":
      return "Waiting for your choice";
    case "saving":
      return viewOnly ? watching : "Saving";
    case "saved":
      return viewOnly ? watching : isPrivate ? "Saved to your account" : "Saved for everyone it is shared with";
  }
}

/** The information panel in the corner of a technical drawing. */
export function TitleBlock({ name, type, scale, problem, link, onSave, onRename, onGoToProblem, onZoom, onFit }: Props) {
  return (
    <section className="title-block" aria-label="Title block">
      {link && (
        <div className="cell cell-link" role="status" data-problem={["refused", "ended"].includes(link.status.kind) || undefined}>
          <span className="cell-label">Saved</span>
          {link.onSignIn ? (
            <button type="button" className="cell-action" onClick={link.onSignIn}>
              {describe(link)}
            </button>
          ) : (
            <span className="cell-value">{describe(link)}</span>
          )}
          {link.onHistory && (
            <button type="button" className="cell-action cell-history" aria-haspopup="dialog" onClick={link.onHistory}>
              History
            </button>
          )}
          {link.people > 1 && link.status.kind !== "ended" && <span className="people">{link.people} here</span>}
        </div>
      )}
      {onSave && (
        <div className="cell cell-link">
          <span className="cell-label">Saved</span>
          <span className="cell-value">
            In this browser only.{" "}
            <button type="button" className="cell-action" onClick={onSave}>
              Save to my account
            </button>
          </span>
        </div>
      )}
      <label className="cell cell-name">
        <span className="cell-label">Drawing</span>
        <input
          value={name}
          maxLength={80}
          placeholder="Untitled"
          spellCheck={false}
          readOnly={!onRename}
          onChange={(event) => onRename?.(event.target.value)}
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
