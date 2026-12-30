import { detectType, type DiagramType } from "@diagramdesk/puml";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

export interface SharedSheet {
  id: string;
  name: string;
  source: string;
  /** Goes up by one with every saved change. */
  revision: number;
}

/** What someone may do with a sheet. Null means nothing beyond a public link. */
export type Role = "owner" | "editor" | null;

export interface Access {
  role: Role;
  /** Anyone with the link can view, also without an account. */
  public: boolean;
  /** The secret part of the edit link. Only the owner gets to see it. */
  editKey: string | null;
  /** Taken down by whoever runs the site, so it cannot be shared. Only told to the owner. */
  takenDown: boolean;
}

export interface ListedSheet {
  id: string;
  name: string;
  type: DiagramType;
  changedAt: number;
  role: "owner" | "editor";
  public: boolean;
  hasEditLink: boolean;
}

/** Something whoever runs the site did to a diagram or an account. */
export interface Note {
  at: number;
  action: string;
  /** The id of a diagram or an account. */
  about: string;
  reason: string;
  /** The admin who did it, or null when it was done with a command. */
  by: string | null;
}

export interface Report {
  sheet: string;
  at: number;
  message: string;
  email: string;
}

/** Who made a change, and the connected app they made it through, if any. */
export interface Author {
  user: string;
  app?: string;
}

export interface Version {
  /** Counts up from 1 within one sheet. Thinning out old versions leaves gaps. */
  number: number;
  name: string;
  savedAt: number;
  by: "you" | "owner" | "editor" | null;
  app: string | null;
  /** The version this one brought back. */
  restored: number | null;
}

export type SaveResult = { saved: SharedSheet } | { stale: SharedSheet } | null;

/** Nothing was stored, because there is no room for it. */
export class StoreFull extends Error {
  readonly reason: "account" | "server";
  constructor(reason: StoreFull["reason"], message: string) {
    super(message);
    this.name = "StoreFull";
    this.reason = reason;
  }
}

export interface StoreOptions {
  now?: () => number;
  /** Room for one account's sheets, with their history. */
  accountBytes?: number;
  /** False when the disk is nearly full. */
  hasRoom?: () => boolean;
}

export const MAX_SHEETS = 500;
export const ACCOUNT_BYTES = 50 * 1024 * 1024;
const MAX_EDITORS = 100;

/** Notes about what whoever runs the site did are kept this long. The privacy page says so. */
const NOTE_DAYS = 365;
/** Reports nobody handled are kept this long. The privacy page says so. */
const REPORT_DAYS = 90;
const MAX_REPORTS_EACH = 20;
const MINUTE = 60_000;
/** Typing saves twice a second, so one stretch of work by one person is one version. */
const PAUSE = 5 * MINUTE;
const LONGEST_STRETCH = 10 * MINUTE;
/** Losing this much of the code starts a new version, so the text before a big cut is kept. */
const BIG_CUT = 0.7;
export const MAX_VERSIONS = 100;
const MAX_VERSION_BYTES = 1024 * 1024;

const secret = (bytes: number) => randomBytes(bytes).toString("base64url");

/** Sheets saved to accounts, and who may open them. */
export class SheetStore {
  readonly db: DatabaseSync;
  readonly #now: () => number;
  readonly #hasRoom: () => boolean;
  readonly accountBytes: number;

