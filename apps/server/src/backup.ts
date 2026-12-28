import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { backup, DatabaseSync } from "node:sqlite";

export interface BackupOptions {
  folder: string;
  /** Older backups are deleted, so that what people delete does not live on in them. */
  keepDays: number;
}

const DAY = 24 * 60 * 60 * 1000;
const NAME = /^sheets-(?:before-restore-)?(\d{4}-\d\d-\d\d)(?:-(\d{6}))?\.db$/;
const SECRET = "auth-secret";

const day = (time: number) => new Date(time).toISOString().slice(0, 10);
const moment = (time: number) => `${day(time)}-${new Date(time).toISOString().slice(11, 19).replaceAll(":", "")}`;

/** When a backup was made, going by its name. The daily one carries no time and comes first. */
const madeAt = (name: string) => NAME.exec(name)!.slice(1).map((part) => part ?? "").join("-");

/** Newest first. Only these files are ever listed, restored or deleted. */
export const listBackups = (folder: string) =>
  existsSync(folder)
    ? readdirSync(folder)
        .filter((name) => NAME.test(name))
        .sort((a, b) => (madeAt(a) < madeAt(b) ? 1 : -1))
    : [];

/** Throws unless the file is a whole Diagram Desk database. */
function check(path: string) {
  const db = new DatabaseSync(path);
  try {
    // As a single file, without a log beside it, it can be copied anywhere.
    db.exec("PRAGMA journal_mode = DELETE");
    const result = db.prepare("PRAGMA quick_check").get()?.quick_check;
    if (result !== "ok") throw new Error(`The file is damaged: ${result}`);
    const tables = db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name IN ('sheets', 'user')").get()!.n;
    if (tables !== 2) throw new Error("The file is not a Diagram Desk database.");
  } finally {
    db.close();
  }
}

/** Copies the database while people keep using it. */
async function copyTo(db: DatabaseSync, database: string, folder: string, name: string) {
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const part = join(folder, `${name}.part`);
  rmSync(part, { force: true });
  try {
    await backup(db, part);
    check(part);
    chmodSync(part, 0o600);
    renameSync(part, join(folder, name));
  } finally {
    rmSync(part, { force: true });
  }
  // Connected apps stop working without the secret that was used with this database.
  const secret = join(dirname(database), SECRET);
  if (existsSync(secret)) copyFileSync(secret, join(folder, SECRET));
}

function removeOld({ folder, keepDays }: BackupOptions, now: number) {
  const oldest = day(now - keepDays * DAY);
  for (const name of listBackups(folder)) {
    if (NAME.exec(name)![1]! < oldest) rmSync(join(folder, name));
  }
}

/** Makes today's backup, unless there is one. Old ones only go once that has worked. */
export async function backUpDaily(db: DatabaseSync, database: string, options: BackupOptions, now = Date.now()) {
  const name = `sheets-${day(now)}.db`;
  if (!existsSync(join(options.folder, name))) await copyTo(db, database, options.folder, name);
  removeOld(options, now);
}

/** Makes a backup right now. */
export async function backUpNow(database: string, folder: string, now = Date.now()): Promise<string> {
  const db = new DatabaseSync(database, { readOnly: true });
  try {
    const name = `sheets-${moment(now)}.db`;
    await copyTo(db, database, folder, name);
    return name;
  } finally {
    db.close();
  }
}

/** Puts a backup in place. The database it replaces is kept among the backups. */
export function restoreBackup(database: string, folder: string, name: string, now = Date.now()): string | null {
  if (!NAME.test(name) || !existsSync(join(folder, name))) throw new Error(`There is no backup called ${name}.`);
  const part = `${database}.part`;
  let replaced: string | null = null;
  try {
    mkdirSync(dirname(database), { recursive: true });
    copyFileSync(join(folder, name), part);
    check(part);
    if (existsSync(database)) {
      const db = new DatabaseSync(database);
      try {
        // Only works when nobody else has it open, and folds the log into the file.
        db.exec("PRAGMA journal_mode = DELETE");
      } catch {
        throw new Error("The database is in use. Stop the server first.");
      } finally {
        db.close();
      }
      replaced = `sheets-before-restore-${moment(now)}.db`;
      copyFileSync(database, join(folder, replaced));
    }
    renameSync(part, database);
  } finally {
    rmSync(part, { force: true });
  }
  const [secret, kept] = [join(dirname(database), SECRET), join(folder, SECRET)];
  if (!existsSync(secret) && existsSync(kept)) copyFileSync(kept, secret);
  return replaced;
}
