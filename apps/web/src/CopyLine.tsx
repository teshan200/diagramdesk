import { useCopy } from "./useCopy.tsx";

/** One line of text to copy, with a button that does it. */
export function CopyLine({ label, text }: { label: string; text: string }) {
  const { input, copied, copy, spoken } = useCopy(text);
  return (
    <div className="copy-line">
      <input ref={input} readOnly aria-label={label} value={text} onFocus={(event) => event.target.select()} />
      <button type="button" className="outline" aria-label={`Copy ${label.toLowerCase()}`} onClick={copy}>
        {copied ? "Copied" : "Copy"}
      </button>
      {spoken}
    </div>
  );
}
