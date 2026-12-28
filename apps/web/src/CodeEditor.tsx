import { acceptCompletion, autocompletion } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentWithTab, isolateHistory, redo, undo } from "@codemirror/commands";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { lintGutter, setDiagnostics } from "@codemirror/lint";
import { Compartment, EditorState, StateEffect, StateField, Transaction, type ChangeSpec, type Text } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  drawSelection,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
  type DecorationSet,
} from "@codemirror/view";
import { diffLines, type Problem } from "@diagramdesk/puml";
import { tags } from "@lezer/highlight";
import { useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import { plantuml } from "./plantuml-language.ts";
import { suggestions } from "./suggestions.ts";

/** Line numbers in this interface count from 0. */
export interface CodeEditorHandle {
  /** Adds lines after the given line, as one undo step. */
  insertAfter(line: number, text: string): void;
  /** Replaces everything, as one undo step. */
  replaceAll(text: string): void;
  /** Puts new code in place, touching only the lines that differ, as one undo step. */
  applyEdit(source: string, line: number): void;
  focus(): void;
  /** Takes in other people's changes. Undo leaves these alone. */
  applyRemote(source: string): void;
  text(): string;
  undo(): void;
  redo(): void;
  goToLine(line: number, focus?: boolean): void;
  cursorLine(): number;
}

interface Props {
  ref: Ref<CodeEditorHandle>;
  initialSource: string;
  /** Line the cursor starts on. */
  initialLine?: number;
  problem: Problem | null;
  hoverLine: number | null;
  /** Lines someone else just changed. */
  changedLines?: number[];
  readOnly?: boolean;
  onChange(source: string): void;
  onCursorLine(line: number): void;
}

const setChanged = StateEffect.define<number[]>();
const changedMark = Decoration.line({ class: "cm-changed" });
const changedField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(marks, transaction) {
    let next = marks.map(transaction.changes);
    for (const effect of transaction.effects) {
      if (!effect.is(setChanged)) continue;
      const { doc } = transaction.state;
      next = Decoration.set(
        effect.value.filter((line) => line < doc.lines).map((line) => changedMark.range(doc.line(line + 1).from)),
        true,
      );
    }
    return next;
  },
  provide: (field) => EditorView.decorations.from(field),
});

const setHover = StateEffect.define<number | null>();
const hoverMark = Decoration.line({ class: "cm-linked" });
const hoverField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(marks, transaction) {
    let next = marks.map(transaction.changes);
    for (const effect of transaction.effects) {
      if (!effect.is(setHover)) continue;
      const line = effect.value;
      next =
        line === null || line >= transaction.state.doc.lines
          ? Decoration.none
          : Decoration.set(hoverMark.range(transaction.state.doc.line(line + 1).from));
    }
    return next;
  },
  provide: (field) => EditorView.decorations.from(field),
});

const highlight = HighlightStyle.define([
  { tag: tags.keyword, color: "var(--code-keyword)" },
  { tag: tags.string, color: "var(--code-text)" },
  { tag: tags.operator, color: "var(--code-arrow)" },
  { tag: [tags.comment, tags.meta], color: "var(--code-faint)" },
  { tag: tags.atom, color: "var(--code-text)" },
]);

/** The differing lines between two texts, as the smallest editor changes. */
function changedLines(doc: Text, after: string): ChangeSpec[] {
  return diffLines(doc.toString(), after).map(({ start, end, lines }) => {
    let from: number;
    let to: number;
    let insert = lines.join("\n");
    if (end < doc.lines) {
      from = doc.line(start + 1).from;
      to = doc.line(end + 1).from;
      if (lines.length) insert += "\n";
    } else {
      // The last line has no line break after it, so use the one before.
      from = start ? doc.line(start).to : 0;
      to = doc.length;
      if (start && lines.length) insert = `\n${insert}`;
    }
    // Leaving equal ends alone keeps the cursor where it was in the line.
    const old = doc.sliceString(from, to);
    const room = Math.min(old.length, insert.length);
    let head = 0;
    while (head < room && old[head] === insert[head]) head++;
    let tail = 0;
    while (tail < room - head && old.at(-1 - tail) === insert.at(-1 - tail)) tail++;
    return { from: from + head, to: to - tail, insert: insert.slice(head, insert.length - tail) };
  });
}

const NO_LINES: number[] = [];
const HINT = "code-hint";
const locked = new Compartment();
const lock = (readOnly: boolean) => [EditorState.readOnly.of(readOnly), EditorView.editable.of(!readOnly)];

