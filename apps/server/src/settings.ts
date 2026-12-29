import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));

/** Where the database and its backups are. Relative paths start at the project folder. */
export function storageFrom({ DATABASE, BACKUP_DIR, BACKUP_DAYS }: NodeJS.ProcessEnv) {
  const database = resolve(ROOT, DATABASE || "data/sheets.db");
  const keepDays = Number(BACKUP_DAYS || 14);
  if (!Number.isInteger(keepDays) || keepDays < 0) throw new Error("BACKUP_DAYS must be a whole number, or 0 to turn backups off.");
  return { database, folder: BACKUP_DIR ? resolve(ROOT, BACKUP_DIR) : join(dirname(database), "backups"), keepDays };
}

/** Room for one account, in bytes. */
export function accountBytesFrom({ ACCOUNT_MB }: NodeJS.ProcessEnv) {
  const megabytes = Number(ACCOUNT_MB || 50);
  if (!(megabytes >= 1)) throw new Error("ACCOUNT_MB must be a number, 1 or more.");
  return megabytes * 1024 * 1024;
}

export function githubFrom({ GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET }: NodeJS.ProcessEnv) {
  return GITHUB_CLIENT_ID && GITHUB_CLIENT_SECRET
    ? { clientId: GITHUB_CLIENT_ID, clientSecret: GITHUB_CLIENT_SECRET }
    : undefined;
}

export const listFrom = (text = "") =>
  text
    .split(/[\s,]+/)
    .map((item) => item.toLowerCase())
    .filter(Boolean);
