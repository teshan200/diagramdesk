import { serve } from "@hono/node-server";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import { createServer, type AddressInfo } from "node:net";
import { dirname, join } from "node:path";
import { createApp, defaultLimits, type Limits } from "./app.ts";
import { createAuth, type AuthOptions } from "./auth.ts";
import { backUpDaily, type BackupOptions } from "./backup.ts";
import type { Mail } from "./mail.ts";
import { SheetStore } from "./store.ts";

export interface ServerOptions extends Partial<Pick<AuthOptions, "sendMail" | "github" | "blockedDomains" | "secret" | "fetchAppDetails">> {
  /** Where accounts and sheets are kept, or ":memory:". */
  database: string;
  port: number;
  /** Only this computer can connect, unless you set another host. */
  host?: string;
  /** The address people type. Sign-in links in mail point here. */
  url?: string;
  site?: string;
  /** The built script that shows drawings inside a chat. */
  view?: string;
  limits?: Partial<Limits>;
  trustProxy?: boolean;
  /** Copies the database once a day. */
  backups?: BackupOptions;
  /** Who runs this copy, and how to reach them. Shown on the privacy page. */
  operator?: string;
  contact?: string;
  /** Where the contact form sends messages. Kept private. The form needs sendMail too. */
  messagesTo?: string;
  /** For development and tests: keeps mail here instead of sending it. */
  outbox?: Mail[];
}

const HOUR = 60 * 60 * 1000;

/** Signs cookies. Made once and kept beside the database, unless one is given. */
function keepSecret(database: string): string {
  if (database === ":memory:") return randomBytes(32).toString("base64url");
  const path = join(dirname(database), "auth-secret");
  if (!existsSync(path)) writeFileSync(path, randomBytes(32).toString("base64url"), { mode: 0o600 });
  return readFileSync(path, "utf8").trim();
}

function freePort(host: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, host, () => {
      const { port } = probe.address() as AddressInfo;
      probe.close(() => resolve(port));
    });
  });
}

export async function startServer(options: ServerOptions) {
  const { database, host = "127.0.0.1", limits, outbox, github, blockedDomains, site, view, trustProxy, backups, operator, contact, messagesTo } = options;
  const sendMail = outbox ? async (mail: Mail) => void outbox.push(mail) : options.sendMail;
  const port = options.port || (await freePort(host));
  const url = (options.url ?? `http://localhost:${port}`).replace(/\/+$/, "");
  if (database !== ":memory:") mkdirSync(dirname(database), { recursive: true });
  const store = new SheetStore(database);
  const auth = await createAuth({
    db: store.db,
    url,
    secret: options.secret ?? keepSecret(database),
    sendMail,
    github,
    blockedDomains,
    fetchAppDetails: options.fetchAppDetails,
    limited: limits?.auth ?? defaultLimits.auth,
    onUserDeleted: (id) => announceDeleted(store.removeUser(id)),
  });
  const { app, announceDeleted, close: closeApp } = createApp({
    store,
    auth,
    url,
    outbox,
    about: { operator: operator ?? null, contact: contact ?? null, backupDays: backups?.keepDays ?? 0 },
    messages: messagesTo && sendMail ? { to: messagesTo, send: sendMail } : undefined,
    site,
    view: view && existsSync(view) ? readFileSync(view, "utf8") : undefined,
    limits,
    trustProxy,
  });
  const server = await new Promise<Server>((resolve, reject) => {
    const starting = serve({ fetch: app.fetch, port, hostname: host }, () => resolve(starting)) as Server;
    starting.once("error", reject);
  });
  // Checked every hour, so a server that was off at midnight still gets its daily backup.
  let upkeep = Promise.resolve();
  const keepUp = () => {
    upkeep = upkeep
      .then(async () => {
        auth.tidy();
        if (backups) await backUpDaily(store.db, database, backups);
      })
      .catch((error) => console.error("Daily upkeep failed:", error));
  };
  keepUp();
  const timer = setInterval(keepUp, HOUR);
  timer.unref();
  return {
    port,
    url,
    /** For tests. */
    db: store.db,
    tidy: auth.tidy,
    async close() {
      const closed = new Promise((resolve) => server.close(resolve));
      server.closeAllConnections();
      await closed;
      await closeApp();
      clearInterval(timer);
      await upkeep;
      store.close();
    },
  };
}
