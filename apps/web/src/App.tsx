import { detectType, diffLines, insertLines, insertsFor, starters, typeNames } from "@diagramdesk/puml";
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { BASE, hasServer, saveToAccount, signInAndReturn, whoAmI, type Account, type OpenedSheet } from "./api.ts";
import { ClashDialog } from "./ClashDialog.tsx";
import { CodeEditor, type CodeEditorHandle } from "./CodeEditor.tsx";
import { savePng, saveSource, saveSvg } from "./export.ts";
import { History } from "./History.tsx";
import { Icon } from "./icons.tsx";
import { ExportLinkDialog, OpenLinkDialog } from "./LinkDialog.tsx";
import { Menu } from "./Menu.tsx";
import { SharePanel } from "./SharePanel.tsx";
import { Sheet, type SheetHandle } from "./Sheet.tsx";
import {
  clearHandoff,
  mayReplaceSaved,
  readHandoff,
  readSheet,
  saveHandoff,
  saveSheet,
} from "./storage.ts";
import { TitleBlock } from "./TitleBlock.tsx";
import { useDrawing } from "./useDrawing.ts";
import { useSharing } from "./useSharing.ts";

const REPOSITORY = "https://github.com/teshan200/diagramdesk";
const NO_LINES: number[] = [];
/** How long other people's changes stay marked. */
const MARK_TIME = 4000;

