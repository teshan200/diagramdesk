import { insertCompletionText, pickedCompletion, startCompletion, type CompletionContext, type CompletionResult } from "@codemirror/autocomplete";
import type { EditorView } from "@codemirror/view";
import { includeAfter, suggest, type Suggestion } from "@diagramdesk/puml";

/** Puts a suggestion in the code. Further lines line up with the first. */
function put({ text, insert = text, cursor = insert.length, needs = [] }: Suggestion) {
  return (view: EditorView, completion: { label: string }, from: number, to: number) => {
    const indent = /^\s*/.exec(view.state.doc.lineAt(from).text)![0];
    const lineUp = (part: string) => part.replaceAll("\n", `\n${indent}`);
    // A space that is already there need not come twice.
    const next = view.state.sliceDoc(to, to + 1);
    const code = lineUp(insert).replace(/ $/, next === " " ? "" : " ");
    const { doc } = view.state;
    const top = includeAfter(doc.toString());
    const added = needs.map((line) => (top < 0 ? `${line}\n` : `\n${line}`)).join("");
    const change = insertCompletionText(view.state, code, from, to);
    view.dispatch({
      ...change,
      ...(added && { changes: [{ from: top < 0 ? 0 : doc.line(top + 1).to, insert: added }, { from, to, insert: code }] }),
      selection: { anchor: added.length + from + Math.min(lineUp(insert.slice(0, cursor)).length, code.length) },
      annotations: pickedCompletion.of(completion),
    });
    // An arrow, for one, is always followed by a name.
    if (cursor === insert.length && /[ #]$/.test(insert)) startCompletion(view);
  };
}

export function suggestions(context: CompletionContext): CompletionResult | null {
  const line = context.state.doc.lineAt(context.pos);
  const found = suggest(context.state.doc.toString(), line.number - 1, context.pos - line.from, context.explicit);
  if (!found) return null;
  return {
    from: line.from + found.from,
    options: found.options.map((option) => ({ label: option.text, detail: option.detail, apply: put(option) })),
    // The list is already picked and sorted, also by the text that shapes show.
    filter: false,
  };
}
