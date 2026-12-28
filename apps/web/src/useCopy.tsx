import { useRef, useState } from "react";

/** Copies the text of a field and says so, on screen and to screen readers. */
export function useCopy(text: string) {
  const [copied, setCopied] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Without clipboard access, the selected text can still be copied by hand.
      input.current!.select();
    }
  }
  const spoken = (
    <span className="visually-hidden" role="status">
      {copied && "Copied"}
    </span>
  );
  return { input, copied, copy, spoken };
}
