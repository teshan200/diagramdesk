import { readPasted } from "@diagramdesk/puml";
import { useId, useRef, useState, type FormEvent } from "react";
import { mayReplaceSaved, saveHandoff } from "./storage.ts";

/** Takes a diagram someone already has from the landing page to the editor. */
export function OwnDiagram() {
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const id = useId();

  async function open(pasted: string, fileName?: string) {
    const result = await readPasted(pasted);
    if ("refused" in result) return setProblem(result.refused);
    const sheet = { name: fileName?.replace(/\.[^.]+$/, "") || result.name, source: result.source };
    if (!mayReplaceSaved(sheet)) return;
    saveHandoff(sheet);
    location.assign("edit/");
  }

  async function openFile(chosen: File | undefined) {
    if (chosen) await open(await chosen.text(), chosen.name);
  }

  return (
    <form
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        void open(text);
      }}
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes("Files")) event.preventDefault();
      }}
      onDrop={(event) => {
        if (!event.dataTransfer.files.length) return;
        event.preventDefault();
        void openFile(event.dataTransfer.files[0]);
      }}
    >
      <label htmlFor={id}>Your code or link</label>
      <textarea
        id={id}
        rows={8}
        spellCheck={false}
        autoComplete="off"
        placeholder="Bob -> Alice : hello"
        value={text}
        aria-invalid={Boolean(problem)}
        aria-describedby={problem ? `${id}-problem` : undefined}
        onChange={(event) => {
          setText(event.target.value);
          setProblem(null);
        }}
      />
      {problem && (
        <p id={`${id}-problem`} className="own-problem" role="alert">
          {problem}
        </p>
      )}
      <div className="own-actions">
        <button type="submit" className="action" disabled={!text.trim()}>
          Open in the editor
        </button>
        <button type="button" className="own-file" onClick={() => file.current!.click()}>
          Choose a .puml file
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
      </div>
    </form>
  );
}
