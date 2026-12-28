import type { Clash } from "@diagramdesk/puml";
import { useEffect, useRef, useState } from "react";

type Choice = "mine" | "theirs";

/** Shows lines that two people changed at once, and asks which to keep. */
export function ClashDialog({ clashes, onSettle }: { clashes: Clash[]; onSettle(choices: Choice[]): void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [choices, setChoices] = useState<(Choice | null)[]>(() => clashes.map(() => null));
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    dialog.current!.showModal();
    return () => before?.focus();
  }, []);
  const done = choices.every(Boolean);
  return (
    <dialog
      ref={dialog}
      className="clash"
      aria-labelledby="clash-title"
      onCancel={(event) => event.preventDefault()}
      // Browsers let a second Escape through, but the question still needs an answer.
      onClose={() => dialog.current!.showModal()}
    >
      <h2 id="clash-title">Someone changed the same {clashes.length === 1 ? "place" : "places"} as you</h2>
      <p>Everything else is already combined. Pick what to keep.</p>
      {clashes.map((clash, i) => (
        <fieldset key={i}>
          <legend className="visually-hidden">Change {i + 1}</legend>
          {(["mine", "theirs"] as const).map((side) => (
            <label key={side}>
              <span>
                <input
                  type="radio"
                  name={`clash-${i}`}
                  checked={choices[i] === side}
                  onChange={() => setChoices(choices.map((choice, at) => (at === i ? side : choice)))}
                />
                {side === "mine" ? "Yours" : "Theirs"}
              </span>
              <pre>{clash[side].join("\n") || "(deleted)"}</pre>
            </label>
          ))}
        </fieldset>
      ))}
      <button type="button" className="solid" disabled={!done} onClick={() => onSettle(choices as Choice[])}>
        Keep these
      </button>
    </dialog>
  );
}