  constructor(path: string, { now = Date.now, accountBytes = ACCOUNT_BYTES, hasRoom = () => true }: StoreOptions = {}) {
    this.#now = now;
    this.#hasRoom = hasRoom;
    this.accountBytes = accountBytes;
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 2000;
      PRAGMA secure_delete = ON;
      PRAGMA foreign_keys = ON;
    `);
    const columns = this.db.prepare("PRAGMA table_info(sheets)").all().map((column) => column.name);
    const isOld = columns.length > 0 && !columns.includes("owner_id");
    this.db.exec("BEGIN");
    if (isOld) this.db.exec("ALTER TABLE sheets RENAME TO sheets_before_accounts; DROP INDEX IF EXISTS sheets_opened;");
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS sheets (
        id TEXT PRIMARY KEY,
        owner_id TEXT,
        name TEXT NOT NULL,
        source TEXT NOT NULL,
        revision INTEGER NOT NULL,
        public INTEGER NOT NULL DEFAULT 0,
        edit_key TEXT,
        changed_at INTEGER NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS editors (
        sheet_id TEXT NOT NULL REFERENCES sheets (id) ON DELETE CASCADE,
        user_id TEXT NOT NULL,
        PRIMARY KEY (sheet_id, user_id)
      ) STRICT, WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS editors_user ON editors (user_id);
      CREATE TABLE IF NOT EXISTS versions (
        sheet_id TEXT NOT NULL REFERENCES sheets (id) ON DELETE CASCADE,
        number INTEGER NOT NULL,
        name TEXT NOT NULL,
        source TEXT NOT NULL,
        user_id TEXT,
        app TEXT,
        restored INTEGER,
        started_at INTEGER NOT NULL,
        saved_at INTEGER NOT NULL,
        PRIMARY KEY (sheet_id, number)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS taken_down (
        sheet_id TEXT PRIMARY KEY REFERENCES sheets (id) ON DELETE CASCADE
      ) STRICT, WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS blocked (user_id TEXT PRIMARY KEY) STRICT, WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS notes (
        at INTEGER NOT NULL,
        action TEXT NOT NULL,
        about TEXT NOT NULL,
        reason TEXT NOT NULL,
        by_user TEXT
      ) STRICT;
      CREATE TABLE IF NOT EXISTS reports (
        sheet_id TEXT NOT NULL REFERENCES sheets (id) ON DELETE CASCADE,
        at INTEGER NOT NULL,
        message TEXT NOT NULL,
        email TEXT NOT NULL
      ) STRICT;
      CREATE INDEX IF NOT EXISTS reports_sheet ON reports (sheet_id);
    `);
    if (isOld) {
      // Sheets from before accounts have no owner. Their view links keep working.
      this.db.exec(`
        INSERT INTO sheets (id, name, source, revision, public, changed_at)
          SELECT id, name, source, revision, 1, opened_at FROM sheets_before_accounts;
        DROP TABLE sheets_before_accounts;
      `);
    }
    // Sheets from before version history start theirs with what they hold now.
    this.db.exec(`
      INSERT INTO versions (sheet_id, number, name, source, started_at, saved_at)
        SELECT id, 1, name, source, changed_at, changed_at FROM sheets
        WHERE id NOT IN (SELECT sheet_id FROM versions);
    `);
    if (!this.db.prepare("PRAGMA table_info(notes)").all().some((column) => column.name === "by_user")) {
      this.db.exec("ALTER TABLE notes ADD COLUMN by_user TEXT");
    }
    this.#addFacts();
    this.db.exec("COMMIT");
  }

  /**
   * What lists and limits need, so that they never read the code of every sheet.
   * SQLite would still read past the code to reach a column behind it, so lists
   * are answered from two indexes that hold all they show.
   */
  #addFacts() {
    const columns = this.db.prepare("PRAGMA table_info(sheets)").all().map((column) => column.name);
    if (!columns.includes("type")) {
      this.db.exec("ALTER TABLE sheets ADD COLUMN type TEXT; ALTER TABLE sheets ADD COLUMN bytes INTEGER;");
      for (const { id } of this.db.prepare("SELECT id FROM sheets").all()) this.#noteFacts(id as string);
    }
    const listed = "name, type, changed_at, public, edit_key, bytes";
    this.db.exec(`
      DROP INDEX IF EXISTS sheets_owner;
      CREATE INDEX IF NOT EXISTS sheets_by_owner ON sheets (owner_id, id, ${listed});
      CREATE INDEX IF NOT EXISTS sheets_by_id ON sheets (id, owner_id, ${listed});
    `);
  }

  /** Writes down a sheet's type, and its size with all its versions. */
  #noteFacts(id: string): number {
    const { source, name } = this.get(id)!;
    const history = this.db
      .prepare("SELECT coalesce(sum(octet_length(source) + octet_length(name)), 0) AS n FROM versions WHERE sheet_id = ?")
      .get(id)!.n as number;
    const bytes = Buffer.byteLength(source) + Buffer.byteLength(name) + history;
    this.db.prepare("UPDATE sheets SET type = ?, bytes = ? WHERE id = ?").run(detectType(source), bytes, id);
    return bytes;
  }

  /** How much of its room an account uses. */
  used(user: string): number {
    return this.db.prepare("SELECT coalesce(sum(bytes), 0) AS n FROM sheets INDEXED BY sheets_by_owner WHERE owner_id = ?").get(user)!.n as number;
  }

  /** Call after a change, inside the same transaction. Undoes it by throwing when it took too much room. */
  #checkRoom(id: string, before: number, by: Author) {
    if (this.#noteFacts(id) <= before) return;
    const owner = this.db.prepare("SELECT owner_id FROM sheets WHERE id = ?").get(id)!.owner_id as string | null;
    if (owner === null || this.used(owner) <= this.accountBytes) return;
    throw new StoreFull(
      "account",
      owner === by.user ? "Account full. Delete some diagrams" : "The owner's account is full",
    );
  }

  #checkDisk() {
    if (!this.#hasRoom()) throw new StoreFull("server", "The site has no room left now");
  }

  /** Null when the account has too many sheets. Throws StoreFull when there is no room. */
  create(by: Author, name: string, source: string): SharedSheet | null {
    const count = this.db.prepare("SELECT count(*) AS n FROM sheets WHERE owner_id = ?").get(by.user)!.n as number;
    if (count >= MAX_SHEETS) return null;
    this.#checkDisk();
    const sheet = { id: secret(12), name, source, revision: 1 };
    this.#together(() => {
      this.db
        .prepare("INSERT INTO sheets (id, owner_id, name, source, revision, changed_at) VALUES (?, ?, ?, ?, 1, ?)")
        .run(sheet.id, by.user, name, source, this.#now());
      this.#keepVersion(sheet, by);
      this.#checkRoom(sheet.id, 0, by);
    });
    return sheet;
  }

  get(id: string): SharedSheet | null {
    const row = this.db.prepare("SELECT id, name, source, revision FROM sheets WHERE id = ?").get(id);
    return row ? ({ ...row } as unknown as SharedSheet) : null;
  }

  /** Null when there is no such sheet. Blocked accounts reach nothing, and nobody reaches theirs. */
  access(id: string, user: string | null): Access | null {
    const row = this.db.prepare("SELECT owner_id, public, edit_key FROM sheets WHERE id = ?").get(id);
    if (!row) return null;
    if (row.owner_id !== null && this.isBlocked(row.owner_id as string)) return { role: null, public: false, editKey: null, takenDown: false };
    const isPublic = row.public === 1;
    if (user !== null && row.owner_id === user) {
      return { role: "owner", public: isPublic, editKey: row.edit_key as string | null, takenDown: this.isTakenDown(id) };
    }
    if (user !== null && this.isBlocked(user)) user = null;
    const invited =
      user !== null && this.db.prepare("SELECT 1 FROM editors WHERE sheet_id = ? AND user_id = ?").get(id, user);
    return { role: invited ? "editor" : null, public: isPublic, editKey: null, takenDown: false };
  }

  list(user: string): ListedSheet[] {
    const rows = this.db
      .prepare(
        `SELECT id, name, type, changed_at, public, edit_key IS NOT NULL AS has_link, 1 AS owned
         FROM sheets INDEXED BY sheets_by_owner WHERE owner_id = ?1
         UNION ALL
         SELECT id, name, type, changed_at, public, edit_key IS NOT NULL, 0
         FROM editors CROSS JOIN sheets INDEXED BY sheets_by_id ON id = sheet_id
         WHERE user_id = ?1 AND owner_id IS NOT ?1
         ORDER BY changed_at DESC`,
      )
      .all(user);
    return rows.map((row) => ({
      id: row.id as string,
      name: row.name as string,
      type: row.type as DiagramType,
      changedAt: row.changed_at as number,
      role: row.owned ? "owner" : "editor",
      public: row.public === 1,
      hasEditLink: row.has_link === 1,
    }));
  }

  /** Saves only on top of the revision the change was made from. Throws StoreFull when there is no room. */
  save(id: string, revision: number, name: string, source: string, by: Author): SaveResult {
    const now = this.get(id);
    if (!now) return null;
    if (now.name === name && now.source === source) return { saved: now };
    if (now.revision !== revision) return { stale: now };
    return { saved: this.#write(id, name, source, by) };
  }

  /** The versions of a sheet, newest first, as one person sees them. */
  versions(id: string, user: string): Version[] {
    const rows = this.db
      .prepare(
        `SELECT number, versions.name, saved_at, user_id, app, restored, owner_id
         FROM versions JOIN sheets ON id = sheet_id WHERE sheet_id = ? ORDER BY number DESC`,
      )
      .all(id);
    return rows.map((row) => ({
      number: row.number as number,
      name: row.name as string,
      savedAt: row.saved_at as number,
      by: row.user_id === null ? null : row.user_id === user ? "you" : row.user_id === row.owner_id ? "owner" : "editor",
      app: row.app as string | null,
      restored: row.restored as number | null,
    }));
  }

  version(id: string, number: number): { name: string; source: string } | null {
    const row = this.db.prepare("SELECT name, source FROM versions WHERE sheet_id = ? AND number = ?").get(id, number);
    return row ? { name: row.name as string, source: row.source as string } : null;
  }

  /** Brings a version back as the newest one. What it replaces stays in the history. */
  restore(id: string, number: number, by: Author): SharedSheet | null {
    const old = this.version(id, number);
    const now = this.get(id);
    if (!old || !now) return null;
    if (now.name === old.name && now.source === old.source) return now;
    return this.#write(id, old.name, old.source, by, number);
  }

  #write(id: string, name: string, source: string, by: Author, restored: number | null = null): SharedSheet {
    this.#checkDisk();
    return this.#together(() => {
      const before = this.db.prepare("SELECT bytes FROM sheets WHERE id = ?").get(id)!.bytes as number;
      this.db
        .prepare("UPDATE sheets SET name = ?, source = ?, revision = revision + 1, changed_at = ? WHERE id = ?")
        .run(name, source, this.#now(), id);
      const sheet = this.get(id)!;
      this.#keepVersion(sheet, by, restored);
      this.#checkRoom(id, before, by);
      return sheet;
    });
  }

  #keepVersion({ id, name, source }: SharedSheet, { user, app = null }: { user: string; app?: string | null }, restored: number | null = null) {
    const now = this.#now();
    const last = this.db
      .prepare(
        `SELECT number, user_id, app, restored, started_at, saved_at, length(source) AS size
         FROM versions WHERE sheet_id = ? ORDER BY number DESC LIMIT 1`,
      )
      .get(id) as { number: number; user_id: string | null; app: string | null; restored: number | null; started_at: number; saved_at: number; size: number } | undefined;
    const carriesOn =
      last &&
      // The first save, restored versions and changes by an app each stay as they are.
      last.number > 1 && last.app === null && last.restored === null && app === null && restored === null &&
      last.user_id === user &&
      now - last.saved_at < PAUSE && now - last.started_at < LONGEST_STRETCH &&
      source.length >= last.size * BIG_CUT;
    if (carriesOn) {
      this.db
        .prepare("UPDATE versions SET name = ?, source = ?, saved_at = ? WHERE sheet_id = ? AND number = ?")
        .run(name, source, now, id, last.number);
    } else {
      this.db
        .prepare("INSERT INTO versions (sheet_id, number, name, source, user_id, app, restored, started_at, saved_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .run(id, (last?.number ?? 0) + 1, name, source, user, app, restored, now, now);
    }
    this.#thinOut(id);
  }

  /**
   * Past the limits, drops the version with the closest neighbours in time. A burst
   * of changes then loses its own steps first, and older work stays reachable.
   */
  #thinOut(id: string) {
    const size = this.db.prepare("SELECT count(*) AS n, sum(octet_length(source)) AS bytes FROM versions WHERE sheet_id = ?");
    for (;;) {
      const { n, bytes } = size.get(id) as { n: number; bytes: number };
      if (n <= 2 || (n <= MAX_VERSIONS && bytes <= MAX_VERSION_BYTES)) return;
      this.db
        .prepare(
          `DELETE FROM versions WHERE sheet_id = ?1 AND number = (
             SELECT number FROM (
               SELECT number, lead(saved_at) OVER near - lag(saved_at) OVER near AS gap
               FROM versions WHERE sheet_id = ?1 WINDOW near AS (ORDER BY number)
             ) WHERE gap IS NOT NULL ORDER BY gap, number LIMIT 1)`,
        )
        .run(id);
    }
  }

  /** Either all of it is stored, or none. */
  #together<T>(action: () => T): T {
    this.db.exec("SAVEPOINT together");
    try {
      const result = action();
      this.db.exec("RELEASE together");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK TO together; RELEASE together");
      throw error;
    }
  }

  setPublic(id: string, isPublic: boolean) {
    if (isPublic && this.isTakenDown(id)) return;
    this.db.prepare("UPDATE sheets SET public = ? WHERE id = ?").run(isPublic ? 1 : 0, id);
  }

  /** Makes or removes the edit link. Everyone who joined through the old one is out. */
  setEditLink(id: string, on: boolean) {
    if (on && this.isTakenDown(id)) return;
    this.db.prepare("UPDATE sheets SET edit_key = ? WHERE id = ?").run(on ? secret(16) : null, id);
    this.db.prepare("DELETE FROM editors WHERE sheet_id = ?").run(id);
  }

  isTakenDown(id: string): boolean {
    return this.db.prepare("SELECT 1 FROM taken_down WHERE sheet_id = ?").get(id) !== undefined;
  }

  /** Ends all sharing of a sheet, and keeps its owner from sharing it again. */
  takeDown(id: string) {
    this.#together(() => {
      this.setPublic(id, false);
      this.setEditLink(id, false);
      this.db.prepare("INSERT OR IGNORE INTO taken_down (sheet_id) VALUES (?)").run(id);
    });
  }

  /** Lets the owner share a sheet again. Its links stay off until they do. */
  allowAgain(id: string) {
    this.db.prepare("DELETE FROM taken_down WHERE sheet_id = ?").run(id);
  }

  isBlocked(user: string): boolean {
    return this.db.prepare("SELECT 1 FROM blocked WHERE user_id = ?").get(user) !== undefined;
  }

  block(user: string) {
    this.db.prepare("INSERT OR IGNORE INTO blocked (user_id) VALUES (?)").run(user);
  }

  unblock(user: string) {
    this.db.prepare("DELETE FROM blocked WHERE user_id = ?").run(user);
  }

  note(action: string, about: string, reason: string, by: string | null = null) {
    this.db.prepare("INSERT INTO notes (at, action, about, reason, by_user) VALUES (?, ?, ?, ?, ?)").run(this.#now(), action, about, reason, by);
  }

  /** Newest first. */
  notes(): Note[] {
    return this.db.prepare("SELECT at, action, about, reason, by_user AS by FROM notes ORDER BY at DESC, rowid DESC").all() as unknown as Note[];
  }

  /** Keeps a report until someone handles it. A flood about one diagram only keeps the first ones. */
  report(id: string, message: string, email: string) {
    this.db
      .prepare("INSERT INTO reports (sheet_id, at, message, email) SELECT ?1, ?2, ?3, ?4 WHERE (SELECT count(*) FROM reports WHERE sheet_id = ?1) < ?5")
      .run(id, this.#now(), message, email, MAX_REPORTS_EACH);
  }

  /** The diagrams that have waited longest. */
  reportedSheets(most: number): string[] {
    return this.db.prepare("SELECT sheet_id AS id FROM reports GROUP BY sheet_id ORDER BY min(at), min(rowid) LIMIT ?").all(most).map(({ id }) => String(id));
  }

  /** Oldest first. */
  reports(sheets: string[]): Report[] {
    return this.db
      .prepare("SELECT sheet_id AS sheet, at, message, email FROM reports WHERE sheet_id IN (SELECT value FROM json_each(?)) ORDER BY at, rowid")
      .all(JSON.stringify(sheets)) as unknown as Report[];
  }

  closeReports(id: string) {
    this.db.prepare("DELETE FROM reports WHERE sheet_id = ?").run(id);
  }

  /** Throws when the database cannot be read. */
  check() {
    this.db.prepare("SELECT id FROM sheets LIMIT 1").get();
  }

  dropOldNotes(now = this.#now()) {
    this.db.prepare("DELETE FROM reports WHERE at < ?").run(now - REPORT_DAYS * 24 * 60 * MINUTE);
    this.db.prepare("DELETE FROM notes WHERE at < ?").run(now - NOTE_DAYS * 24 * 60 * MINUTE);
  }

  /** Goes up when another program, such as the owner's commands, changes the database. */
  outsideChanges(): number {
    return this.db.prepare("PRAGMA data_version").get()!.data_version as number;
  }

  /** Lets a signed-in person in through the edit link. */
  join(id: string, user: string, key: string): "joined" | "wrong" | "full" {
    const real = this.db.prepare("SELECT edit_key FROM sheets WHERE id = ?").get(id)?.edit_key as string | null | undefined;
    const [a, b] = [Buffer.from(key), Buffer.from(real ?? "")];
    if (!real || a.length !== b.length || !timingSafeEqual(a, b)) return "wrong";
    const count = this.db.prepare("SELECT count(*) AS n FROM editors WHERE sheet_id = ?").get(id)!.n as number;
    if (count >= MAX_EDITORS) return "full";
    this.db.prepare("INSERT OR IGNORE INTO editors (sheet_id, user_id) VALUES (?, ?)").run(id, user);
    return "joined";
  }

  leave(id: string, user: string) {
    this.db.prepare("DELETE FROM editors WHERE sheet_id = ? AND user_id = ?").run(id, user);
  }

  remove(id: string) {
    this.db.prepare("DELETE FROM sheets WHERE id = ?").run(id);
  }

  /** Deletes everything an account owns. Returns the ids of its sheets. */
  removeUser(user: string): string[] {
    const ids = this.db.prepare("DELETE FROM sheets WHERE owner_id = ? RETURNING id").all(user).map((row) => row.id as string);
    this.db.prepare("DELETE FROM editors WHERE user_id = ?").run(user);
    this.unblock(user);
    this.db.prepare("UPDATE versions SET user_id = NULL WHERE user_id = ?").run(user);
    return ids;
  }

  close() {
    this.db.close();
  }
}
