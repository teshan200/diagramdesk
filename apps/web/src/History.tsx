import { detectType, diffLines, typeNames, type Change } from "@diagramdesk/puml";
import { useEffect, useMemo, useRef, useState } from "react";
import { listVersions, readVersion, restoreVersion, type Version } from "./api.ts";
import type { SheetState } from "./shared-sheet.ts";
import { Sheet } from "./Sheet.tsx";
import type { SavedSheet } from "./storage.ts";
import { useDrawing } from "./useDrawing.ts";

interface Props {
  id: string;
  /** The sheet as it is on the desk right now. */
  now: SavedSheet;
  /** Its drawing, when that matches the code. */
  nowSvg: string | null;
  onRestored(sheet: SheetState): void;
  onClose(): void;
}
interface Side extends SavedSheet {
  title: string;
}

const REFRESH_DELAY = 1000;
const ignore = () => {};

const clock = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" });
const date = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });
const dateWithYear = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" });

function when(time: number): string {
  const then = new Date(time);
  const today = new Date();
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  const day =
    then.toDateString() === today.toDateString()
      ? "Today"
      : then.toDateString() === yesterday.toDateString()
        ? "Yesterday"
        : (then.getFullYear() === today.getFullYear() ? date : dateWithYear).format(then);
  return `${day}, ${clock.format(then)}`;
}

function who({ by, app }: Version): string {
  const person = by === "you" ? "You" : by === "owner" ? "The owner" : by === "editor" ? "Someone with the edit link" : "Not recorded";
  if (!app) return person;
  return by === "you" ? `${app}, for you` : by === null ? app : `${app}, for ${person.toLowerCase()}`;
}

/** Lines that differ, as 0-based numbers in the old and in the new text. */
function differing(changes: Change[]) {
  const before: number[] = [];
  const after: number[] = [];
  let shift = 0;
  for (const { start, end, lines } of changes) {
    for (let line = start; line < end; line++) before.push(line);
    lines.forEach((_, i) => after.push(start + shift + i));
    shift += lines.length - (end - start);
  }
  return { before, after };
}

