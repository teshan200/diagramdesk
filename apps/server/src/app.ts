import { getConnInfo } from "@hono/node-server/conninfo";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono, type Context, type MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import { stream, streamSSE } from "hono/streaming";
import { createAdmin } from "./admin.ts";
import { ADDRESS_HEADER, type Auth } from "./auth.ts";
import { createConnector } from "./connector.ts";
import { fileNames, zip } from "./download.ts";
import { RateLimit } from "./limits.ts";
import { requestLine } from "./request-log.ts";
import type { Mail, SendMail } from "./mail.ts";
import { again } from "./moderate.ts";
import { MAX_SHEETS, StoreFull, type Access, type Role, type SharedSheet, type SheetStore } from "./store.ts";
import { visitors } from "./visitors.ts";

export const MAX_SOURCE_BYTES = 100 * 1024;
const MAX_NAME = 80;
const MAX_WATCHERS = 100;
const HEARTBEAT = 25_000;
const HOUR = 60 * 60 * 1000;
/** How soon people lose a diagram that the owner's commands took down. */
const OUTSIDE_CHECK = 1000;
const MAX_MESSAGE = 5000;
/** Messages from everyone together, per hour, so nobody can flood the inbox from many addresses. */
const MAX_MESSAGES = 60;

export interface Limits {
  create: number;
  save: number;
  read: number;
  wrongKey: number;
  /** Tool calls one account may make through connected apps. */
  connector: number;
  /** Limits on signing in, signing up and sending mail. */
  auth: boolean;
  /** Messages one address may send with the contact form, per hour. */
  message: number;
  /** Live connections one address may hold open. */
  watch: number;
  /** Times one account may download everything it has, per hour. */
  download: number;
}
export const defaultLimits: Limits = { auth: true, connector: 60, create: 20, download: 10, message: 5, save: 240, read: 600, wrongKey: 30, watch: 40 };

interface Options {
  store: SheetStore;
  auth: Auth;
  /** The site's public address. */
  url: string;
  /** For development and tests: mail that would have been sent, readable by anyone. */
  outbox?: Mail[];
  /** What the privacy page says about this copy. */
  about?: { operator: string | null; contact: string | null; backupDays: number; checksLeaks: boolean };
  /** Where the contact form sends messages. Never shown to visitors. Without it there is no form. */
  messages?: { to: string; send: SendMail };
  /** Bytes left on the disk, for the admin page. */
  freeSpace?: () => number;
  /** The built website. Left out when Vite serves it. */
  site?: string;
  /** The script that shows drawings inside a chat. */
  view?: string;
  limits?: Partial<Limits>;
  /** How many proxies are in front, each adding to X-Forwarded-For. */
  proxies?: number;
  /** How many days browsers insist on HTTPS after a visit. Only used when the address is https://. */
  httpsDays?: number;
  /** Hears one line about each request. */
  log?: (line: string) => void;
}

type News = { event: "sheet"; sheet: SharedSheet } | { event: "removed"; message: string } | { event: "people"; count: number };
interface Watcher {
  user: string | null;
  role: Role;
  hear(news: News): void;
}

// Diagrams come from strangers, so nothing on the page may load or send elsewhere.
const CONTENT_POLICY = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; ");

/** Things this site never uses, so nothing on a page can ask for them. */
const UNUSED = ["camera", "microphone", "geolocation", "payment", "usb"].map((name) => `${name}=()`).join(", ");

const DELETED: News = { event: "removed", message: "This sheet was deleted." };