export function CodeEditor(props: Props) {
  const { ref, initialSource, initialLine = 0, problem, hoverLine, onChange, onCursorLine } = props;
  const { changedLines: remoteLines = NO_LINES, readOnly = false } = props;
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView>(null);
  const start = useRef({ source: initialSource, line: initialLine });
  const handlers = useRef({ onChange, onCursorLine });
  useEffect(() => {
    handlers.current = { onChange, onCursorLine };
  });

  useEffect(() => {
    const editor = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: start.current.source,
        extensions: [
          lineNumbers(),
          highlightActiveLineGutter(),
          highlightActiveLine(),
          lintGutter(),
          history(),
          drawSelection(),
          hoverField,
          changedField,
          locked.of(lock(false)),
          plantuml,
          syntaxHighlighting(highlight),
          autocompletion({ override: [suggestions], icons: false }),
          keymap.of([{ key: "Tab", run: acceptCompletion }, ...defaultKeymap, ...historyKeymap, indentWithTab]),
          EditorView.contentAttributes.of({ "aria-label": "PlantUML code", "aria-describedby": HINT, tabindex: "0" }),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) handlers.current.onChange(update.state.doc.toString());
            if (update.docChanged || update.selectionSet) {
              const { head } = update.state.selection.main;
              handlers.current.onCursorLine(update.state.doc.lineAt(head).number - 1);
            }
          }),
        ],
      }),
    });
    view.current = editor;
    if (start.current.line) {
      editor.dispatch({ selection: { anchor: editor.state.doc.line(start.current.line + 1).to } });
    }
    return () => editor.destroy();
  }, []);

  useEffect(() => {
    view.current?.dispatch({ effects: locked.reconfigure(lock(readOnly)) });
  }, [readOnly]);

  useEffect(() => {
    view.current?.dispatch({ effects: setChanged.of(remoteLines) });
  }, [remoteLines]);

  useEffect(() => {
    view.current?.dispatch({ effects: setHover.of(hoverLine) });
  }, [hoverLine]);

  useEffect(() => {
    const editor = view.current;
    if (!editor) return;
    const { doc } = editor.state;
    const line = problem?.line && problem.line <= doc.lines ? doc.line(problem.line) : null;
    editor.dispatch(
      setDiagnostics(
        editor.state,
        problem && line ? [{ from: line.from, to: line.to, severity: "error", message: problem.message }] : [],
      ),
    );
  }, [problem]);

  useImperativeHandle(
    ref,
    () => ({
      insertAfter(line, text) {
        const editor = view.current!;
        const at = editor.state.doc.line(line + 1).to;
        editor.dispatch({
          changes: { from: at, insert: `\n${text}` },
          selection: { anchor: at + 1 + text.length },
          scrollIntoView: true,
        });
        editor.focus();
      },
      replaceAll(text) {
        const editor = view.current!;
        editor.dispatch({
          changes: { from: 0, to: editor.state.doc.length, insert: text },
          selection: { anchor: 0 },
        });
      },
      focus: () => view.current!.focus(),
      applyEdit(source, line) {
        const editor = view.current!;
        const changes = changedLines(editor.state.doc, source);
        const start = editor.state.changes(changes).apply(editor.state.doc).line(line + 1);
        editor.dispatch({
          changes,
          selection: { anchor: start.to },
          effects: EditorView.scrollIntoView(start.from),
          annotations: isolateHistory.of("full"),
        });
      },
      applyRemote(source) {
        const editor = view.current!;
        editor.dispatch({
          changes: changedLines(editor.state.doc, source),
          annotations: [Transaction.addToHistory.of(false), Transaction.remote.of(true)],
        });
      },
      text: () => view.current!.state.doc.toString(),
      undo: () => void undo(view.current!),
      redo: () => void redo(view.current!),
      goToLine(line, focus = true) {
        const editor = view.current!;
        const target = editor.state.doc.line(Math.min(line + 1, editor.state.doc.lines));
        editor.dispatch({ selection: { anchor: target.to }, effects: EditorView.scrollIntoView(target.from) });
        if (focus) editor.focus();
      },
      cursorLine() {
        const { state } = view.current!;
        return state.doc.lineAt(state.selection.main.head).number - 1;
      },
    }),
    [],
  );

  // Tab indents, so someone who came here with it must learn another way out.
  const [byTab, setByTab] = useState(false);
  const lastWasTab = useRef(false);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => void (lastWasTab.current = event.key === "Tab");
    const onPointer = () => void (lastWasTab.current = false);
    addEventListener("keydown", onKey, true);
    addEventListener("pointerdown", onPointer, true);
    return () => {
      removeEventListener("keydown", onKey, true);
      removeEventListener("pointerdown", onPointer, true);
    };
  }, []);

  return (
    <div className="code">
      <div className="code-host" ref={host} onFocus={() => setByTab(lastWasTab.current)} onBlur={() => setByTab(false)} />
      <p id={HINT} className="code-hint" hidden={!byTab || readOnly}>
        Tab indents here. To move on, press Esc and then Tab.
      </p>
    </div>
  );
}
