import { signOutEverywhere } from "./auth.ts";
import { forgetCodes } from "./codes.ts";
import type { SheetStore } from "./store.ts";

export const HELP = `Commands for whoever runs this copy of Diagram Desk:

  find <link>              who owns a diagram, and how it is shared
  dismiss <link> [reason]  close the reports about a diagram, which stays as it is
  hide <link> [reason]     stop a diagram from being shared. Its owner keeps it
  allow <link> [reason]    let its owner share it again
  delete <link> yes [reason]    delete a diagram for good
  account <email>          an account and the diagrams it shares
  block <email> [reason]   sign an account out and keep it out, with its diagrams
  unblock <email> [reason]    let it back in
  remove <email> yes [reason]    delete an account and its diagrams for good
  reset-code <email>       forget an admin's authenticator app, to set up a new one
  log                      what was done with these commands

Example: npm run moderate -- hide https://example.com/s/abc123 "Shows a home address"
The server can keep running. People who have a diagram open lose it within a second.`;

/** An id can start with a dash, which npm would take for an option. The "s/" keeps it from that. */
export const again = (command: string, id: string, ...rest: string[]) => ["npm run moderate --", command, `s/${id}`, ...rest].join(" ");

const day = (time: number) => new Date(time).toISOString().slice(0, 16).replace("T", " ");
/** Names come from strangers, and could move the cursor or hide text in a terminal. */
const plain = (text: string) => text.replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, " ");

