import { typeNames, type DiagramType } from "@diagramdesk/puml";
import { StrictMode, useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { encode } from "uqr";
import { ApiError, BASE, hasServer, returnTo, send, viewLink } from "./api.ts";

interface Diagram {
  id: string;
  name: string;
  type: DiagramType;
  owner: string | null;
  changedAt: number;
  public: boolean;
  editLink: boolean;
  takenDown: boolean;
  ownerBlocked: boolean;
}
interface Account {
  id: string;
  email: string;
  since: number;
  confirmed: boolean;
  blocked: boolean;
  admin: boolean;
  diagrams: number;
  bytes: number;
}
interface Overview {
  counts: { accounts: number; diagrams: number; shared: number; bytes: number; free: number | null; reported: number };
  /** How many recovery codes this admin has not used yet. */
  recoveryLeft: number;
  reports: { diagram: Diagram; reports: { at: number; message: string; email: string }[] }[];
  notes: { at: number; action: string; about: string; name: string | null; reason: string; by: string | null }[];
}

type Action = "dismiss" | "hide" | "allow" | "delete" | "block" | "unblock" | "remove";
interface Asked {
  action: Action;
  target: string;
  /** What people know it by. */
  name: string;
}

const day = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
const moment = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const number = new Intl.NumberFormat();
const many = (n: number, one: string, more = `${one}s`) => `${number.format(n)} ${n === 1 ? one : more}`;
function size(bytes: number) {
  const megabytes = bytes / 1024 / 1024;
  if (megabytes >= 1024) return `${number.format(Math.round(megabytes / 102.4) / 10)} GB`;
  return megabytes >= 1 ? `${Math.round(megabytes)} MB` : "under 1 MB";
}

const questions: Record<Action, { title: string; button: string; what: string }> = {
  dismiss: { title: "Close the reports", button: "Close reports", what: "The diagram stays as it is. The reports about it are deleted." },
  hide: { title: "Take this diagram down", button: "Take down", what: "Nobody else can open it from now on. Its owner keeps it, but cannot share it again. You can undo this." },
  allow: { title: "Allow sharing again", button: "Allow sharing", what: "Its links stay off until its owner turns them on." },
  delete: { title: "Delete this diagram", button: "Delete for good", what: "It is deleted with its history, also for its owner. This cannot be undone." },
  block: { title: "Block this account", button: "Block", what: "They are signed out and cannot come back, their apps stop, and nobody can open what they shared. You can undo this." },
  unblock: { title: "Unblock this account", button: "Unblock", what: "They can sign in again, and what they shared can be opened again." },
  remove: { title: "Delete this account", button: "Delete for good", what: "The account and all its diagrams are deleted. This cannot be undone." },
};
const done: Record<string, string> = {
  dismiss: "Closed reports",
  hide: "Took down",
  allow: "Allowed again",
  delete: "Deleted diagram",
  block: "Blocked",
  unblock: "Unblocked",
  remove: "Deleted account",
  "reset-code": "Forgot the authenticator app of",
  setup: "Set up an authenticator app:",
  enter: "Opened this page:",
  recovery: "Used a recovery code:",
  find: "Looked up",
  account: "Looked up",
};

function Question({ asked, onDone, onClose }: { asked: Asked; onDone(): void; onClose(): void }) {
  const { action, target, name } = asked;
  const { title, button, what } = questions[action];
  const dialog = useRef<HTMLDialogElement>(null);
  const [reason, setReason] = useState("");
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => dialog.current!.showModal(), []);
  // Deleting an account takes the most with it, so a slip of the mouse is not enough.
  const unsure = action === "remove" && typed.trim().toLowerCase() !== target;

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      await send("POST", "admin/act", { action, target, reason });
      // Closed first, since nothing behind an open question can take the focus.
      dialog.current!.close();
      onDone();
    } catch (error) {
      setProblem((error as Error).message);
      setBusy(false);
    }
  }
  return (
    <dialog ref={dialog} className="link-dialog admin-question" aria-labelledby="question" onClose={onClose}>
      <h2 id="question">{title}</h2>
      <p className="admin-name"><bdi>{name}</bdi></p>
      <p>{what}</p>
      <form onSubmit={submit}>
        {action === "remove" && (
          <label>
            Type the email address to go ahead
            <input value={typed} autoComplete="off" spellCheck={false} onChange={(event) => setTyped(event.target.value)} />
          </label>
        )}
        <label>
          Reason, for the log (optional)
          <input value={reason} maxLength={300} autoComplete="off" onChange={(event) => setReason(event.target.value)} />
        </label>
        <div role="alert">{problem && <p className="link-problem">{problem}</p>}</div>
        <div className="link-actions">
          <button type="submit" className="solid" disabled={busy || unsure}>
            {button}
          </button>
          <button type="button" className="outline" onClick={() => dialog.current!.close()}>
            Cancel
          </button>
        </div>
      </form>
    </dialog>
  );
}