export function App({ opened }: { opened: OpenedSheet | null }) {
  const [initial] = useState(() => opened?.sheet ?? readHandoff() ?? readSheet() ?? starters[0]!);
  const [name, setName] = useState(initial.name);
  // Always the newest name, also before React has drawn it.
  const currentName = useRef(initial.name);
  const rename = useCallback((next: string) => {
    currentName.current = next;
    setName(next);
  }, []);
  const [source, setSource] = useState(initial.source);
  const { svg, problem, setProblem, stale, upToDate } = useDrawing(source);
  const [activeLine, setActiveLine] = useState<number | null>(null);
  const [hoverLine, setHoverLine] = useState<number | null>(null);
  const [account, setAccount] = useState<Account | null>(null);
  const [scale, setScale] = useState(1);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [linkDialog, setLinkDialog] = useState<"open" | "export" | null>(null);
  const [codeOpen, setCodeOpen] = useState(false);
  const [codeWidth, setCodeWidth] = useState(420);
  const [changedLines, setChangedLines] = useState(NO_LINES);
  const editor = useRef<CodeEditorHandle>(null);
  const sheet = useRef<SheetHandle>(null);
  const file = useRef<HTMLInputElement>(null);

  const sharing = useSharing(
    opened,
    { name, source },
    {
      read: () => ({ name: currentName.current, source: editor.current!.text() }),
      write(next) {
        const changes = diffLines(editor.current!.text(), next.source);
        let moved = 0;
        const lines = changes.flatMap((change) => {
          const first = change.start + moved;
          moved += change.lines.length - (change.end - change.start);
          return change.lines.map((_, i) => first + i);
        });
        rename(next.name);
        editor.current!.applyRemote(next.source);
        setChangedLines(lines);
      },
    },
  );
  const { shared, viewOnly, leave, start } = sharing;

  useEffect(() => void whoAmI().then(setAccount), []);

  /** Puts this sheet in the account. It carries on as the saved one. */
  const save = useCallback(async () => {
    start(await saveToAccount({ name: currentName.current, source: editor.current!.text() }));
  }, [start]);
  /** Keeps the newest text in this browser, then goes to sign in. */
  const signIn = useCallback(() => {
    if (!shared) saveSheet({ name: currentName.current, source: editor.current!.text() });
    signInAndReturn();
  }, [shared]);

  useEffect(() => {
    if (!changedLines.length) return;
    const timer = setTimeout(() => setChangedLines(NO_LINES), MARK_TIME);
    return () => clearTimeout(timer);
  }, [changedLines]);

  useEffect(() => {
    if (!opened) clearHandoff();
  }, [opened]);

  useEffect(() => {
    if (shared) return;
    const timer = setTimeout(() => saveSheet({ name, source }), 300);
    return () => clearTimeout(timer);
  }, [name, source, shared]);

  useEffect(() => {
    document.title = `${name || "Untitled"} - Diagram Desk`;
  }, [name]);

  const replaceSheet = useCallback((nextName: string, nextSource: string) => {
    if (shared) {
      // A shared sheet belongs to everyone who has the link, so start apart from it.
      const next = { name: nextName, source: nextSource };
      if (!mayReplaceSaved(next)) return;
      saveHandoff(next);
      leave();
      location.assign(`${import.meta.env.BASE_URL}edit/`);
      return;
    }
    rename(nextName);
    editor.current!.replaceAll(nextSource);
    sheet.current!.fit();
  }, [shared, leave, rename]);

  async function openFile(chosen: File | undefined) {
    if (chosen) replaceSheet(chosen.name.replace(/\.[^.]+$/, ""), await chosen.text());
  }

  function insert(lines: string[]) {
    const { after, text } = insertLines(source, editor.current!.cursorLine(), lines);
    editor.current!.insertAfter(after, text);
  }

  const type = detectType(source);
  const pickFile = () => file.current!.click();

  return (
    <div
      className="app"
      style={{ "--code-width": `${codeWidth}px` } as React.CSSProperties}
      data-code-open={codeOpen || undefined}
    >
      <header className="bar">
        <h1>
          <a href={import.meta.env.BASE_URL}>Diagram Desk</a>
        </h1>
        {!viewOnly && (
          <Menu
            label="New"
            items={starters.map((starter) => ({
              label: typeNames[starter.type],
              detail: starter.name,
              onSelect: () => replaceSheet(starter.name, starter.source),
            }))}
          />
        )}
        {!viewOnly && (
          <Menu
            label="Open"
            items={[
              { label: "A file", detail: ".puml", onSelect: pickFile },
              { label: "A PlantUML link", detail: "From any site", onSelect: () => setLinkDialog("open") },
              ...(hasServer
                ? [
                    account
                      ? { label: "My diagrams", detail: account.email, onSelect: () => location.assign(`${BASE}account/`) }
                      : { label: "My diagrams", detail: "Sign in", onSelect: signIn },
                  ]
                : []),
            ]}
          />
        )}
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
            { label: "PlantUML link", detail: "Holds the diagram", onSelect: () => setLinkDialog("export") },
            {
              label: "Copy code",
              detail: "To the clipboard",
              onSelect: () =>
                void navigator.clipboard
                  .writeText(source)
                  .catch(() => setProblem({ line: null, message: "The browser blocked copying." })),
            },
          ]}
        />
        {hasServer && sharing.status.kind !== "ended" && (
          <SharePanel
            shared={shared}
            signedIn={Boolean(account)}
            onSignIn={signIn}
            onSave={save}
            onAccess={sharing.setAccess}
          />
        )}
        {shared && !viewOnly && (
          <button type="button" className="bar-button bar-history" aria-haspopup="dialog" onClick={() => setHistoryOpen(true)}>
            History
          </button>
        )}
        {viewOnly && (
          <button type="button" className="bar-button" onClick={() => replaceSheet(name, editor.current!.text())}>
            Make a copy
          </button>
        )}
        {hasServer && (
          <a
            className="bar-button bar-end"
            href={`${BASE}account/`}
            onClick={(event) => {
              if (account) return;
              event.preventDefault();
              signIn();
            }}
          >
            {account ? "My diagrams" : "Sign in"}
          </a>
        )}
        <a className={hasServer ? "bar-button bar-extra" : "bar-button bar-end"} href={REPOSITORY}>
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
            changedLines={changedLines}
            readOnly={viewOnly}
            onChange={setSource}
            onCursorLine={setActiveLine}
          />
        </section>
        <Divider width={codeWidth} onResize={setCodeWidth} />
        <nav className="tools" aria-label="Insert">
          {insertsFor(type).map((item) => (
            <button key={item.label} type="button" disabled={viewOnly} onClick={() => insert(item.lines)}>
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
            changedLines={upToDate ? changedLines : NO_LINES}
            onHoverLine={setHoverLine}
            onPickLine={(line) => {
              if (!stale) editor.current!.goToLine(line, false);
            }}
            editing={viewOnly ? undefined : {
              type,
              source,
              ready: upToDate,
              onEdit: (next, line) => editor.current!.applyEdit(next, line),
              onBusy: sharing.hold,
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
            link={
              shared
                ? {
                    status: sharing.status,
                    people: sharing.people,
                    viewOnly,
                    isPrivate: shared.access.role === "owner" && !shared.access.public && !shared.access.editKey,
                    note: shared.note,
                    onSignIn: shared.canSignIn ? signIn : undefined,
                    onHistory: viewOnly ? undefined : () => setHistoryOpen(true),
                  }
                : undefined
            }
            onSave={
              hasServer && !shared
                ? () =>
                    account
                      ? void save().catch((error: Error) => setProblem({ line: null, message: error.message }))
                      : signIn()
                : undefined
            }
            onRename={viewOnly ? undefined : rename}
            onGoToProblem={(line) => {
              setCodeOpen(true);
              editor.current!.goToLine(line);
            }}
            onZoom={(factor) => sheet.current!.zoomBy(factor)}
            onFit={() => sheet.current!.fit()}
          />
        </div>
      </main>
      {linkDialog === "open" && <OpenLinkDialog onOpen={replaceSheet} onClose={() => setLinkDialog(null)} />}
      {linkDialog === "export" && <ExportLinkDialog source={source} onClose={() => setLinkDialog(null)} />}
      {historyOpen && shared && !viewOnly && (
        <History
          id={shared.sheet.id}
          now={{ name, source }}
          nowSvg={upToDate ? svg : null}
          onRestored={sharing.catchUp}
          onClose={() => setHistoryOpen(false)}
        />
      )}
      {sharing.clashes && <ClashDialog key={sharing.clashes.id} clashes={sharing.clashes.list} onSettle={sharing.settle} />}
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
