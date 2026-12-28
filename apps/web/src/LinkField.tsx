import { useId, useRef, useState } from "react";

/** A link to copy, with a button that does it. */
export function LinkField({ label, hint, url }: { label: string; hint: string; url: string }) {
  const [copied, setCopied] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Without clipboard access, the selected text can still be copied by hand.
      input.current!.select();
    }
  }
  return (
    <div className="link-field">
      <label htmlFor={id}>{label}</label>
      <span>{hint}</span>
      <input ref={input} id={id} readOnly value={url} onFocus={(event) => event.target.select()} />
      <button type="button" className="outline" aria-label={`Copy ${label.toLowerCase()}`} onClick={copy}>
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}