const nameOf = (diagram: Diagram) => diagram.name || "Untitled";

function DiagramFacts({ diagram, ask, children }: { diagram: Diagram; ask(asked: Asked): void; children?: ReactNode }) {
  const name = nameOf(diagram);
  const sharing = diagram.takenDown ? "Taken down" : diagram.ownerBlocked ? "Owner blocked" : diagram.public ? "Anyone with the link" : diagram.editLink ? "Invited people" : "Private";
  const act = (action: Action) => ask({ action, target: diagram.id, name });
  return (
    <li>
      <div className="admin-what">
        {diagram.public && !diagram.ownerBlocked ? (
          <a className="admin-name" href={viewLink(diagram.id)} target="_blank" rel="noreferrer">
            <bdi>{name}</bdi>
          </a>
        ) : (
          <span className="admin-name"><bdi>{name}</bdi></span>
        )}
        <p>
          {typeNames[diagram.type]}, by {diagram.owner ?? "nobody"}, changed {day.format(diagram.changedAt)}.{" "}
          <span data-off={diagram.takenDown || diagram.ownerBlocked || undefined}>{sharing}</span>
        </p>
        {children}
      </div>
      <p className="admin-actions">
        {children && !diagram.takenDown && <button type="button" aria-label={`Nothing wrong with ${name}`} onClick={() => act("dismiss")}>Nothing wrong</button>}
        {diagram.takenDown ? (
          <button type="button" aria-label={`Allow sharing of ${name}`} onClick={() => act("allow")}>Allow sharing</button>
        ) : (
          <button type="button" aria-label={`Take down ${name}`} onClick={() => act("hide")}>Take down</button>
        )}
        <button type="button" aria-label={`Delete ${name}`} onClick={() => act("delete")}>Delete</button>
        {children && diagram.owner && !diagram.ownerBlocked && (
          <button type="button" aria-label={`Block owner of ${name}`} onClick={() => ask({ action: "block", target: diagram.owner!, name: diagram.owner! })}>Block owner</button>
        )}
      </p>
    </li>
  );
}

/** Lists what was found, and searches again after something has changed. */
function Search<T>({ what, label, hint, version, onRefused, empty, row }: {
  what: "diagrams" | "accounts";
  label: string;
  hint: string;
  version: number;
  /** The page has locked itself in the meantime. */
  onRefused(): void;
  empty: string;
  row(item: T): ReactNode;
}) {
  const [text, setText] = useState("");
  const [wanted, setWanted] = useState("");
  const [result, setResult] = useState<{ found: T[]; most: number } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    let old = false;
    send<{ found: T[]; most: number }>("POST", "admin/search", { what, text: wanted }).then(
      (answer) => {
        if (old) return;
        setResult(answer);
        setProblem(null);
      },
      (error: ApiError) => {
        if (old) return;
        setProblem(error.message);
        if (error.code) onRefused();
      },
    );
    return () => {
      old = true;
    };
  }, [what, wanted, version, onRefused]);
  return (
    <>
      <form
        role="search"
        className="copy-line"
        onSubmit={(event) => {
          event.preventDefault();
          setWanted(text);
        }}
      >
        <input type="search" aria-label={label} placeholder={hint} value={text} onChange={(event) => setText(event.target.value)} />
        <button type="submit" className="solid">
          Search
        </button>
      </form>
      <div role="alert">{problem && <p className="problem-note">{problem}</p>}</div>
      <p role="status">
        {result && (result.found.length ? (result.found.length === result.most ? `The newest ${result.most}. Search to find others.` : many(result.found.length, "result")) : wanted ? `Nothing found for “${wanted}”.` : empty)}
      </p>
      {Boolean(result?.found.length) && <ul className="admin-list">{result!.found.map(row)}</ul>}
    </>
  );
}