/** Runs one command and returns what to say about it. Throws when nothing was done. `by` is the admin who asked for it. */
export function moderate(store: SheetStore, args: string[], by: string | null = null): string {
  const { db } = store;
  const [command = "", target = "", ...others] = args;
  // A plain word, because PowerShell and npm keep options that start with dashes for themselves.
  const sure = (command === "delete" || command === "remove") && others[0] === "yes";
  const reason = plain(others.slice(sure ? 1 : 0).join(" "));

  const emailOf = (user: string | null) =>
    user === null ? "nobody, it is from before accounts" : plain(String(db.prepare(`SELECT "email" FROM "user" WHERE "id" = ?`).get(user)?.email ?? "a deleted account"));
  const sheet = () => {
    const id = /(?:^|\/)s\/([\w-]+)/.exec(target)?.[1] ?? target;
    const row = db.prepare("SELECT id, owner_id, name, public, edit_key IS NOT NULL AS has_link, changed_at FROM sheets WHERE id = ?").get(id);
    if (!row) throw new Error(target ? `There is no diagram at ${plain(target)}` : "Give the link of a diagram.");
    return { id, name: plain(String(row.name)) || "Untitled", owner: row.owner_id as string | null, public: row.public === 1, hasLink: row.has_link === 1, changedAt: row.changed_at as number };
  };
  const account = () => {
    const row = db.prepare(`SELECT "id", "email", "createdAt", "emailVerified" FROM "user" WHERE "email" = ?`).get(target.toLowerCase());
    if (!row) throw new Error(target ? `There is no account with the address ${plain(target)}` : "Give the email address of an account.");
    return { id: String(row.id), email: plain(String(row.email)), since: Date.parse(String(row.createdAt)), confirmed: Boolean(row.emailVerified) };
  };
  /** The note and the change are stored together, or not at all. */
  const record = (about: string, change: () => void) => {
    db.exec("BEGIN IMMEDIATE");
    try {
      change();
      store.note(command, about, reason, by);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  };

  switch (command) {
    case "find": {
      const found = sheet();
      record(found.id, () => {});
      const guests = db.prepare("SELECT count(*) AS n FROM editors WHERE sheet_id = ?").get(found.id)!.n;
      return [
        `Name:     ${found.name}`,
        `Owner:    ${emailOf(found.owner)}${found.owner !== null && store.isBlocked(found.owner) ? " (blocked)" : ""}`,
        `Changed:  ${day(found.changedAt)}`,
        `View link: ${found.public ? "on" : "off"}. Edit link: ${found.hasLink ? `on, ${guests} joined` : "off"}.`,
        ...(store.isTakenDown(found.id) ? ["Taken down. Its owner cannot share it."] : []),
      ].join("\n");
    }
    case "dismiss": {
      const found = sheet();
      record(found.id, () => store.closeReports(found.id));
      return `The reports about "${found.name}" are closed.`;
    }
    case "hide": {
      const found = sheet();
      record(found.id, () => {
        store.takeDown(found.id);
        store.closeReports(found.id);
      });
      return `"${found.name}" is no longer shared, and its owner cannot share it again. To undo this:\n${again("allow", found.id)}`;
    }
    case "allow": {
      const found = sheet();
      if (!store.isTakenDown(found.id)) throw new Error("This diagram is not taken down.");
      record(found.id, () => store.allowAgain(found.id));
      return `The owner of "${found.name}" can share it again. Its links stay off until they do.`;
    }
    case "delete": {
      const found = sheet();
      if (!sure) throw new Error(`This deletes "${found.name}" with its history. Owner: ${emailOf(found.owner)}. Only a backup could bring it back.\nTo go ahead:\n${again("delete", found.id, "yes")}\nTo only stop it from being shared:\n${again("hide", found.id)}`);
      record(found.id, () => store.remove(found.id));
      return `"${found.name}" is deleted. Backups keep it until they run out.`;
    }
    case "account": {
      const found = account();
      record(found.id, () => {});
      const rows = db.prepare("SELECT id, name, public FROM sheets WHERE owner_id = ? AND (public = 1 OR edit_key IS NOT NULL) ORDER BY changed_at DESC").all(found.id);
      const count = db.prepare("SELECT count(*) AS n FROM sheets WHERE owner_id = ?").get(found.id)!.n;
      return [
        `${found.email}, since ${day(found.since)}${found.confirmed ? "" : ", address not confirmed"}${store.isBlocked(found.id) ? ", blocked" : ""}`,
        `Diagrams: ${count}, of which shared: ${rows.length}`,
        ...rows.map((row) => `  ${row.id}  ${row.public ? "anyone" : "invited"}  ${plain(String(row.name)) || "Untitled"}`),
      ].join("\n");
    }
    case "block": {
      const found = account();
      record(found.id, () => {
        store.block(found.id);
        signOutEverywhere(db, found.id);
      });
      return `${found.email} is signed out and cannot come back. Nobody can open the diagrams they shared. To undo this:\nnpm run moderate -- unblock ${found.email}`;
    }
    case "unblock": {
      const found = account();
      if (!store.isBlocked(found.id)) throw new Error("This account is not blocked.");
      record(found.id, () => store.unblock(found.id));
      return `${found.email} can sign in again, and what they shared can be opened again.`;
    }
    case "remove": {
      const found = account();
      if (!sure) throw new Error(`This deletes ${found.email} with all its diagrams, and only a backup could bring them back.\nTo go ahead:\nnpm run moderate -- remove ${found.email} yes\nTo only keep it out:\nnpm run moderate -- block ${found.email}`);
      record(found.id, () => {
        signOutEverywhere(db, found.id);
        store.removeUser(found.id);
        db.prepare(`DELETE FROM "user" WHERE "id" = ?`).run(found.id);
      });
      return `${found.email} is deleted with its diagrams. Backups keep them until they run out.`;
    }
    case "reset-code": {
      const found = account();
      record(found.id, () => {
        if (!forgetCodes(db, found.id)) throw new Error("This account has no authenticator app.");
        signOutEverywhere(db, found.id);
      });
      return `${found.email} is signed out. The admin page asks them to set up an authenticator app after they sign in again.`;
    }
    case "log": {
      const notes = store.notes();
      const name = (about: string) => {
        const email = db.prepare(`SELECT "email" FROM "user" WHERE "id" = ?`).get(about)?.email;
        return email ? plain(String(email)) : about;
      };
      return notes.map(({ at, action, about, reason: why, by: admin }) => [day(at), action.padEnd(8), name(about), why, admin && `(by ${name(admin)})`].filter(Boolean).join("  ")).join("\n") || "Nothing yet.";
    }
    default:
      throw new Error(HELP);
  }
}
