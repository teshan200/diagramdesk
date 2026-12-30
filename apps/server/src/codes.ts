import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { RateLimit } from "./limits.ts";

const STEP = 30;
const WRONG_CODES = 5;
const WINDOW = 15 * 60 * 1000;
const RECOVERY_CODES = 8;
const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function base32(bytes: Buffer): string {
  const bits = [...bytes].map((byte) => byte.toString(2).padStart(8, "0")).join("");
  return (bits.match(/.{1,5}/g) ?? []).map((part) => LETTERS[parseInt(part.padEnd(5, "0"), 2)]).join("");
}
function fromBase32(text: string): Buffer {
  const bits = [...text].map((letter) => LETTERS.indexOf(letter).toString(2).padStart(5, "0")).join("");
  return Buffer.from((bits.match(/.{8}/g) ?? []).map((part) => parseInt(part, 2)));
}

/** The six digits an authenticator app shows in a 30 second step (RFC 6238). */
export function codeAt(key: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac("sha1", fromBase32(key)).update(counter).digest();
  const number = mac.readUInt32BE(mac.at(-1)! & 15) & 0x7fffffff;
  return String(number % 1e6).padStart(6, "0");
}
export const stepAt = (time: number) => Math.floor(time / 1000 / STEP);

export type Entered = "wrong" | "too many" | { recovery: string[] | null; usedRecovery: boolean };

/**
 * The second step for admins: a code from an authenticator app. It belongs to the
 * account, and opens the admin page for one session.
 */
export class AdminCodes {
  readonly #db: DatabaseSync;
  readonly #secret: Buffer;
  readonly #now: () => number;
  readonly #wrong: RateLimit;

  constructor(db: DatabaseSync, secret: string, now = Date.now) {
    this.#db = db;
    this.#now = now;
    this.#secret = Buffer.from(hkdfSync("sha256", secret, "", "admin codes", 32));
    this.#wrong = new RateLimit(WRONG_CODES, now, WINDOW);
    db.exec(`
      CREATE TABLE IF NOT EXISTS admin_codes (
        user_id TEXT PRIMARY KEY REFERENCES "user" ("id") ON DELETE CASCADE,
        key TEXT NOT NULL,
        confirmed INTEGER NOT NULL DEFAULT 0,
        last_step INTEGER NOT NULL DEFAULT 0
      ) STRICT, WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS admin_recovery (
        user_id TEXT NOT NULL REFERENCES admin_codes (user_id) ON DELETE CASCADE,
        hash TEXT NOT NULL,
        PRIMARY KEY (user_id, hash)
      ) STRICT, WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS admin_entered (
        session_id TEXT PRIMARY KEY REFERENCES "session" ("id") ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES admin_codes (user_id) ON DELETE CASCADE,
        at INTEGER NOT NULL
      ) STRICT, WITHOUT ROWID;
    `);
  }

  // Scrambled, so a copy of the database alone does not hold working keys.
  #lock(user: string, key: string): string {
    const nonce = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.#secret, nonce).setAAD(Buffer.from(user));
    const text = Buffer.concat([cipher.update(key, "utf8"), cipher.final()]);
    return Buffer.concat([nonce, cipher.getAuthTag(), text]).toString("base64url");
  }
  #unlock(user: string, locked: string): string | null {
    const all = Buffer.from(locked, "base64url");
    try {
      const decipher = createDecipheriv("aes-256-gcm", this.#secret, all.subarray(0, 12), { authTagLength: 16 });
      decipher.setAAD(Buffer.from(user)).setAuthTag(all.subarray(12, 28));
      return Buffer.concat([decipher.update(all.subarray(28)), decipher.final()]).toString("utf8");
    } catch {
      // The server's secret was replaced. Only the owner's command helps now.
      return null;
    }
  }
  #hash = (user: string, code: string) => createHash("sha256").update(`${user}\n${code}`).digest("base64url");

  isSetUp(user: string): boolean {
    return this.#db.prepare("SELECT confirmed FROM admin_codes WHERE user_id = ?").get(user)?.confirmed === 1;
  }

  /** Makes a key that counts once a code from it was entered. Null when the account already has one. */
  begin(user: string): string | null {
    const key = base32(randomBytes(20));
    const { changes } = this.#db
      .prepare("INSERT INTO admin_codes (user_id, key) VALUES (?, ?) ON CONFLICT DO UPDATE SET key = excluded.key WHERE confirmed = 0")
      .run(user, this.#lock(user, key));
    return changes ? key : null;
  }

  /** Whether this session gave a code in the last `most` milliseconds. */
  hasEntered(session: string, user: string, most: number): boolean {
    const row = this.#db.prepare("SELECT at FROM admin_entered WHERE session_id = ? AND user_id = ?").get(session, user);
    return row !== undefined && this.#now() - Number(row.at) <= most;
  }

  leave(session: string) {
    this.#db.prepare("DELETE FROM admin_entered WHERE session_id = ?").run(session);
  }

  /** Checks a code and opens the page for this session. The first right one completes the setup. */
  enter(user: string, session: string, given: string): Entered {
    // Counted before it is checked. Only someone signed in as this admin gets here.
    if (!this.#wrong.allow(user)) return "too many";
    const row = this.#db.prepare("SELECT key, confirmed, last_step FROM admin_codes WHERE user_id = ?").get(user);
    if (!row) return "wrong";
    const code = given.replace(/[\s-]/g, "").toUpperCase();
    const first = row.confirmed !== 1;
    let usedRecovery = false;
    if (/^\d{6}$/.test(code)) {
      const key = this.#unlock(user, String(row.key));
      const now = stepAt(this.#now());
      // One step either way, for clocks that are a little off. A used code never works again.
      const step = key === null ? undefined : [now - 1, now, now + 1].find((at) => at > Number(row.last_step) && codeAt(key, at) === code);
      if (step === undefined) return "wrong";
      this.#db.prepare("UPDATE admin_codes SET confirmed = 1, last_step = ? WHERE user_id = ?").run(step, user);
    } else {
      if (first) return "wrong";
      usedRecovery = this.#db.prepare("DELETE FROM admin_recovery WHERE user_id = ? AND hash = ?").run(user, this.#hash(user, code)).changes === 1;
      if (!usedRecovery) return "wrong";
    }
    this.#wrong.giveBack(user);
    this.#db.prepare("INSERT OR REPLACE INTO admin_entered (session_id, user_id, at) VALUES (?, ?, ?)").run(session, user, this.#now());
    return { recovery: first ? this.#newRecovery(user) : null, usedRecovery };
  }

  #newRecovery(user: string): string[] {
    this.#db.prepare("DELETE FROM admin_recovery WHERE user_id = ?").run(user);
    return Array.from({ length: RECOVERY_CODES }, () => {
      const code = base32(randomBytes(10));
      this.#db.prepare("INSERT INTO admin_recovery (user_id, hash) VALUES (?, ?)").run(user, this.#hash(user, code));
      return code.match(/.{4}/g)!.join("-");
    });
  }

  recoveryLeft(user: string): number {
    return Number(this.#db.prepare("SELECT count(*) AS n FROM admin_recovery WHERE user_id = ?").get(user)!.n);
  }
}

/** Forgets an admin's authenticator app, so they set up a new one. */
export function forgetCodes(db: DatabaseSync, user: string): boolean {
  return db.prepare("DELETE FROM admin_codes WHERE user_id = ?").run(user).changes === 1;
}