const views = { reports: "Reports", diagrams: "Diagrams", accounts: "Accounts", log: "Log" };
type View = keyof typeof views;
const viewNow = (): View => {
  const name = location.hash.slice(1);
  return name in views ? (name as View) : "reports";
};

function Panel({ overview, version, reload, onRefused }: { overview: Overview; version: number; reload(): void; onRefused(): void }) {
  const [view, setView] = useState(viewNow);
  const [asked, setAsked] = useState<Asked | null>(null);
  const [said, setSaid] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const change = () => {
      setView(viewNow());
      setSaid("");
    };
    addEventListener("hashchange", change);
    return () => removeEventListener("hashchange", change);
  }, []);
  const { counts, reports, notes } = overview;

  return (
    <>
      <p className="admin-counts">
        {many(counts.accounts, "account")} and {many(counts.diagrams, "diagram")}, {number.format(counts.shared)} of them shared. They use {size(counts.bytes)}
        {counts.free !== null && `, and ${size(counts.free)} of the disk is free`}.
      </p>
      {overview.recoveryLeft < 3 && (
        <p>
          You have {many(overview.recoveryLeft, "recovery code")} left. For new ones, run <code>npm run moderate -- reset-code</code> with your
          address on the server, and set up your authenticator app again.
        </p>
      )}
      <nav aria-label="Admin" className="admin-views">
        {(Object.keys(views) as View[]).map((name) => (
          <a key={name} href={`#${name}`} aria-current={view === name ? "page" : undefined}>
            {views[name]}
            {name === "reports" && counts.reported > 0 && ` (${number.format(counts.reported)})`}
          </a>
        ))}
      </nav>
      <h3 ref={heading} tabIndex={-1}>
        {views[view]}
      </h3>
      <p role="status" className="admin-said">
        {said}
      </p>
      {view === "reports" && counts.reported > reports.length && <p>These {reports.length} have waited longest. The others follow as you handle them.</p>}
      {view === "reports" &&
        (reports.length ? (
          <ul className="admin-list">
            {reports.map(({ diagram, reports: all }) => (
              <DiagramFacts key={diagram.id} diagram={diagram} ask={setAsked}>
                {all.map((report, i) => (
                  <blockquote key={i}>
                    <p>{report.message}</p>
                    <footer>
                      {moment.format(report.at)}
                      {report.email && (
                        <>
                          , from <a href={`mailto:${encodeURIComponent(report.email)}`}>{report.email}</a>
                        </>
                      )}
                    </footer>
                  </blockquote>
                ))}
              </DiagramFacts>
            ))}
          </ul>
        ) : (
          <p>No reports are waiting.</p>
        ))}
      {view === "diagrams" && (
        <Search<Diagram>
          key="diagrams"
          what="diagrams"
          label="Name, link or owner of a diagram"
          hint="Name, link or owner"
          version={version}
          onRefused={onRefused}
          empty="Nobody has shared a diagram yet."
          row={(diagram) => <DiagramFacts key={diagram.id} diagram={diagram} ask={setAsked} />}
        />
      )}
      {view === "accounts" && (
        <Search<Account>
          key="accounts"
          what="accounts"
          label="Email address of an account"
          hint="Email address"
          version={version}
          onRefused={onRefused}
          empty="There are no accounts yet."
          row={(account) => {
            const ask = (action: Action) => setAsked({ action, target: account.email, name: account.email });
            return (
              <li key={account.id}>
                <div className="admin-what">
                  <span className="admin-name">{account.email}</span>
                  <p>
                    Since {day.format(account.since)}, {many(account.diagrams, "diagram")}, {size(account.bytes)}.{" "}
                    {account.admin && "Admin. "}
                    {!account.confirmed && "Address not confirmed. "}
                    {account.blocked && <span data-off>Blocked</span>}
                  </p>
                </div>
                {!account.admin && (
                  <p className="admin-actions">
                    <button type="button" aria-label={`${account.blocked ? "Unblock" : "Block"} ${account.email}`} onClick={() => ask(account.blocked ? "unblock" : "block")}>
                      {account.blocked ? "Unblock" : "Block"}
                    </button>
                    <button type="button" aria-label={`Delete ${account.email}`} onClick={() => ask("remove")}>
                      Delete
                    </button>
                  </p>
                )}
              </li>
            );
          }}
        />
      )}
      {view === "log" &&
        (notes.length ? (
          <ul className="admin-list admin-log">
            {notes.map((note, i) => (
              <li key={i}>
                <div className="admin-what">
                  <p>
                    <strong>{done[note.action] ?? note.action}</strong> {note.name === null ? note.about : `${note.name || "Untitled"} (${note.about})`}
                    {note.reason && <>: {note.reason}</>}
                  </p>
                  <small>
                    {moment.format(note.at)}, by {note.by ?? "a command on the server"}
                  </small>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p>Nothing has been done yet. What you do here is noted, and kept for a year.</p>
        ))}
      {asked && (
        <Question
          asked={asked}
          onClose={() => setAsked(null)}
          onDone={() => {
            setSaid(`${done[asked.action]}: ${asked.name}.`);
            setAsked(null);
            reload();
            // The button that was pressed may be gone.
            heading.current!.focus();
          }}
        />
      )}
    </>
  );
}

/** The address an authenticator app reads, as a picture. */
function QrCode({ text }: { text: string }) {
  const { data, size: side } = encode(text, { border: 3 });
  const dark = data.flatMap((row, y) => row.flatMap((on, x) => (on ? [`M${x} ${y}h1v1h-1z`] : []))).join("");
  return (
    <svg className="qr" role="img" aria-label="QR code for your authenticator app" viewBox={`0 0 ${side} ${side}`} shapeRendering="crispEdges">
      <path fill="#fff" d={`M0 0h${side}v${side}H0z`} />
      <path fill="#000" d={dark} />
    </svg>
  );
}

/** Asks for the code that opens the page, and sets up the app the first time. */
function Gate({ first, onOpen, onRefused }: { first: boolean; onOpen(): void; onRefused(error: ApiError): void }) {
  const [setup, setSetup] = useState<{ key: string; address: string } | null>(null);
  const [recovery, setRecovery] = useState<string[] | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (setup || recovery) heading.current!.focus();
  }, [setup, recovery]);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setProblem(null);
    try {
      await work();
    } catch (error) {
      if ((error as ApiError).code) onRefused(error as ApiError);
      else setProblem((error as Error).message);
    }
    setBusy(false);
  };
  const begin = () => run(async () => setSetup(await send("POST", "admin/setup", {})));
  const enter = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      const answer = await send<{ recovery: string[] | null }>("POST", "admin/enter", { code });
      if (answer.recovery) setRecovery(answer.recovery);
      else onOpen();
    });
  };

  if (recovery) {
    return (
      <section className="gate">
        <h3 ref={heading} tabIndex={-1}>Save your recovery codes</h3>
        <p>If you lose your phone, each of these opens this page once. They are not shown again. Keep them somewhere other than your phone.</p>
        <ul className="recovery">
          {recovery.map((each) => (
            <li key={each}>{each}</li>
          ))}
        </ul>
        <p>
          <button type="button" className="outline" onClick={() => void navigator.clipboard.writeText(recovery.join("\n")).then(() => setProblem("Copied."), () => setProblem("Copying did not work. Select the codes instead."))}>
            Copy
          </button>{" "}
          <button type="button" className="solid" onClick={onOpen}>
            I saved them
          </button>
        </p>
        <p role="status">{problem}</p>
      </section>
    );
  }
  if (first && !setup) {
    return (
      <section className="gate">
        <h3>Protect this page first</h3>
        <p>
          A password alone does not open this page. You also need a code from an authenticator app on your phone, such as Google
          Authenticator, Microsoft Authenticator or Aegis.
        </p>
        <button type="button" className="solid" disabled={busy} onClick={begin}>
          Set up an app
        </button>
        <div role="alert">{problem && <p className="problem-note">{problem}</p>}</div>
      </section>
    );
  }
  return (
    <section className="gate">
      <h3 ref={heading} tabIndex={-1}>{setup ? "Scan this with your authenticator app" : "Enter your code"}</h3>
      {setup && (
        <>
          <QrCode text={setup.address} />
          <p>
            Or type this key into the app: <code className="setup-key">{setup.key.match(/.{4}/g)!.join(" ")}</code>
          </p>
        </>
      )}
      <form onSubmit={enter}>
        <label>
          {setup ? "The 6 digits the app shows now" : "The 6 digits from your authenticator app, or a recovery code"}
          <input value={code} required autoComplete="one-time-code" inputMode={setup ? "numeric" : "text"} maxLength={30} spellCheck={false} onChange={(event) => setCode(event.target.value)} />
        </label>
        <button type="submit" className="solid" disabled={busy}>
          {setup ? "Finish" : "Open"}
        </button>
      </form>
      <div role="alert">{problem && <p className="problem-note">{problem}</p>}</div>
    </section>
  );
}

