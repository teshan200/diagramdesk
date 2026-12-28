import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

export interface SharedSheet {
  id: string;
  name: string;
  source: string;
  /** Goes up by one with every saved change. */
  revision: number;
}

export type SaveResult = { saved: SharedSheet } | { stale: SharedSheet } | null;

const DAY = 24 * 60 * 60 * 1000;
export const KEEP_DAYS = 365;

const secret = (bytes: number) => randomBytes(bytes).toString("base64url");
const hash = (key: string) => createHash("sha256").update(key).digest();

/** Shared sheets on disk. Edit keys are stored only as hashes. */
export class SheetStore {
  readonly #db: DatabaseSync;
  readonly #now: () => number;

  constructor(path: string, now: () => number = Date.now) {
    this.#now = now;
    this.#db = new DatabaseSync(path);
    this.#db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 2000;
      PRAGMA secure_delete = ON;
      CREATE TABLE IF NOT EXISTS sheets (
        id TEXT PRIMARY KEY,
        key_hash BLOB NOT NULL,
        name TEXT NOT NULL,
        source TEXT NOT NULL,
        revision INTEGER NOT NULL,
        opened_at INTEGER NOT NULL
      ) STRICT;
      CREATE INDEX IF NOT EXISTS sheets_opened ON sheets (opened_at);
    `);
  }

  create(name: string, source: string): { sheet: SharedSheet; key: string } {
    const sheet = { id: secret(12), name, source, revision: 1 };
    const key = secret(16);
    this.#db
      .prepare("INSERT INTO sheets (id, key_hash, name, source, revision, opened_at) VALUES (?, ?, ?, ?, 1, ?)")
      .run(sheet.id, hash(key), name, source, this.#now());
    return { sheet, key };
  }

  get(id: string): SharedSheet | null {
    const row = this.#db.prepare("SELECT id, name, source, revision FROM sheets WHERE id = ?").get(id);
    return row ? ({ ...row } as unknown as SharedSheet) : null;
  }

  /** Opening a sheet keeps it from expiring. Once a day is often enough. */
  markOpened(id: string) {
    const now = this.#now();
    this.#db.prepare("UPDATE sheets SET opened_at = ? WHERE id = ? AND opened_at < ?").run(now, id, now - DAY);
  }

  canEdit(id: string, key: string): boolean {
    const row = this.#db.prepare("SELECT key_hash FROM sheets WHERE id = ?").get(id);
    return Boolean(row) && timingSafeEqual(row!.key_hash as Uint8Array, hash(key));
  }

  /** Saves only on top of the revision the change was made from. */
  save(id: string, revision: number, name: string, source: string): SaveResult {
    const now = this.get(id);
    if (!now) return null;
    if (now.name === name && now.source === source) return { saved: now };
    const { changes } = this.#db
      .prepare("UPDATE sheets SET name = ?, source = ?, revision = revision + 1, opened_at = ? WHERE id = ? AND revision = ?")
      .run(name, source, this.#now(), id, revision);
    const after = this.get(id)!;
    return changes ? { saved: after } : { stale: after };
  }

  replaceKey(id: string): string {
    const key = secret(16);
    this.#db.prepare("UPDATE sheets SET key_hash = ? WHERE id = ?").run(hash(key), id);
    return key;
  }

  remove(id: string) {
    this.#db.prepare("DELETE FROM sheets WHERE id = ?").run(id);
  }

  removeExpired(): number {
    const oldest = this.#now() - KEEP_DAYS * DAY;
    return Number(this.#db.prepare("DELETE FROM sheets WHERE opened_at < ?").run(oldest).changes);
  }

  close() {
    this.#db.close();
  }
}
