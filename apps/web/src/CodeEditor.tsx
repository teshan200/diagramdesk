import { defaultKeymap, history, historyKeymap, indentWithTab, isolateHistory, redo, undo } from "@codemirror/commands";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { lintGutter, setDiagnostics } from "@codemirror/lint";
import { EditorState, StateEffect, StateField } from "@codemirror/state";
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
import type { Problem } from "@diagramdesk/puml";
import { tags } from "@lezer/highlight";
import { useEffect, useImperativeHandle, useRef, type Ref } from "react";
import { plantuml } from "./plantuml-language.ts";

/** Line numbers in this interface count from 0. */
export interface CodeEditorHandle {
  /** Adds lines after the given line, as one undo step. */
  insertAfter(line: number, text: string): void;
  /** Replaces everything, as one undo step. */
  replaceAll(text: string): void;
  /** Puts new code in place, touching only the lines that differ, as one undo step. */
  applyEdit(source: string, line: number): void;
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
  onChange(source: string): void;
  onCursorLine(line: number): void;
}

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

/** The differing lines between two texts, as editor changes. */
function changedLines(before: string, after: string) {
  const old = before.split("\n");
  const now = after.split("\n");
  if (old.length === now.length) {
    let at = 0;
    return old.flatMap((text, i) => {
      const from = at;
      at += text.length + 1;
      return text === now[i] ? [] : [{ from, to: from + text.length, insert: now[i]! }];
    });
  }
  let start = 0;
  while (start < Math.min(before.length, after.length) && before[start] === after[start]) start++;
  let end = 0;
  const room = Math.min(before.length, after.length) - start;
  while (end < room && before.at(-1 - end) === after.at(-1 - end)) end++;
  return [{ from: start, to: before.length - end, insert: after.slice(start, after.length - end) }];
}

export function CodeEditor({ ref, initialSource, initialLine = 0, problem, hoverLine, onChange, onCursorLine }: Props) {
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
          plantuml,
          syntaxHighlighting(highlight),
          keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
          EditorView.contentAttributes.of({ "aria-label": "PlantUML code" }),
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
      applyEdit(source, line) {
        const editor = view.current!;
        const changes = changedLines(editor.state.doc.toString(), source);
        const start = editor.state.changes(changes).apply(editor.state.doc).line(line + 1);
        editor.dispatch({
          changes,
          selection: { anchor: start.to },
          scrollIntoView: true,
          annotations: isolateHistory.of("full"),
        });
      },
      undo: () => void undo(view.current!),
      redo: () => void redo(view.current!),
      goToLine(line, focus = true) {
        const editor = view.current!;
        const target = editor.state.doc.line(Math.min(line + 1, editor.state.doc.lines));
        editor.dispatch({ selection: { anchor: target.to }, scrollIntoView: true });
        if (focus) editor.focus();
      },
      cursorLine() {
        const { state } = view.current!;
        return state.doc.lineAt(state.selection.main.head).number - 1;
      },
    }),
    [],
  );

  return <div className="code" ref={host} />;
}