/** Earlier versions of a saved sheet: look, compare, bring one back. */
export function History({ id, now, nowSvg, onRestored, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [versions, setVersions] = useState<Version[] | null>(null);
  const [picked, setPicked] = useState<number | null>(null);
  const [against, setAgainst] = useState<"now" | "before">("now");
  const [view, setView] = useState<"drawing" | "code">("drawing");
  const [texts, setTexts] = useState<Record<string, SavedSheet>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => dialog.current!.showModal(), []);

  // Others may keep working while this is open, so the list follows the sheet.
  const loaded = versions !== null;
  useEffect(() => {
    let current = true;
    const timer = setTimeout(
      () =>
        listVersions(id).then(
          (list) => {
            if (!current) return;
            setVersions(list);
            setPicked((old) => old ?? (list[1] ?? list[0])?.number ?? null);
          },
          (error: Error) => current && setProblem(error.message),
        ),
      loaded ? REFRESH_DELAY : 0,
    );
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [id, now.name, now.source, loaded]);

  const at = versions?.findIndex((version) => version.number === picked) ?? -1;
  const version = versions?.[at];
  const earlier = versions?.[at + 1];
  // The newest version is what the sheet holds now, so only the one before it says anything.
  const mode = at === 0 && earlier ? "before" : against;

  // The newest version still grows while someone types, so its time is part of its key.
  const keyOf = (one: Version) => `${one.number}@${one.savedAt}`;
  const needed = [version, mode === "before" ? earlier : undefined].filter((one) => one !== undefined);
  const missing = needed.filter((one) => !texts[keyOf(one)]).map(keyOf).join();
  useEffect(() => {
    if (!missing) return;
    let current = true;
    setProblem(null);
    Promise.all(missing.split(",").map(async (key) => [key, await readVersion(id, parseInt(key))] as const)).then(
      (read) => current && setTexts((old) => ({ ...old, ...Object.fromEntries(read) })),
      (error: Error) => current && setProblem(error.message),
    );
    return () => {
      current = false;
    };
  }, [id, missing]);

  const text = version && texts[keyOf(version)];
  const earlierText = earlier && texts[keyOf(earlier)];
  const left: Side | undefined =
    mode === "before"
      ? earlierText && { ...earlierText, title: `Version ${earlier.number}` }
      : text && { ...text, title: `Version ${version.number}` };
  const right: Side | undefined =
    mode === "before" ? text && { ...text, title: `Version ${version.number}` } : { ...now, title: "The sheet now" };
  const isNow = text?.name === now.name && text.source === now.source;

  async function restore() {
    setBusy(true);
    setProblem(null);
    try {
      onRestored(await restoreVersion(id, version!.number));
      dialog.current!.close();
    } catch (error) {
      setProblem((error as Error).message);
      setBusy(false);
    }
  }

  return (
    <dialog ref={dialog} className="history" aria-labelledby="history-title" onClose={onClose}>
      <header>
        <h2 id="history-title">History</h2>
        <button type="button" className="bar-button" onClick={() => dialog.current!.close()}>
          Close
        </button>
      </header>
      <ol className="history-list" aria-label="Versions, newest first" reversed>
        {versions?.map((one, index) => (
          <li key={one.number}>
            <button type="button" aria-current={one.number === picked || undefined} onClick={() => setPicked(one.number)}>
              <span className="history-number">{one.number}</span>
              <span>
                {when(one.savedAt)}
                {index === 0 && ", newest"}
              </span>
              <span className="history-who">
                {who(one)}
                {one.restored !== null && `, brought back version ${one.restored}`}
              </span>
            </button>
          </li>
        ))}
      </ol>
      <section className="history-view" aria-label="Comparison">
        <div className="history-bar">
          <label>
            Compare version {version?.number ?? ""} with{" "}
            <select value={mode} disabled={at <= 0 && versions !== null} onChange={(event) => setAgainst(event.target.value as typeof against)}>
              <option value="now" disabled={at === 0}>the sheet now</option>
              <option value="before" disabled={!earlier}>the version before it</option>
            </select>
          </label>
          <fieldset>
            <legend className="visually-hidden">Show</legend>
            {(["drawing", "code"] as const).map((kind) => (
              <label key={kind}>
                <input type="radio" name="history-view" checked={view === kind} onChange={() => setView(kind)} />
                {kind === "drawing" ? "Drawing" : "Code"}
              </label>
            ))}
          </fieldset>
          <div className="history-restore">
            <span>{isNow ? "This is what the sheet holds now." : text && "The sheet as it is now stays in the history."}</span>
            <button type="button" className="solid" disabled={!text || isNow || busy} onClick={restore}>
              Restore version {version?.number ?? ""}
            </button>
          </div>
        </div>
        {problem && (
          <p className="history-problem" role="alert">
            {problem}
          </p>
        )}
        {left && right ? (
          <Comparison left={left} right={right} view={view} sample={nowSvg === null ? undefined : { source: now.source, svg: nowSvg }} />
        ) : (
          !problem && <p className="history-note">Opening</p>
        )}
      </section>
    </dialog>
  );
}

interface ComparisonProps {
  left: Side;
  right: Side;
  view: "drawing" | "code";
  /** A finished drawing, so that it is not made twice. */
  sample?: { source: string; svg: string };
}

function Comparison({ left, right, view, sample }: ComparisonProps) {
  const changes = useMemo(() => diffLines(left.source, right.source), [left.source, right.source]);
  const lines = useMemo(() => differing(changes), [changes]);
  const count = Math.max(lines.before.length, lines.after.length);
  const marks = [left, right].every(({ source }) => !["activity", "mindmap"].includes(detectType(source)));
  return (
    <>
      <p className="history-note" role="status">
        {count ? `${count} ${count === 1 ? "line differs" : "lines differ"}, in red.` : "The code is the same."}
        {left.name !== right.name && ` Renamed from "${left.name || "Untitled"}" to "${right.name || "Untitled"}".`}
        {count > 0 && view === "drawing" && !marks && " This kind of drawing cannot show them. Switch to the code."}
      </p>
      {view === "drawing" ? (
        <div className="history-pair">
          <Pane side={left} changed={lines.before} sample={sample} />
          <Pane side={right} changed={lines.after} sample={sample} />
        </div>
      ) : (
        <CodeChanges before={left.source.split("\n")} changes={changes} />
      )}
    </>
  );
}

function Pane({ side, changed, sample }: { side: Side; changed: number[]; sample: ComparisonProps["sample"] }) {
  const { svg, problem, upToDate } = useDrawing(side.source, sample);
  const status = problem
    ? `${problem.line ? `Line ${problem.line}: ` : ""}${problem.message}`
    : upToDate
      ? null
      : "Drawing";
  return (
    <figure>
      <figcaption>{side.title}</figcaption>
      <div className="sheet">
        <Sheet
          ref={null}
          // A drawing of another version would be misleading here.
          svg={upToDate ? svg : null}
          label={`${side.title}, ${typeNames[detectType(side.source)].toLowerCase()} diagram`}
          stale={false}
          status={status}
          activeLine={null}
          hoverLine={null}
          changedLines={changed}
          onHoverLine={ignore}
          onPickLine={ignore}
          onZoom={ignore}
        />
      </div>
    </figure>
  );
}

function CodeChanges({ before, changes }: { before: string[]; changes: Change[] }) {
  const rows: { kind: "same" | "removed" | "added"; text: string }[] = [];
  let at = 0;
  const same = (to: number) => before.slice(at, to).forEach((text) => rows.push({ kind: "same", text }));
  for (const { start, end, lines } of changes) {
    same(start);
    before.slice(start, end).forEach((text) => rows.push({ kind: "removed", text }));
    lines.forEach((text) => rows.push({ kind: "added", text }));
    at = end;
  }
  same(before.length);
  return (
    <div className="history-code" tabIndex={0} role="region" aria-label="Code, with changes">
      <pre>
        {rows.map(({ kind, text }, i) => {
          const Line = kind === "removed" ? "del" : kind === "added" ? "ins" : "span";
          return (
            <Line key={i}>
              <b aria-hidden="true">{kind === "removed" ? "−" : kind === "added" ? "+" : " "}</b>
              {text}
              {"\n"}
            </Line>
          );
        })}
      </pre>
    </div>
  );
}
