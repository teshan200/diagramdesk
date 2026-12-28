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
}

export interface ListedSheet {
  id: string;
  name: string;
  source: string;
  changedAt: number;
  role: "owner" | "editor";
  public: boolean;
  hasEditLink: boolean;
}

export type SaveResult = { saved: SharedSheet } | { stale: SharedSheet } | null;

export const MAX_SHEETS = 500;
const MAX_EDITORS = 100;

const secret = (bytes: number) => randomBytes(bytes).toString("base64url");

/** Sheets saved to accounts, and who may open them. */
export class SheetStore {
  readonly db: DatabaseSync;
  readonly #now: () => number;

  constructor(path: string, now: () => number = Date.now) {
    this.#now = now;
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
      CREATE INDEX IF NOT EXISTS sheets_owner ON sheets (owner_id);
      CREATE TABLE IF NOT EXISTS editors (
        sheet_id TEXT NOT NULL REFERENCES sheets (id) ON DELETE CASCADE,
        user_id TEXT NOT NULL,
        PRIMARY KEY (sheet_id, user_id)
      ) STRICT, WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS editors_user ON editors (user_id);
    `);
    if (isOld) {
      // Sheets from before accounts have no owner. Their view links keep working.
      this.db.exec(`
        INSERT INTO sheets (id, name, source, revision, public, changed_at)
          SELECT id, name, source, revision, 1, opened_at FROM sheets_before_accounts;
        DROP TABLE sheets_before_accounts;
      `);
    }
    this.db.exec("COMMIT");
  }

  /** Null when the account is full. */
  create(owner: string, name: string, source: string): SharedSheet | null {
    const count = this.db.prepare("SELECT count(*) AS n FROM sheets WHERE owner_id = ?").get(owner)!.n as number;
    if (count >= MAX_SHEETS) return null;
    const sheet = { id: secret(12), name, source, revision: 1 };
    this.db
      .prepare("INSERT INTO sheets (id, owner_id, name, source, revision, changed_at) VALUES (?, ?, ?, ?, 1, ?)")
      .run(sheet.id, owner, name, source, this.#now());
    return sheet;
  }

  get(id: string): SharedSheet | null {
    const row = this.db.prepare("SELECT id, name, source, revision FROM sheets WHERE id = ?").get(id);
    return row ? ({ ...row } as unknown as SharedSheet) : null;
  }

  /** Null when there is no such sheet. */
  access(id: string, user: string | null): Access | null {
    const row = this.db.prepare("SELECT owner_id, public, edit_key FROM sheets WHERE id = ?").get(id);
    if (!row) return null;
    const isPublic = row.public === 1;
    if (user !== null && row.owner_id === user) {
      return { role: "owner", public: isPublic, editKey: row.edit_key as string | null };
    }
    const invited =
      user !== null && this.db.prepare("SELECT 1 FROM editors WHERE sheet_id = ? AND user_id = ?").get(id, user);
    return { role: invited ? "editor" : null, public: isPublic, editKey: null };
  }

  list(user: string): ListedSheet[] {
    const rows = this.db
      .prepare(
        `SELECT id, name, source, changed_at, public, edit_key IS NOT NULL AS has_link, owner_id = ?1 AS owned
         FROM sheets WHERE owner_id = ?1 OR id IN (SELECT sheet_id FROM editors WHERE user_id = ?1)
         ORDER BY changed_at DESC`,
      )
      .all(user);
    return rows.map((row) => ({
      id: row.id as string,
      name: row.name as string,
      source: row.source as string,
      changedAt: row.changed_at as number,
      role: row.owned ? "owner" : "editor",
      public: row.public === 1,
      hasEditLink: row.has_link === 1,
    }));
  }

  /** Saves only on top of the revision the change was made from. */
  save(id: string, revision: number, name: string, source: string): SaveResult {
    const now = this.get(id);
    if (!now) return null;
    if (now.name === name && now.source === source) return { saved: now };
    const { changes } = this.db
      .prepare("UPDATE sheets SET name = ?, source = ?, revision = revision + 1, changed_at = ? WHERE id = ? AND revision = ?")
      .run(name, source, this.#now(), id, revision);
    const after = this.get(id)!;
    return changes ? { saved: after } : { stale: after };
  }

  setPublic(id: string, isPublic: boolean) {
    this.db.prepare("UPDATE sheets SET public = ? WHERE id = ?").run(isPublic ? 1 : 0, id);
  }

  /** Makes or removes the edit link. Everyone who joined through the old one is out. */
  setEditLink(id: string, on: boolean) {
    this.db.prepare("UPDATE sheets SET edit_key = ? WHERE id = ?").run(on ? secret(16) : null, id);
    this.db.prepare("DELETE FROM editors WHERE sheet_id = ?").run(id);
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
    return ids;
  }

  close() {
    this.db.close();
  }
}
