import { typeNames } from "@diagramdesk/puml";
import { useEffect, useRef, useState } from "react";
import {
  ApiError, BASE, listApps, listSheets, send, siteOf, viewLink,
  type Account, type ConnectedApp, type Listed, type ListedSheet,
} from "./api.ts";

const day = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

const megabytes = (bytes: number) => Math.round(bytes / 1024 / 1024);

function whoCanOpen(sheet: ListedSheet): string {
  if (sheet.role === "editor") return "Shared with you";
  if (sheet.public && sheet.hasEditLink) return "View and edit links";
  if (sheet.public) return "View link";
  return sheet.hasEditLink ? "Edit link" : "Only you";
}

export function Diagrams({ account }: { account: Account }) {
  // Rows disappear together with their button. The heading then takes the focus.
  const heading = useRef<HTMLHeadingElement>(null);
  const [listed, setListed] = useState<Listed | null>(null);
  const sheets = listed?.sheets;
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    listSheets().then(setListed, (error: Error) => setProblem(error.message));
  }, []);

  async function remove(sheet: ListedSheet) {
    const mine = sheet.role === "owner";
    const name = sheet.name || "Untitled";
    const question = mine
      ? `Delete "${name}"? It disappears for everyone it is shared with, and this cannot be undone.`
      : `Remove "${name}" from your list? You will need the edit link to edit it again.`;
    if (!confirm(question)) return;
    try {
      await send(mine ? "DELETE" : "POST", mine ? `sheets/${sheet.id}` : `sheets/${sheet.id}/leave`);
      setListed((old) => ({ ...old!, sheets: old!.sheets.filter((other) => other.id !== sheet.id) }));
      heading.current!.focus();
      setProblem(null);
      setListed(await listSheets());
    } catch (error) {
      setProblem((error as Error).message);
    }
  }

  return (
    <>
      <div className="account-head">
        <h2 ref={heading} tabIndex={-1}>
          My diagrams
        </h2>
        <span className="head-links">
          {listed?.admin && <a href={`${BASE}admin/`}>Admin</a>}
          <a className="solid" href={`${BASE}edit/`}>
            Open the editor
          </a>
        </span>
      </div>
      {problem && (
        <p className="problem-note" role="alert">
          {problem}
        </p>
      )}
      {listed && listed.storage.used > listed.storage.limit * 0.8 && (
        <p>
          Your diagrams and their history use {megabytes(listed.storage.used)} of {megabytes(listed.storage.limit)} MB. In a full
          account, changes cannot be saved.
        </p>
      )}
      {sheets?.length === 0 && <p>Nothing saved yet. Draw something in the editor, then choose “Save to my account”.</p>}
      {Boolean(sheets?.length) && (
        <table className="diagrams">
          <thead>
            <tr>
              <th scope="col">Drawing</th>
              <th scope="col">Type</th>
              <th scope="col">Changed</th>
              <th scope="col">Who can open it</th>
              <th scope="col">
                <span className="visually-hidden">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {sheets!.map((sheet) => (
              <tr key={sheet.id}>
                <td>
                  <a href={viewLink(sheet.id)}>{sheet.name || "Untitled"}</a>
                </td>
                <td>{typeNames[sheet.type]}</td>
                <td>{day.format(sheet.changedAt)}</td>
                <td>{whoCanOpen(sheet)}</td>
                <td>
                  <button type="button" aria-label={`${sheet.role === "owner" ? "Delete" : "Remove"} ${sheet.name || "Untitled"}`} onClick={() => remove(sheet)}>
                    {sheet.role === "owner" ? "Delete" : "Remove"}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <Apps />
      <Settings account={account} />
    </>
  );
}

function Apps() {
  const heading = useRef<HTMLHeadingElement>(null);
  const [apps, setApps] = useState<ConnectedApp[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    listApps().then(setApps, (error: Error) => setProblem(error.message));
  }, []);

  async function disconnect(app: ConnectedApp) {
    try {
      await send("POST", "apps/disconnect", { id: app.id });
      setApps((old) => old!.filter((other) => other.id !== app.id));
      heading.current!.focus();
      setProblem(null);
    } catch (error) {
      setProblem((error as Error).message);
    }
  }

  return (
    <section className="settings" aria-labelledby="apps-title">
      <h3 id="apps-title" ref={heading} tabIndex={-1}>Connected apps</h3>
      {apps?.length ? (
        <ul className="apps">
          {apps.map((app) => (
            <li key={app.id}>
              <span>
                <strong>{app.name}</strong> from {siteOf(app.id)}, since {day.format(app.since)}
              </span>
              <button type="button" aria-label={`Disconnect ${app.name}`} onClick={() => disconnect(app)}>
                Disconnect
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p>
          Claude and ChatGPT can draw and edit your diagrams. <a href={`${BASE}connect/`}>How to connect them</a>
        </p>
      )}
      {problem && (
        <p className="problem-note" role="alert">
          {problem}
        </p>
      )}
    </section>
  );
}

function Settings({ account }: { account: Account }) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [deleting, setDeleting] = useState(false);
  const [password, setPassword] = useState("");
  const [problem, setProblem] = useState<string | null>(null);

  async function signOut() {
    try {
      await send("POST", "auth/sign-out", {});
      location.reload();
    } catch (error) {
      setProblem((error as Error).message);
    }
  }

  async function deleteAccount() {
    try {
      await send("POST", "auth/delete-user", password ? { password } : {});
      location.reload();
    } catch (error) {
      const { code, message } = error as ApiError;
      if (code === "INVALID_PASSWORD") setProblem("That is not your password.");
      else if (code === "SESSION_EXPIRED" || code === "SESSION_NOT_FRESH") {
        setProblem("Sign out and in again first, so we know it is you.");
      } else setProblem(message);
    }
  }

  return (
    <section className="settings" aria-labelledby="account-title">
      <h3 id="account-title" ref={heading} tabIndex={-1}>Account</h3>
      <p>
        Signed in as <strong>{account.email}</strong>. <a href={`${BASE}privacy/`}>What is kept about you</a>
      </p>
      {deleting ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void deleteAccount();
          }}
        >
          <p>This deletes your account and every diagram you own, for everyone. It cannot be undone.</p>
          <label>
            Password
            <input
              type="password"
              autoComplete="current-password"
              autoFocus
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
            <small>Leave this empty if you only sign in with GitHub.</small>
          </label>
          <button type="submit" className="solid">
            Delete my account
          </button>{" "}
          <button type="button" className="outline" onClick={() => {
              setDeleting(false);
              heading.current!.focus();
            }}>
            Cancel
          </button>
        </form>
      ) : (
        <p className="switch">
          <button type="button" onClick={signOut}>
            Sign out
          </button>
          <button type="button" onClick={() => setDeleting(true)}>
            Delete account
          </button>
        </p>
      )}
      {problem && (
        <p className="problem-note" role="alert">
          {problem}
        </p>
      )}
    </section>
  );
}
