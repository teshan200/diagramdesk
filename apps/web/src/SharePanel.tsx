import { useCallback, useEffect, useId, useRef, useState } from "react";
import { editLink, setLinks, viewLink, type Access, type OpenedSheet } from "./api.ts";
import { useDismiss } from "./useDismiss.ts";

interface Props {
  shared: OpenedSheet | null;
  signedIn: boolean;
  onSignIn(): void;
  /** Saves the sheet to the account, which sharing needs first. */
  onSave(): Promise<void>;
  onAccess(access: Access): void;
}

export function SharePanel({ shared, signedIn, onSignIn, onSave, onAccess }: Props) {
  const [open, setOpen] = useState(false);
  const [asking, setAsking] = useState<"replace" | "off" | null>(null);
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
    if (open && document.activeElement === document.body) panel.current!.focus();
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
  const change = (links: { public?: boolean; edit?: boolean }) =>
    run(async () => onAccess(await setLinks(shared!.sheet.id, links)));

  function content() {
    if (!shared) {
      return signedIn ? (
        <>
          <p>Sharing saves this sheet to your account first. It stays private until you turn on a link.</p>
          <button type="button" className="solid" autoFocus disabled={busy} onClick={() => run(onSave)}>
            Save and share
          </button>
        </>
      ) : (
        <>
          <p>You need an account to share. The sheet you have open stays in this browser while you sign in.</p>
          <button type="button" className="solid" autoFocus onClick={onSignIn}>
            Sign in
          </button>
        </>
      );
    }
    const { sheet, access } = shared;
    const view = <LinkField label="View link" hint="No account needed" url={viewLink(sheet.id)} />;
    if (access.role !== "owner") {
      return (
        <>
          {access.public ? view : <p>This sheet is shared with invited people only.</p>}
          <p className="fine">Only its owner can change who it is shared with.</p>
        </>
      );
    }
    return (
      <>
        <label className="share-check">
          <input
            type="checkbox"
            checked={access.public}
            disabled={busy}
            onChange={(event) => change({ public: event.target.checked })}
          />
          Anyone with the link can view
        </label>
        {access.public && view}
        <hr />
        {access.editKey ? (
          <>
            <LinkField label="Edit link" hint="They need an account" url={editLink(sheet.id, access.editKey)} />
            {asking ? (
              <div className="share-ask">
                <p>
                  {asking === "replace"
                    ? "Make a new edit link? Everyone who joined with the old one loses access until you send them the new one."
                    : "Turn off the edit link? Everyone who joined with it can no longer edit."}
                </p>
                <button type="button" className="solid" autoFocus disabled={busy} onClick={() => change({ edit: asking === "replace" })}>
                  {asking === "replace" ? "Make a new link" : "Turn it off"}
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
                <button type="button" onClick={() => setAsking("off")}>
                  Turn off
                </button>
              </div>
            )}
          </>
        ) : (
          <>
            <p>To edit together, send people an edit link. They sign in to use it.</p>
            <button type="button" className="outline" disabled={busy} onClick={() => change({ edit: true })}>
              Make an edit link
            </button>
          </>
        )}
      </>
    );
  }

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
          {content()}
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