export function createApp({ store, auth, url, outbox, about, messages, freeSpace, site, view, limits: custom, proxies = 0, httpsDays = 1, log }: Options) {
  const limits = { ...defaultLimits, ...custom };
  const creates = new RateLimit(limits.create);
  const saves = new RateLimit(limits.save);
  const reads = new RateLimit(limits.read);
  const wrongKeys = new RateLimit(limits.wrongKey);
  const downloads = new RateLimit(limits.download, Date.now, HOUR);
  const messagesFrom = new RateLimit(limits.message, Date.now, HOUR);
  const messagesInAll = new RateLimit(Math.max(MAX_MESSAGES, limits.message), Date.now, HOUR);
  const watchers = new Map<string, Set<Watcher>>();
  const connections = new Map<string, number>();

  const tell = (id: string, news: News) => {
    for (const watcher of watchers.get(id) ?? []) watcher.hear(news);
  };
  /** Lets go of anyone whose access to a sheet has just changed. */
  const recheck = (id: string) => {
    for (const watcher of watchers.get(id) ?? []) {
      const access = store.access(id, watcher.user);
      if (!access) watcher.hear(DELETED);
      else if (!access.role && !access.public) {
        watcher.hear({ event: "removed", message: "This sheet is no longer shared with you." });
      } else if (access.role !== watcher.role) {
        watcher.hear({ event: "removed", message: "You can no longer edit this sheet." });
      }
    }
  };
  let outside = store.outsideChanges();
  const outsideCheck = setInterval(() => {
    if (!watchers.size) return;
    const now = store.outsideChanges();
    if (now === outside) return;
    outside = now;
    recheckAll();
  }, OUTSIDE_CHECK);
  outsideCheck.unref();
  const visitor = visitors(proxies);
  const addressOf = (c: Context) => visitor(getConnInfo(c).remote.address, c.req.header("x-forwarded-for"));
  const fail = (c: Context, status: 400 | 401 | 403 | 404 | 413 | 429, error: string) => c.json({ error }, status);
  const tooMany = (c: Context) => {
    c.header("Retry-After", "60");
    return fail(c, 429, "Too many requests. Wait a minute and try again.");
  };
  const notFound = (c: Context) => fail(c, 404, "This sheet does not exist, or has been deleted.");
  const signInFirst = (c: Context) => fail(c, 401, "Sign in first.");

  const userOf = (c: Context) => auth.userId(c.req.raw.headers);

  async function readBody(c: Context) {
    const body: unknown = await c.req.json().catch(() => null);
    const { name, source, revision } = (body ?? {}) as Record<string, unknown>;
    if (typeof name !== "string" || typeof source !== "string") return null;
    return {
      name: name.replace(/\p{Cc}/gu, " ").slice(0, MAX_NAME),
      source: source.replace(/\r\n?/g, "\n"),
      revision: Number.isSafeInteger(revision) ? (revision as number) : 0,
    };
  }
  const isTooLong = (source: string) => Buffer.byteLength(source) > MAX_SOURCE_BYTES;
  const TOO_LONG = "A shared sheet can hold up to 100 KB of code.";

  const app = new Hono();

  if (log) {
    app.use(async (c, next) => {
      const start = performance.now();
      await next();
      // A monitor asks every minute. Only a bad answer is news.
      if (c.req.path === "/api/health" && c.res.ok) return;
      log(requestLine(new Date(), c.req.method, c.req.path, c.res.status, performance.now() - start));
    });
  }
  const insist = url.startsWith("https://") && httpsDays > 0 ? `max-age=${httpsDays * 24 * 60 * 60}` : null;
  app.use(async (c, next) => {
    await next();
    if (insist) c.header("Strict-Transport-Security", insist);
    c.header("Permissions-Policy", UNUSED);
    c.header("Content-Security-Policy", CONTENT_POLICY);
    c.header("Referrer-Policy", "no-referrer");
    c.header("X-Content-Type-Options", "nosniff");
    if (c.req.path.startsWith("/api/")) c.header("Cache-Control", "no-store");
    // View links are for the people who were given them, not for search engines.
    if (/^\/(api|s)\//.test(c.req.path)) c.header("X-Robots-Tag", "noindex");
  });
  app.onError((error, c) => {
    if (error instanceof StoreFull) return c.json({ error: error.message }, error.reason === "account" ? 413 : 507);
    console.error(error);
    return c.json({ error: "The server had a problem. Try again." }, 500);
  });

  const refuseView = (c: Context, user: string | null) =>
    fail(c, user ? 403 : 401, user ? "This sheet is private." : "This sheet is private. Sign in if it was shared with you.");

  const api = new Hono();
  const origin = new URL(url).origin;
  api.use(async (c, next) => {
    // Browsers say which site a request comes from. Only this site may change things.
    const from = c.req.header("origin");
    if (c.req.method !== "GET" && from && from !== origin) return fail(c, 403, "This request came from another site.");
    return next();
  });
  const refuseFlood = (c: Context) => {
    // The rest of the upload is never read, so this connection cannot be used again.
    c.header("Connection", "close");
    return fail(c, 413, TOO_LONG);
  };
  // Escaped text can take more room than the 100 KB it stands for.
  api.use(bodyLimit({ maxSize: 6 * MAX_SOURCE_BYTES, onError: refuseFlood }));

  const within = (limit: RateLimit): MiddlewareHandler => async (c, next) => (limit.allow(addressOf(c)) ? next() : tooMany(c));

  api.get("/health", within(reads), (c) => {
    try {
      store.check();
      return c.json({ ok: true });
    } catch (error) {
      console.error("The database does not answer:", (error as Error).message);
      return c.json({ ok: false }, 503);
    }
  });

  api.get("/options", (c) => c.json(auth.ways));
  api.get("/about", (c) => c.json({ ...(about ?? { operator: null, contact: null, backupDays: 0, checksLeaks: false }), form: Boolean(messages), reports: Boolean(messages) || auth.hasAdmins }));
  if (outbox) api.get("/outbox", (c) => c.json(outbox));

  if (messages || auth.hasAdmins) {
    api.post("/messages", within(reads), async (c) => {
      const body = ((await c.req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
      const text = (key: string) => (typeof body[key] === "string" ? (body[key] as string).trim() : "");
      const message = text("message").replace(/\r\n?/g, "\n");
      const email = text("email");
      const reported = text("diagram");
      const name = text("name").replace(/\p{Cc}/gu, " ").slice(0, MAX_NAME);
      if (!messages && !reported) return fail(c, 404, "There is no contact form here.");
      if (!message) return fail(c, 400, "Write a message first.");
      if (message.length > MAX_MESSAGE) return fail(c, 400, `A message can hold up to ${MAX_MESSAGE} characters.`);
      // Strict, because this goes into a mail header.
      if (email && (email.length > 254 || !/^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[^\s@<>()[\]\\,;:"]+$/.test(email))) {
        return fail(c, 400, "This email address does not look right.");
      }
      if (reported) {
        // The same answer as for opening it, so reports cannot be used to look for private diagrams.
        const access = store.access(reported, await userOf(c));
        if (!access) return notFound(c);
        if (!access.role && !access.public) return fail(c, 403, "This sheet is private now, so there is nothing to report.");
      }
      if (!messagesFrom.allow(addressOf(c)) || !messagesInAll.allow("everyone")) {
        c.header("Retry-After", "3600");
        return fail(c, 429, "Too many messages were sent. Try again in an hour.");
      }
      const kept = Boolean(reported) && auth.hasAdmins;
      if (kept) store.report(reported, message, email);
      if (!messages) return c.json({ ok: true });
      try {
        await messages.send({
          to: messages.to,
          subject: reported ? "Report of a diagram on Diagram Desk" : "Message from the Diagram Desk contact page",
          text: `${reported ? `Someone reported this diagram: ${url}/s/${reported}\nTo take it down${auth.hasAdmins ? `, open ${url}/admin/ or run` : ""}: ${again("hide", reported)}\n\n` : ""}${message}\n\n--\nName: ${name || "not given"}\nEmail: ${email || "not given, so no answer is expected"}\nSent from ${url}/about/`,
          ...(email && { replyTo: email }),
        });
      } catch (error) {
        console.error("A contact message could not be sent:", (error as Error).message);
        // It waits on the admin page.
        if (kept) return c.json({ ok: true });
        return c.json({ error: "Your message could not be sent. Try again later, or use GitHub." }, 502);
      }
      return c.json({ ok: true });
    });
  }

  const toAuth = (c: Context) => {
    const headers = new Headers(c.req.raw.headers);
    headers.set(ADDRESS_HEADER, addressOf(c));
    return auth.handler(new Request(c.req.raw, { headers }));
  };
  api.on(["GET", "POST"], "/auth/*", toAuth);

  api.get("/account", within(reads), async (c) => {
    const facts = await auth.facts(c.req.raw.headers);
    return facts ? c.json(facts) : signInFirst(c);
  });
  /** All diagrams an account owns, in one file. */
  api.get("/download", within(reads), async (c) => {
    const user = await userOf(c);
    if (!user) return signInFirst(c);
    if (!downloads.allow(user)) {
      c.header("Retry-After", "3600");
      return fail(c, 429, "You have downloaded everything several times. Try again in an hour.");
    }
    const owned = store.list(user).filter((sheet) => sheet.role === "owner");
    const nameOf = fileNames(".puml");
    const files = function* () {
      for (const { id, changedAt } of owned) {
        // It may be deleted while the others are still being packed.
        const sheet = store.get(id);
        if (sheet) yield { name: nameOf(sheet.name), text: sheet.source, changedAt };
      }
    };
    c.header("Content-Type", "application/zip");
    c.header("Content-Disposition", 'attachment; filename="diagrams.zip"');
    return stream(c, async (answer) => {
      for await (const piece of zip(files())) {
        if (answer.aborted) return;
        await answer.write(piece);
      }
    });
  });

  api.get("/apps", within(reads), async (c) => {
    const user = await userOf(c);
    return user ? c.json({ apps: auth.connectedApps(user) }) : signInFirst(c);
  });
  api.post("/apps/disconnect", within(saves), async (c) => {
    const user = await userOf(c);
    if (!user) return signInFirst(c);
    const body = (await c.req.json().catch(() => null)) as { id?: unknown } | null;
    if (typeof body?.id !== "string") return fail(c, 400, "Send the id of an app.");
    auth.disconnect(user, body.id);
    return c.json({ ok: true });
  });

  api.get("/sheets", async (c) => {
    if (!reads.allow(addressOf(c))) return tooMany(c);
    const user = await userOf(c);
    if (!user) return signInFirst(c);
    return c.json({ admin: auth.hasAdmins && typeof (await auth.admin(c.req.raw.headers)) !== "string", sheets: store.list(user), storage: { used: store.used(user), limit: store.accountBytes } });
  });

  api.post("/sheets", async (c) => {
    if (!creates.allow(addressOf(c))) return tooMany(c);
    const user = await userOf(c);
    if (!user) return signInFirst(c);
    const body = await readBody(c);
    if (!body) return fail(c, 400, "Send a name and source.");
    if (isTooLong(body.source)) return fail(c, 413, TOO_LONG);
    const sheet = store.create({ user }, body.name, body.source);
    if (!sheet) return fail(c, 403, `An account can hold ${MAX_SHEETS} diagrams. Delete some first.`);
    return c.json({ sheet, access: store.access(sheet.id, user) }, 201);
  });

  api.get("/sheets/:id", async (c) => {
    if (!reads.allow(addressOf(c))) return tooMany(c);
    const id = c.req.param("id");
    const user = await userOf(c);
    const access = store.access(id, user);
    if (!access) return notFound(c);
    if (!access.role && !access.public) return refuseView(c, user);
    return c.json({ sheet: store.get(id), access });
  });

  api.put("/sheets/:id", async (c) => {
    if (!saves.allow(addressOf(c))) return tooMany(c);
    const id = c.req.param("id");
    const user = await userOf(c);
    if (!user) return signInFirst(c);
    const access = store.access(id, user);
    if (!access) return notFound(c);
    if (!access.role) return fail(c, 403, "You can no longer edit this sheet.");
    const body = await readBody(c);
    if (!body) return fail(c, 400, "Send a name, source and revision.");
    if (isTooLong(body.source)) return fail(c, 413, TOO_LONG);
    const result = store.save(id, body.revision, body.name, body.source, { user });
    if (!result) return notFound(c);
    if ("stale" in result) return c.json({ sheet: result.stale }, 409);
    tell(id, { event: "sheet", sheet: result.saved });
    return c.json({ revision: result.saved.revision });
  });

  /**
   * Runs something for people who may edit the sheet. History is only for them,
   * since an old version can hold text that was taken out before sharing.
   */
  const asEditor = async (c: Context, action: (id: string, user: string) => Response) => {
    const id = c.req.param("id")!;
    const user = await userOf(c);
    if (!user) return signInFirst(c);
    const access = store.access(id, user);
    if (!access) return notFound(c);
    if (!access.role) return fail(c, 403, "Only people who can edit this sheet can see its history.");
    return action(id, user);
  };
  const NO_VERSION = "This version is no longer kept.";

  api.get("/sheets/:id/versions", async (c) => {
    if (!reads.allow(addressOf(c))) return tooMany(c);
    return asEditor(c, (id, user) => c.json({ versions: store.versions(id, user) }));
  });

  api.get("/sheets/:id/versions/:number{[0-9]{1,9}}", async (c) => {
    if (!reads.allow(addressOf(c))) return tooMany(c);
    return asEditor(c, (id) => {
      const version = store.version(id, Number(c.req.param("number")));
      return version ? c.json(version) : fail(c, 404, NO_VERSION);
    });
  });

  api.post("/sheets/:id/versions/:number{[0-9]{1,9}}/restore", async (c) => {
    if (!saves.allow(addressOf(c))) return tooMany(c);
    return asEditor(c, (id, user) => {
      const sheet = store.restore(id, Number(c.req.param("number")), { user });
      if (!sheet) return fail(c, 404, NO_VERSION);
      tell(id, { event: "sheet", sheet });
      return c.json({ sheet });
    });
  });

  /** Joining is the only step where an edit key is checked, so guesses are counted here. */
  api.post("/sheets/:id/join", within(saves), async (c) => {
    const address = addressOf(c);
    if (wrongKeys.isSpent(address)) return tooMany(c);
    const id = c.req.param("id")!;
    const user = await userOf(c);
    if (!user) return signInFirst(c);
    if (!store.access(id, user)) return notFound(c);
    const body = (await c.req.json().catch(() => null)) as { key?: unknown } | null;
    const access = store.access(id, user)!;
    if (!access.role) {
      const result = store.join(id, user, typeof body?.key === "string" ? body.key : "");
      if (result === "full") return fail(c, 403, "Too many people can already edit this sheet.");
      if (result === "wrong") {
        wrongKeys.allow(address);
        return fail(c, 403, "This edit link no longer works.");
      }
    }
    return c.json({ sheet: store.get(id), access: store.access(id, user) });
  });

  api.post("/sheets/:id/leave", within(saves), async (c) => {
    const id = c.req.param("id")!;
    const user = await userOf(c);
    if (!user) return signInFirst(c);
    store.leave(id, user);
    recheck(id);
    return c.json({ ok: true });
  });

  /** Runs something only the owner may do. */
  const asOwner = async (c: Context, id: string, action: () => void | Promise<void>) => {
    const user = await userOf(c);
    if (!user) return signInFirst(c);
    const access = store.access(id, user);
    if (!access) return notFound(c);
    if (access.role !== "owner") return fail(c, 403, "Only the owner of this sheet can do that.");
    await action();
    return c.json({ access: store.access(id, user) });
  };

  api.post("/sheets/:id/links", within(saves), async (c) => {
    const id = c.req.param("id")!;
    const body = (await c.req.json().catch(() => null)) as { public?: unknown; edit?: unknown } | null;
    if (typeof body?.public !== "boolean" && typeof body?.edit !== "boolean") {
      return fail(c, 400, "Send public or edit, as true or false.");
    }
    if ((body.public || body.edit) && store.isTakenDown(id)) {
      const access = store.access(id, await userOf(c));
      if (access?.role === "owner") return fail(c, 403, "This sheet was taken down and cannot be shared.");
    }
    return asOwner(c, id, () => {
      if (typeof body.public === "boolean") store.setPublic(id, body.public);
      if (typeof body.edit === "boolean") store.setEditLink(id, body.edit);
      recheck(id);
    });
  });

  api.delete("/sheets/:id", within(saves), (c) => {
    const id = c.req.param("id")!;
    return asOwner(c, id, () => {
      store.remove(id);
      tell(id, DELETED);
    });
  });

  api.get("/sheets/:id/events", async (c) => {
    const address = addressOf(c);
    if (!reads.allow(address)) return tooMany(c);
    const id = c.req.param("id");
    const user = await userOf(c);
    const access: Access | null = store.access(id, user);
    if (!access) return notFound(c);
    if (!access.role && !access.public) return refuseView(c, user);
    const open = connections.get(address) ?? 0;
    if ((watchers.get(id)?.size ?? 0) >= MAX_WATCHERS || open >= limits.watch) return tooMany(c);

    // Proxies that hold back responses would delay every update.
    c.header("X-Accel-Buffering", "no");
    return streamSSE(c, async (stream) => {
      const group = watchers.get(id) ?? new Set<Watcher>();
      let latest: News[] = [];
      let wake = () => {};
      const watcher: Watcher = {
        user,
        role: access.role,
        hear(news) {
          // A slow reader only needs the newest of each kind.
          latest = [...latest.filter((waiting) => waiting.event !== news.event), news];
          wake();
        },
      };
      group.add(watcher);
      watchers.set(id, group);
      connections.set(address, (connections.get(address) ?? 0) + 1);
      const leave = () => {
        if (!group.delete(watcher)) return;
        if (!group.size) watchers.delete(id);
        const left = connections.get(address)! - 1;
        if (left) connections.set(address, left);
        else connections.delete(address);
        tell(id, { event: "people", count: group.size });
        wake();
      };
      stream.onAbort(leave);
      try {
        const sheet = store.get(id);
        watcher.hear(sheet ? { event: "sheet", sheet } : DELETED);
        tell(id, { event: "people", count: group.size });
        while (group.has(watcher) && !stream.aborted) {
          const next = latest.shift();
          if (next) {
            await stream.writeSSE({ event: next.event, data: JSON.stringify(next) });
            if (next.event === "removed") break;
            continue;
          }
          let timer: NodeJS.Timeout | undefined;
          const quiet = await new Promise<boolean>((resolve) => {
            wake = () => resolve(false);
            timer = setTimeout(() => resolve(true), HEARTBEAT);
          });
          clearTimeout(timer);
          if (quiet) await stream.write(": still here\n\n");
        }
      } finally {
        leave();
      }
    });
  });
  const recheckAll = () => {
    for (const id of watchers.keys()) recheck(id);
  };
  if (auth.hasAdmins) {
    api.use("/admin/*", within(reads));
    api.route("/admin", createAdmin({ store, auth, freeSpace, onChange: recheckAll }));
  }
  api.all("*", (c) => fail(c, 404, "There is nothing at this address."));

  app.route("/api", api);

  const connector = createConnector({
    store,
    url,
    view,
    appName: auth.appName,
    callsPerMinute: limits.connector,
    onSaved: (sheet) => tell(sheet.id, { event: "sheet", sheet }),
  });
  const connected = auth.forConnectedApps(connector.fetch);
  // Apps look here first, to learn where to send people to sign in.
  app.get("/.well-known/*", toAuth);
  app.all("/mcp", (c) => {
    c.header("Cache-Control", "no-store");
    if (!reads.allow(addressOf(c))) return tooMany(c);
    return connected(c.req.raw);
  });

  if (site) {
    // Pages name the built files they need, so an old page would ask for files that are gone.
    const checkAgain = (path: string, c: Context) => {
      if (/\.html(?:\.\w+)?$/.test(path)) c.header("Cache-Control", "no-cache");
    };
    app.get("/s/:id", serveStatic({ root: site, precompressed: true, onFound: checkAgain, rewriteRequestPath: () => "/edit/index.html" }));
    app.use(
      serveStatic({
        root: site,
        precompressed: true,
        onFound: (path, c) => {
          checkAgain(path, c);
          // Built files carry a hash of their contents in their name.
          if (/[\\/]assets[\\/]/.test(path)) c.header("Cache-Control", "public, max-age=31536000, immutable");
        },
      }),
    );
  }
  return {
    app,
    /** Tells anyone watching these sheets that they are gone. */
    announceDeleted: (ids: string[]) => ids.forEach((id) => tell(id, DELETED)),
    close: () => {
      clearInterval(outsideCheck);
      return connector.close();
    },
  };
}
