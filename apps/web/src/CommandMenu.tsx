import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { findCommands, type Command } from "./commands.ts";

const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
export const SHORTCUT = isMac ? "⌘K" : "Ctrl+K";
/** On a Mac, Ctrl+K already means something in every text field. */
export const isShortcut = (event: globalThis.KeyboardEvent) =>
  event.key.toLowerCase() === "k" && !event.shiftKey && !event.altKey && (isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey);

/** Every action of the editor in one list, found by typing. */
export function CommandMenu({ commands, start = "", onClose }: { commands: Command[]; start?: string; onClose(): void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [typed, setTyped] = useState(start);
  const [at, setAt] = useState(0);
  const id = useId();
  const found = findCommands(commands, typed);
  const picked = Math.min(at, found.length - 1);

  useEffect(() => dialog.current!.showModal(), []);
  useEffect(() => {
    list.current!.children[picked]?.scrollIntoView({ block: "nearest" });
  }, [picked, typed]);

  function run(command: Command | undefined) {
    if (!command) return;
    // Closing first gives the focus back, so that the action may move it.
    dialog.current!.close();
    command.run();
  }
  function onKeyDown(event: KeyboardEvent) {
    // Enter also ends a word in some writing systems, which is not a choice yet.
    if (event.nativeEvent.isComposing) return;
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step && found.length) setAt((picked + step + found.length) % found.length);
    else if (event.key === "Enter") run(found[picked]);
    else return;
    event.preventDefault();
  }

  return (
    <dialog
      ref={dialog}
      className="commands"
      aria-label="Find an action"
      onClose={onClose}
      onClick={(event) => {
        if (event.target === dialog.current) dialog.current.close();
      }}
    >
      <input
        autoFocus
        role="combobox"
        aria-label="Action"
        aria-expanded="true"
        aria-controls={id}
        aria-autocomplete="list"
        aria-activedescendant={found.length ? `${id}-${picked}` : undefined}
        autoComplete="off"
        spellCheck={false}
        placeholder="Type what you want to do"
        value={typed}
        onChange={(event) => {
          setTyped(event.target.value);
          setAt(0);
        }}
        onKeyDown={onKeyDown}
      />
      <ul ref={list} id={id} role="listbox" aria-label="Actions" hidden={!found.length}>
        {found.map((command, i) => (
          <li
            key={command.label}
            id={`${id}-${i}`}
            role="option"
            aria-selected={i === picked}
            onPointerMove={() => setAt(i)}
            onClick={() => run(command)}
          >
            <span>{command.label}</span>
            {command.detail && <span className="menu-detail">{command.detail}</span>}
          </li>
        ))}
      </ul>
      <p role="status" className={found.length ? "visually-hidden" : undefined}>
        {found.length ? typed && `${found.length} found` : "No action has that name."}
      </p>
    </dialog>
  );
}
