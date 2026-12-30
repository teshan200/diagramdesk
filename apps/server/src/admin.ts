import { Hono } from "hono";
import type { Auth } from "./auth.ts";
import { moderate } from "./moderate.ts";
import type { SheetStore } from "./store.ts";

const MOST = 50;
const MOST_NOTES = 100;
const MAX_REASON = 300;
const aboutSheets = ["dismiss", "hide", "allow", "delete"];
const aboutAccounts = ["block", "unblock", "remove"];
/** These cannot be undone, so the commands want a "yes" with them. The page has already asked. */
const forGood = ["delete", "remove"];

interface Options {
  store: SheetStore;
  auth: Auth;
  /** Bytes left on the disk, or null when unknown. */
  freeSpace?: () => number | null;
  /** Lets go of people whose access has just changed. */
  onChange(): void;
}

/**
 * What the admin page uses. It can do what the owner's commands can, and shows no
 * code and no names of private diagrams, since admins have no need for those.
 */
export function createAdmin({ store, auth, freeSpace = () => null, onChange }: Options) {
  const { db } = store;
  const app = new Hono<{ Variables: { admin: string } }>();

  app.use(async (c, next) => {
    const admin = await auth.admin(c.req.raw.headers);
    if (admin === "nobody") return c.json({ error: "Sign in first." }, 401);
    // The same as for any address that does not exist.
    if (admin === "other") return c.json({ error: "There is nothing at this address." }, 404);
    if (admin === "stale") return c.json({ error: "Sign in again first, so we know it is you.", code: "SIGN_IN_AGAIN" }, 403);
    c.set("admin", admin.id);
    return next();
  });

  const count = (sql: string) => Number(db.prepare(sql).get()!.n);
  const sheetFacts = `
    sheets.id, sheets.name, sheets.type, changed_at AS changedAt, public, edit_key IS NOT NULL AS editLink, "user"."email" AS owner,
    EXISTS (SELECT 1 FROM taken_down WHERE sheet_id = sheets.id) AS takenDown,
    EXISTS (SELECT 1 FROM blocked WHERE user_id = owner_id) AS ownerBlocked
    FROM sheets INDEXED BY sheets_by_id LEFT JOIN "user" ON "user"."id" = owner_id`;
  const readSheet = (row: Record<string, unknown>) => ({
    ...row,
    public: row.public === 1,
    editLink: row.editLink === 1,
    takenDown: row.takenDown === 1,
    ownerBlocked: row.ownerBlocked === 1,
  });
  const idIn = (text: string) => /(?:^|\/)s\/([\w-]+)/.exec(text)?.[1] ?? text;

  /** Shared and taken down diagrams. A private one is only found by its whole link. */
  const findSheets = (text: string) =>
    db
      .prepare(
        `SELECT ${sheetFacts}
         WHERE sheets.id = ?1 OR ((public = 1 OR edit_key IS NOT NULL OR takenDown)
           AND (?2 = '' OR instr(lower(sheets.name), ?2) OR instr("user"."email", ?2)))
         ORDER BY changed_at DESC LIMIT ${MOST}`,
      )
      .all(idIn(text), text.toLowerCase())
      .map(readSheet);
  const findAccounts = (text: string) =>
    db
      .prepare(
        `SELECT "id", "email", "createdAt", "emailVerified" AS confirmed,
           EXISTS (SELECT 1 FROM blocked WHERE user_id = "id") AS blocked,
           (SELECT count(*) FROM sheets INDEXED BY sheets_by_owner WHERE owner_id = "user"."id") AS diagrams,
           (SELECT coalesce(sum(bytes), 0) FROM sheets INDEXED BY sheets_by_owner WHERE owner_id = "user"."id") AS bytes
         FROM "user" WHERE instr("email", ?) ORDER BY "createdAt" DESC LIMIT ${MOST}`,
      )
      .all(text.toLowerCase())
      .map(({ createdAt, confirmed, blocked, ...row }) => ({
        ...row,
        since: Date.parse(String(createdAt)),
        confirmed: Boolean(confirmed),
        blocked: blocked === 1,
        admin: auth.isAdmin(String(row.email)),
      }));

  app.get("/", (c) => {
    const reports = store.reports();
    const reported = [...new Set(reports.map(({ sheet }) => sheet))];
    const emailOf = (id: string) => (db.prepare(`SELECT "email" FROM "user" WHERE "id" = ?`).get(id)?.email ?? null) as string | null;
    return c.json({
      counts: {
        accounts: count(`SELECT count(*) AS n FROM "user" WHERE "emailVerified" = 1`),
        diagrams: count("SELECT count(*) AS n FROM sheets"),
        shared: count("SELECT count(*) AS n FROM sheets INDEXED BY sheets_by_id WHERE public = 1 OR edit_key IS NOT NULL"),
        bytes: count("SELECT coalesce(sum(bytes), 0) AS n FROM sheets INDEXED BY sheets_by_id"),
        free: freeSpace(),
      },
      reports: reported.map((id) => ({
        diagram: readSheet(db.prepare(`SELECT ${sheetFacts} WHERE sheets.id = ?`).get(id)!),
        reports: reports.filter(({ sheet }) => sheet === id).map(({ at, message, email }) => ({ at, message, email })),
      })),
      notes: store
        .notes()
        .slice(0, MOST_NOTES)
        .map((note) => ({ ...note, about: emailOf(note.about) ?? note.about, name: (db.prepare("SELECT name FROM sheets WHERE id = ?").get(note.about)?.name ?? null) as string | null, by: note.by && (emailOf(note.by) ?? "a deleted account") })),
    });
  });

  // Not in the address, where a name or an email would end up in logs.
  app.post("/search", async (c) => {
    const body = (await c.req.json().catch(() => null)) as { what?: unknown; text?: unknown } | null;
    const text = typeof body?.text === "string" ? body.text.trim().slice(0, 300) : "";
    if (body?.what === "diagrams") return c.json({ found: findSheets(text), most: MOST });
    if (body?.what === "accounts") return c.json({ found: findAccounts(text), most: MOST });
    return c.json({ error: "Search for diagrams or accounts." }, 400);
  });

  app.post("/act", async (c) => {
    const body = (await c.req.json().catch(() => null)) as { action?: unknown; target?: unknown; reason?: unknown } | null;
    const { action, target } = body ?? {};
    if (typeof action !== "string" || typeof target !== "string" || ![...aboutSheets, ...aboutAccounts].includes(action)) {
      return c.json({ error: "Send an action and what it is about." }, 400);
    }
    if (aboutAccounts.includes(action) && auth.isAdmin(target)) {
      return c.json({ error: "This is an admin account. Take it out of ADMIN_EMAILS first." }, 403);
    }
    const reason = typeof body!.reason === "string" ? body!.reason.trim().slice(0, MAX_REASON) : "";
    try {
      moderate(store, [action, aboutSheets.includes(action) ? `s/${target}` : target, ...(forGood.includes(action) ? ["yes"] : []), reason], c.get("admin"));
    } catch (error) {
      return c.json({ error: (error as Error).message }, 409);
    }
    onChange();
    return c.json({ ok: true });
  });
  return app;
}
