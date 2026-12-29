import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { smtp } from "./mail.ts";
import { startServer } from "./server.ts";
import { accountBytesFrom, githubFrom, listFrom, storageFrom } from "./settings.ts";

const fromRoot = (path: string) => fileURLToPath(new URL(`../../../${path}`, import.meta.url));

const site = fromRoot("apps/web/dist");
if (!existsSync(site)) {
  console.error("The website is not built yet. Run: npm run build");
  process.exit(1);
}
const { AUTH_SECRET, BLOCKED_EMAIL_DOMAINS, CONTACT, HOST, MAIL_FROM, MESSAGES_TO, OPERATOR, PORT, PUBLIC_URL, SMTP_URL, TRUST_PROXY } = process.env;
if (SMTP_URL && !MAIL_FROM) {
  console.error("SMTP_URL is set, so MAIL_FROM is needed too.");
  process.exit(1);
}
const github = githubFrom(process.env);
const { database, folder, keepDays } = storageFrom(process.env);
const server = await startServer({
  database,
  accountBytes: accountBytesFrom(process.env),
  backups: keepDays ? { folder, keepDays } : undefined,
  operator: OPERATOR || undefined,
  contact: CONTACT || undefined,
  messagesTo: MESSAGES_TO || undefined,
  host: HOST || undefined,
  port: Number(PORT || 8080),
  url: PUBLIC_URL || undefined,
  secret: AUTH_SECRET || undefined,
  sendMail: SMTP_URL ? smtp(SMTP_URL, MAIL_FROM!) : undefined,
  github,
  blockedDomains: listFrom(BLOCKED_EMAIL_DOMAINS),
  site,
  view: fromRoot("apps/server/dist/view.js"),
  trustProxy: TRUST_PROXY === "1",
});
console.log(`Diagram Desk is at ${server.url}`);
if (!SMTP_URL) console.warn("Email sign-in is off, because SMTP_URL is not set.");
if (!keepDays) console.warn("Backups are off, because BACKUP_DAYS is 0.");
if (!CONTACT) console.warn("The privacy page cannot say who to ask, because CONTACT is not set.");
if (!MESSAGES_TO || !SMTP_URL) console.warn("The contact form is off. It needs MESSAGES_TO and SMTP_URL.");
if (!github) console.warn("GitHub sign-in is off, because GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET are not set.");
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => void server.close().then(() => process.exit(0)));
}
