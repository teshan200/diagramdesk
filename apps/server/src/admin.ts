import { Hono } from "hono";
import type { Auth } from "./auth.ts";
import { moderate } from "./moderate.ts";
import type { SheetStore } from "./store.ts";

const MOST = 50;
const MOST_NOTES = 100;
/** A code opens the page for this long. */
const OPEN_FOR = 12 * 60 * 60 * 1000;
/** Setting up the app needs a sign-in this fresh, so an old session cannot do it. */
const FRESH = 60 * 60 * 1000;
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
  const { codes } = auth;
  const app = new Hono<{ Variables: { admin: string; session: string } }>();

  app.use(async (c, next) => {
    const admin = await auth.admin(c.req.raw.headers);
    if (admin === "nobody") return c.json({ error: "Sign in first." }, 401);
    // The same as for any address that does not exist.
    if (admin === "other") return c.json({ error: "There is nothing at this address." }, 404);
    c.set("admin", admin.id);
    c.set("session", admin.session);
    const path = c.req.path.replace(/^.*\/admin/, "");
    if (c.req.method === "POST" && (path === "/setup" || path === "/enter")) return next();
    if (codes.isSetUp(admin.id)) {
      if (codes.hasEntered(admin.session, admin.id, OPEN_FOR)) return next();
      return c.json({ error: "Enter a code from your authenticator app.", code: "ENTER_CODE" }, 403);
    }
    if (Date.now() - admin.signedInAt > FRESH) return c.json({ error: "Sign in again first, so we know it is you.", code: "SIGN_IN_AGAIN" }, 403);
    return c.json({ error: "Set up an authenticator app first.", code: "SET_UP" }, 403);
  });

  app.post("/setup", async (c) => {
    const admin = await auth.admin(c.req.raw.headers);
    if (typeof admin === "string") return c.json({ error: "Sign in first." }, 401);
    if (Date.now() - admin.signedInAt > FRESH) return c.json({ error: "Sign in again first, so we know it is you.", code: "SIGN_IN_AGAIN" }, 403);
    const key = codes.begin(admin.id);
    if (!key) return c.json({ error: "This account already has an authenticator app.", code: "ENTER_CODE" }, 409);
    const label = encodeURIComponent(`Diagram Desk:${admin.email}`);
    return c.json({ key, address: `otpauth://totp/${label}?secret=${key}&issuer=Diagram%20Desk` });
  });

  app.post("/enter", async (c) => {
    const admin = await auth.admin(c.req.raw.headers);
    if (typeof admin === "string") return c.json({ error: "Sign in first." }, 401);
    const body = (await c.req.json().catch(() => null)) as { code?: unknown } | null;
    if (!codes.isSetUp(admin.id) && Date.now() - admin.signedInAt > FRESH) {
      return c.json({ error: "Sign in again first, so we know it is you.", code: "SIGN_IN_AGAIN" }, 403);
    }
    const entered = codes.enter(admin.id, admin.session, typeof body?.code === "string" ? body.code.slice(0, 50) : "");
    if (entered === "too many") return c.json({ error: "Too many wrong codes. Try again in 15 minutes." }, 429);
    if (entered === "wrong") return c.json({ error: "This code is not right. Each code works once, so wait for the next one." }, 400);
    const { recovery, usedRecovery } = entered;
    store.note(recovery ? "setup" : usedRecovery ? "recovery" : "enter", admin.id, "", admin.id);
    const undo = "If this was not you, choose a new password now, and forget this app with the reset-code command on the server.";
    if (recovery) auth.tell(admin.email, "An authenticator app was set up", "An authenticator app now opens the admin page for your account.", undo);
    if (usedRecovery) {
      auth.tell(admin.email, "A recovery code was used", `Someone opened the admin page with one of your recovery codes. ${codes.recoveryLeft(admin.id)} are left.`, undo);
    }
    return c.json({ recovery });
  });

  app.post("/leave", (c) => {
    codes.leave(c.get("session"));
    return c.json({ ok: true });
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
    // A flood must not make this page slow. The rest moves up as these are handled.
    const reported = store.reportedSheets(MOST);
    const reports = store.reports(reported);
    const emailOf = (id: string) => (db.prepare(`SELECT "email" FROM "user" WHERE "id" = ?`).get(id)?.email ?? null) as string | null;
    return c.json({
      counts: {
        accounts: count(`SELECT count(*) AS n FROM "user" WHERE "emailVerified" = 1`),
        diagrams: count("SELECT count(*) AS n FROM sheets"),
        shared: count("SELECT count(*) AS n FROM sheets INDEXED BY sheets_by_id WHERE public = 1 OR edit_key IS NOT NULL"),
        bytes: count("SELECT coalesce(sum(bytes), 0) AS n FROM sheets INDEXED BY sheets_by_id"),
        free: freeSpace(),
        reported: count("SELECT count(DISTINCT sheet_id) AS n FROM reports"),
      },
      recoveryLeft: codes.recoveryLeft(c.get("admin")),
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
