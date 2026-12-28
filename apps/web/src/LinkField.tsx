import { useId } from "react";
import { useCopy } from "./useCopy.tsx";

/** A link to copy, with a button that does it. */
export function LinkField({ label, hint, url }: { label: string; hint: string; url: string }) {
  const { input, copied, copy, spoken } = useCopy(url);
  const id = useId();
  return (
    <div className="link-field">
      <label htmlFor={id}>{label}</label>
      <span>{hint}</span>
      <input ref={input} id={id} readOnly value={url} onFocus={(event) => event.target.select()} />
      <button type="button" className="outline" aria-label={`Copy ${label.toLowerCase()}`} onClick={copy}>
        {copied ? "Copied" : "Copy"}
      </button>
      {spoken}
    </div>
  );
}
