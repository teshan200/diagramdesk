import { typeNames } from "@diagramdesk/puml";
import { useEffect, useRef, useState } from "react";
import {
  BASE, listApps, listSheets, openSheet, saveToAccount, send, siteOf, viewLink,
  type Account, type ConnectedApp, type Listed, type ListedSheet,
} from "./api.ts";
import { copyName, findSheets, orders, type Order } from "./diagram-list.ts";
import { Settings } from "./Settings.tsx";

const day = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

const megabytes = (bytes: number) => Math.round(bytes / 1024 / 1024);
const counted = (count: number) => (count === 1 ? "1 diagram" : `${count} diagrams`);

function whoCanOpen(sheet: ListedSheet): string {
  if (sheet.role === "editor") return "Shared with you";
  if (sheet.public && sheet.hasEditLink) return "View and edit links";
  if (sheet.public) return "View link";
  return sheet.hasEditLink ? "Edit link" : "Only you";
}

/** Why a link in a mail did not work, for someone who is signed in. */
function explain(code: string): string | null {
  switch (code.toLowerCase()) {
    case "change_elsewhere":
      return "That link gives another account a new address. Sign in to that account first, then open the link again. If you did not ask for it, ignore the message.";
    case "address_taken":
      return "That address has an account of its own by now, so yours keeps the old one.";
    case "other_browser":
      return "That link finishes an account that was started in another browser. If it is yours, sign out here, then sign in with that address and the password you chose.";
    case "token_expired":
    case "invalid_token":
      return "This link has expired or was already used.";
    default:
      return null;
  }
}

interface Props {
  account: Account;
  /** What went wrong with the link that led here. */
  error: string | null;
  /** They come from the link that changed their address. */
  moved: boolean;
}

export function Diagrams({ account, error, moved }: Props) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [listed, setListed] = useState<Listed | null>(null);
  const sheets = listed?.sheets;
  const [typed, setTyped] = useState("");
  const [order, setOrder] = useState<Order>("changed");
  const [said, setSaid] = useState<string | null>(null);
  const [problem, setProblem] = useState(error && explain(error));
  const copying = useRef(false);
  const found = findSheets(sheets ?? [], typed, order);

  useEffect(() => {
    listSheets().then(setListed, (error: Error) => setProblem(error.message));
  }, []);

  async function copy(sheet: ListedSheet) {
    if (copying.current) return;
    copying.current = true;
    try {
      const { sheet: original, access } = await openSheet(sheet.id, null);
      if (access.takenDown) throw new Error("This diagram was taken down, so it cannot be copied.");
      const name = copyName(original.name, sheets!.map((other) => other.name));
      await saveToAccount({ name, source: original.source });
      setListed(await listSheets());
      setSaid(`Copied as “${name}”`);
      setProblem(null);
    } catch (error) {
      setProblem((error as Error).message);
    } finally {
      copying.current = false;
    }
  }

  async function remove(sheet: ListedSheet, button: HTMLElement) {
    const mine = sheet.role === "owner";
    const name = sheet.name || "Untitled";
    const question = mine
      ? `Delete "${name}"? It disappears for everyone it is shared with, and this cannot be undone.`
      : `Remove "${name}" from your list? You will need the edit link to edit it again.`;
    if (!confirm(question)) return;
    try {
      await send(mine ? "DELETE" : "POST", mine ? `sheets/${sheet.id}` : `sheets/${sheet.id}/leave`);
      // The row disappears together with its button. The one beside it takes the focus.
      const row = button.closest("tr")!;
      const next = (row.nextElementSibling ?? row.previousElementSibling)?.querySelector("a");
      (next ?? heading.current!).focus();
      setListed((old) => ({ ...old!, sheets: old!.sheets.filter((other) => other.id !== sheet.id) }));
      setSaid(`${mine ? "Deleted" : "Removed"} “${name}”`);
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
      {moved && <p className="sent-note">Your email address is now {account.email}.</p>}
      {listed && listed.storage.used > listed.storage.limit * 0.8 && (
        <p>
          Your diagrams and their history use {megabytes(listed.storage.used)} of {megabytes(listed.storage.limit)} MB. In a full
          account, changes cannot be saved.
        </p>
      )}
      <div>
        {/* Stays in sight along the list, because what happened to a diagram far down is said here. */}
        <div className="find-bar">
          {Boolean(sheets?.length) && (
            <div className="find-fields">
              <label>
                Find
                <input
                  type="search"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="Name or type"
                  value={typed}
                  onChange={(event) => {
                    setTyped(event.target.value);
                    setSaid(null);
                  }}
                />
              </label>
              <label>
                Sort by
                <select
                  value={order}
                  onChange={(event) => {
                    setOrder(event.target.value as Order);
                    setSaid(null);
                  }}
                >
                  {Object.entries(orders).map(([value, { label }]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}
          <p role="status">
            {said ?? (sheets?.length ? (typed.trim() ? `${found.length} of ${counted(sheets.length)}` : counted(sheets.length)) : "")}
          </p>
          <div role="alert">{problem && <p className="problem-note">{problem}</p>}</div>
        </div>
        {sheets?.length === 0 && <p>Nothing saved yet. Draw something in the editor, then choose “Save to my account”.</p>}
        {Boolean(sheets?.length) && !found.length && <p>No diagram has “{typed.trim()}” in its name or type.</p>}
        {Boolean(found.length) && (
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
              {found.map((sheet) => {
                const name = sheet.name || "Untitled";
                const remover = sheet.role === "owner" ? "Delete" : "Remove";
                return (
                  <tr key={sheet.id}>
                    <td>
                      <a href={viewLink(sheet.id)}>{name}</a>
                    </td>
                    <td>{typeNames[sheet.type]}</td>
                    <td>{day.format(sheet.changedAt)}</td>
                    <td>{whoCanOpen(sheet)}</td>
                    <td>
                      <button type="button" aria-label={`Copy ${name}`} onClick={() => copy(sheet)}>
                        Copy
                      </button>
                      <button type="button" aria-label={`${remover} ${name}`} onClick={(event) => remove(sheet, event.currentTarget)}>
                        {remover}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
      <Apps />
      <Settings account={account} owned={sheets?.filter(({ role }) => role === "owner").length} />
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
