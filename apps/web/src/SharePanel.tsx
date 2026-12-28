import { useCallback, useEffect, useId, useRef, useState } from "react";
import { editLink, replaceEditLink, shareSheet, stopSharing, viewLink, type OpenedSheet } from "./api.ts";
import type { SavedSheet } from "./storage.ts";
import { useDismiss } from "./useDismiss.ts";

interface Props {
  shared: OpenedSheet | null;
  read(): SavedSheet;
  onShare(opened: OpenedSheet): void;
  onReplaceKey(key: string): void;
}

export function SharePanel({ shared, read, onShare, onReplaceKey }: Props) {
  const [open, setOpen] = useState(false);
  const [asking, setAsking] = useState<"replace" | "stop" | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();
  const close = useCallback(() => {
    setOpen(false);
    setAsking(null);
    setProblem(null);
  }, []);
  useDismiss(root, open, close);

  // The button that was just pressed may be gone. Keep the keyboard in the panel.
  useEffect(() => {
    if (open && !busy && document.activeElement === document.body) panel.current!.focus();
  }, [open, busy, asking, shared]);

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setProblem(null);
    try {
      await action();
      setAsking(null);
    } catch (error) {
      setProblem((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const share = () =>
    run(async () => {
      const made = await shareSheet(read());
      onShare({ ...made, keyRefused: false });
    });
  const replace = (sheet: OpenedSheet["sheet"], key: string) =>
    run(async () => onReplaceKey(await replaceEditLink(sheet.id, key)));

  return (
    <div
      className="menu"
      ref={root}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !open) return;
        close();
        button.current!.focus();
      }}
    >
      <button
        ref={button}
        type="button"
        className="bar-button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => (open ? close() : setOpen(true))}
      >
        Share
      </button>
      {open && (
        <div ref={panel} tabIndex={-1} className="share-panel" role="dialog" aria-label="Share" id={id}>
          {!shared ? (
            <>
              <p>
                This puts a copy of the sheet on this site's server and gives you two links: one to view it, one to edit it
                together. Until then it stays in this browser.
              </p>
              <button type="button" className="solid" autoFocus disabled={busy} onClick={share}>
                {busy ? "Making the links" : "Make the links"}
              </button>
              <p className="fine">A shared sheet is deleted when nobody has opened it for 12 months.</p>
            </>
          ) : (
            <>
              <LinkField label="View link" hint="Can look, export and copy" url={viewLink(shared.sheet.id)} />
              {shared.key && (
                <>
                  <LinkField
                    label="Edit link"
                    hint="Can change or delete the sheet"
                    url={editLink(shared.sheet.id, shared.key)}
                  />
                  <p className="fine">Keep the edit link safe. Without it, nobody can change this sheet.</p>
                  {asking ? (
                    <div className="share-ask">
                      <p>
                        {asking === "stop"
                          ? "Delete the shared sheet? Both links stop working for everyone, and this cannot be undone. What is on your screen stays."
                          : "Make a new edit link? The old one stops working, also for anyone editing right now."}
                      </p>
                      <button
                        type="button"
                        className="solid"
                        autoFocus
                        disabled={busy}
                        onClick={() =>
                          asking === "stop"
                            ? run(() => stopSharing(shared.sheet.id, shared.key!))
                            : replace(shared.sheet, shared.key!)
                        }
                      >
                        {asking === "stop" ? "Delete it" : "Make a new link"}
                      </button>
                      <button type="button" className="outline" onClick={() => setAsking(null)}>
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <div className="share-more">
                      <button type="button" onClick={() => setAsking("replace")}>
                        Replace edit link
                      </button>
                      <button type="button" onClick={() => setAsking("stop")}>
                        Stop sharing
                      </button>
                    </div>
                  )}
                </>
              )}
            </>
          )}
          {problem && (
            <p className="share-problem" role="alert">
              {problem}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function LinkField({ label, hint, url }: { label: string; hint: string; url: string }) {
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
