import { serve } from "@hono/node-server";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statfsSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import { createServer, type AddressInfo } from "node:net";
import { dirname, join } from "node:path";
import { createApp, defaultLimits, type Limits } from "./app.ts";
import { createAuth, type AuthOptions } from "./auth.ts";
import { backUpDaily, type BackupOptions } from "./backup.ts";
import type { Mail } from "./mail.ts";
import { SheetStore } from "./store.ts";

export interface ServerOptions extends Partial<Pick<AuthOptions, "sendMail" | "admins" | "github" | "blockedDomains" | "secret" | "isLeaked" | "fetchAppDetails">> {
  /** Where accounts and sheets are kept, or ":memory:". */
  database: string;
  /** Room for one account's sheets, with their history. */
  accountBytes?: number;
  port: number;
  /** Only this computer can connect, unless you set another host. */
  host?: string;
  /** The address people type. Sign-in links in mail point here. */
  url?: string;
  site?: string;
  /** The built script that shows drawings inside a chat. */
  view?: string;
  limits?: Partial<Limits>;
  /** How many proxies are in front of this server. */
  proxies?: number;
  /** How many days browsers insist on HTTPS after a visit. */
  httpsDays?: number;
  /** Hears one line about each request. */
  log?: (line: string) => void;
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
/** Kept free, so that sign-in and the database itself keep working on a full disk. */
const DISK_RESERVE = 500 * 1024 * 1024;

function freeSpace(folder: string) {
  const { bavail, bsize } = statfsSync(folder);
  return bavail * bsize;
}

/** Looks at the disk at most every ten seconds. */
export function diskWatch(folder: string, free = () => freeSpace(folder)) {
  let checked = -Infinity;
  let hasRoom = true;
  return () => {
    if (performance.now() - checked > 10_000) {
      checked = performance.now();
      const had = hasRoom;
      hasRoom = free() > DISK_RESERVE;
      if (had && !hasRoom) console.error("The disk is nearly full. Nothing new is saved until there is room.");
    }
    return hasRoom;
  };
}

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
  const { database, host = "127.0.0.1", limits, outbox, github, blockedDomains, site, view, proxies, backups, operator, contact, messagesTo } = options;
  const sendMail = outbox ? async (mail: Mail) => void outbox.push(mail) : options.sendMail;
  const port = options.port || (await freePort(host));
  const url = (options.url ?? `http://localhost:${port}`).replace(/\/+$/, "");
  if (database !== ":memory:") mkdirSync(dirname(database), { recursive: true });
  const store = new SheetStore(database, {
    accountBytes: options.accountBytes,
    hasRoom: database === ":memory:" ? undefined : diskWatch(dirname(database)),
  });
  const auth = await createAuth({
    db: store.db,
    url,
    secret: options.secret ?? keepSecret(database),
    sendMail,
    github,
    blockedDomains,
    admins: options.admins,
    isLeaked: options.isLeaked,
    fetchAppDetails: options.fetchAppDetails,
    limited: limits?.auth ?? defaultLimits.auth,
    isBlocked: (id) => store.isBlocked(id),
    onUserDeleted: (id) => announceDeleted(store.removeUser(id)),
  });
  const { app, announceDeleted, close: closeApp } = createApp({
    store,
    auth,
    url,
    outbox,
    about: { operator: operator ?? null, contact: contact ?? null, backupDays: backups?.keepDays ?? 0, checksLeaks: Boolean(options.isLeaked) },
    messages: messagesTo && sendMail ? { to: messagesTo, send: sendMail } : undefined,
    freeSpace: database === ":memory:" ? undefined : () => freeSpace(dirname(database)),
    site,
    view: view && existsSync(view) ? readFileSync(view, "utf8") : undefined,
    limits,
    proxies,
    httpsDays: options.httpsDays,
    log: options.log,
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
        store.dropOldNotes();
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
      await auth.finishMail();
      clearInterval(timer);
      await upkeep;
      store.close();
    },
  };
}
