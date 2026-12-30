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

/** A setting that is on unless it says off. Null when it says something else. */
export const isOn = (text = "") => ({ "": true, on: true, off: false })[text.trim().toLowerCase()] ?? null;

const isThisComputer = (host: string) => /^(?:localhost|.+\.localhost|127(?:\.\d+){3}|\[?::1\]?)$/i.test(host);
const isAddress = (text: string) => /^(?:[^<>]*<[^\s@<>]+@[^\s@<>]+>|[^\s@<>]+@[^\s@<>]+)$/.test(text.trim());
const MOST_PROXIES = 5;
const SHORTEST_SECRET = 32;

/** Reads all settings of a real server, and names everything that is wrong at once. */
export function readSettings(env: NodeJS.ProcessEnv) {
  const problems: string[] = [];
  const warnings: string[] = [];
  const check = <T>(read: () => T): T | undefined => {
    try {
      return read();
    } catch (error) {
      problems.push((error as Error).message);
    }
  };
  const { AUTH_SECRET, CONTACT, GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET, MAIL_FROM, MESSAGES_TO, OPERATOR, SMTP_URL } = env;

  const port = Number(env.PORT || 8080);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) problems.push("PORT must be a whole number from 1 to 65535.");
  const host = env.HOST || "127.0.0.1";
  const proxies = Number(env.TRUST_PROXY || 0);
  if (!Number.isInteger(proxies) || proxies < 0 || proxies > MOST_PROXIES) {
    problems.push(`TRUST_PROXY must be the number of proxies in front of this server, from 0 to ${MOST_PROXIES}.`);
  }

  const url = env.PUBLIC_URL || undefined;
  const parsed = url && URL.canParse(url) ? new URL(url) : null;
  if (!url) {
    if (!isThisComputer(host)) problems.push("PUBLIC_URL is missing. Set it to the address people type, such as https://diagrams.example.com");
    else if (proxies) problems.push("TRUST_PROXY is set, so PUBLIC_URL is needed too. Set it to the address people type, such as https://diagrams.example.com");
  } else if (!parsed || !/^https?:$/.test(parsed.protocol)) {
    problems.push("PUBLIC_URL must be a full address, such as https://diagrams.example.com");
  } else if (parsed.username || parsed.pathname !== "/" || parsed.search || parsed.hash) {
    problems.push("PUBLIC_URL must be only the start of the address, such as https://diagrams.example.com, with nothing after it.");
  } else if (parsed.protocol === "http:" && (!isThisComputer(parsed.hostname) || proxies)) {
    problems.push("PUBLIC_URL must be the https:// address people type. Without HTTPS, others on the network can read passwords. Only http://localhost works without it, and only with no proxy.");
  } else if (isThisComputer(parsed.hostname) && !isThisComputer(host)) {
    warnings.push("PUBLIC_URL is an address on this computer, so nobody can sign in from another one.");
  }

  if (AUTH_SECRET && AUTH_SECRET.length < SHORTEST_SECRET) {
    problems.push(`AUTH_SECRET must have at least ${SHORTEST_SECRET} characters. Leave it out to have one made.`);
  }
  if (Boolean(GITHUB_CLIENT_ID) !== Boolean(GITHUB_CLIENT_SECRET)) {
    problems.push("GitHub sign-in needs both GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET.");
  }
  if (SMTP_URL && !(URL.canParse(SMTP_URL) && /^smtps?:$/.test(new URL(SMTP_URL).protocol) && new URL(SMTP_URL).hostname)) {
    problems.push("SMTP_URL must look like smtps://user:password@mail.example.com. Write special characters in the password as %40 for @, %2F for / and so on.");
  }
  if (SMTP_URL && !MAIL_FROM) problems.push("SMTP_URL is set, so MAIL_FROM is needed too.");
  if (MAIL_FROM && !isAddress(MAIL_FROM)) problems.push("MAIL_FROM must be an email address, such as Diagram Desk <hello@example.com>");
  if (MESSAGES_TO && !isAddress(MESSAGES_TO)) problems.push("MESSAGES_TO must be an email address.");
  const httpsDays = Number(env.HTTPS_DAYS || 1);
  if (!Number.isInteger(httpsDays) || httpsDays < 0 || httpsDays > 730) problems.push("HTTPS_DAYS must be a whole number from 0 to 730.");
  const checkLeaks = isOn(env.CHECK_LEAKED_PASSWORDS);
  if (checkLeaks === null) problems.push("CHECK_LEAKED_PASSWORDS must be on or off.");
  const admins = listFrom(env.ADMIN_EMAILS);
  if (!admins.every((email) => /^[^\s@<>]+@[^\s@<>]+$/.test(email))) problems.push("ADMIN_EMAILS must be email addresses, with commas between them.");
  const storage = check(() => storageFrom(env));
  const accountBytes = check(() => accountBytesFrom(env));

  if (!SMTP_URL) warnings.push("Email sign-in is off, because SMTP_URL is not set.");
  if (!GITHUB_CLIENT_ID && !GITHUB_CLIENT_SECRET) warnings.push("GitHub sign-in is off, because GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET are not set.");
  if (storage?.keepDays === 0) warnings.push("Backups are off, because BACKUP_DAYS is 0.");
  if (!CONTACT) warnings.push("The privacy page cannot say who to ask, because CONTACT is not set.");
  if (!admins.length) warnings.push("The admin page is off, because ADMIN_EMAILS is not set.");
  if (!MESSAGES_TO || !SMTP_URL) {
    warnings.push(`The contact form is off${admins.length ? "" : ", so nobody can report a diagram"}. It needs MESSAGES_TO and SMTP_URL.`);
  }

  if (problems.length || !storage || !accountBytes) return { problems };
  return {
    problems: null,
    warnings,
    checkLeaks: Boolean(checkLeaks),
    mail: SMTP_URL ? { url: SMTP_URL, from: MAIL_FROM! } : undefined,
    options: {
      database: storage.database,
      backups: storage.keepDays ? { folder: storage.folder, keepDays: storage.keepDays } : undefined,
      accountBytes,
      host,
      port,
      url: parsed?.origin,
      proxies,
      httpsDays,
      secret: AUTH_SECRET || undefined,
      admins,
      github: githubFrom(env),
      blockedDomains: listFrom(env.BLOCKED_EMAIL_DOMAINS),
      operator: OPERATOR || undefined,
      contact: CONTACT || undefined,
      messagesTo: MESSAGES_TO || undefined,
    },
  };
}