function AdminPage() {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [version, setVersion] = useState(0);
  const [refusal, setRefusal] = useState<ApiError | null>(null);
  const load = useCallback(() => {
    send<Overview>("GET", "admin").then(
      (answer) => {
        setOverview(answer);
        setRefusal(null);
      },
      (error: ApiError) => setRefusal(error),
    );
  }, []);
  useEffect(() => {
    if (hasServer) load();
  }, [load]);

  async function signIn() {
    if (refusal!.code === "SIGN_IN_AGAIN") await send("POST", "auth/sign-out", {}).catch(() => {});
    returnTo(location.pathname);
    location.assign(`${BASE}account/`);
  }
  async function lock() {
    await send("POST", "admin/leave", {}).catch(() => {});
    setOverview(null);
    load();
  }
  const gated = refusal?.code === "SET_UP" || refusal?.code === "ENTER_CODE";
  const canSignIn = refusal?.status === 401 || refusal?.code === "SIGN_IN_AGAIN";
  return (
    <>
      <header className="bar">
        <h1>
          <a href={BASE}>Diagram Desk</a>
        </h1>
        <a className="bar-button bar-end" href={`${BASE}account/`}>
          My diagrams
        </a>
      </header>
      <main className="account admin">
        {!hasServer || refusal?.status === 404 ? (
          <>
            <h2>There is nothing here</h2>
            <p>
              <a href={BASE}>Go to the start</a>
            </p>
          </>
        ) : (
          <>
            <div className="account-head">
              <h2>Admin</h2>
              {overview && !refusal && (
                <button type="button" className="outline" onClick={() => void lock()}>
                  Lock this page
                </button>
              )}
            </div>
            {gated && <Gate key={refusal.code} first={refusal.code === "SET_UP"} onOpen={load} onRefused={setRefusal} />}
            {refusal && !gated && (
              <>
                <p role="alert">{refusal.message}</p>
                {canSignIn && (
                  <button type="button" className="solid" onClick={signIn}>
                    Sign in
                  </button>
                )}
              </>
            )}
            {overview && !refusal && (
              <Panel
                onRefused={load}
                overview={overview}
                version={version}
                reload={() => {
                  setVersion((now) => now + 1);
                  load();
                }}
              />
            )}
          </>
        )}
      </main>
    </>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AdminPage />
  </StrictMode>,
);
