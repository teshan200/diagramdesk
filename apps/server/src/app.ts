import { getConnInfo } from "@hono/node-server/conninfo";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { streamSSE } from "hono/streaming";
import { addressGroup, RateLimit } from "./limits.ts";
import type { SharedSheet, SheetStore } from "./store.ts";

export const MAX_SOURCE_BYTES = 100 * 1024;
const MAX_NAME = 80;
const MAX_WATCHERS = 100;
const HEARTBEAT = 25_000;

export interface Limits {
  create: number;
  save: number;
  read: number;
  wrongKey: number;
  /** Live connections one address may hold open. */
  watch: number;
}
const defaultLimits: Limits = { create: 10, save: 240, read: 600, wrongKey: 30, watch: 40 };

interface Options {
  store: SheetStore;
  /** The built website. Left out when Vite serves it. */
  site?: string;
  limits?: Partial<Limits>;
  /** Only when a proxy in front sets X-Forwarded-For. */
  trustProxy?: boolean;
}

type News = { event: "sheet"; sheet: SharedSheet } | { event: "removed" } | { event: "people"; count: number };
type Watcher = (news: News) => void;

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

export function createApp({ store, site, limits: custom, trustProxy = false }: Options) {
  const limits = { ...defaultLimits, ...custom };
  const creates = new RateLimit(limits.create);
  const saves = new RateLimit(limits.save);
  const reads = new RateLimit(limits.read);
  const wrongKeys = new RateLimit(limits.wrongKey);
  const watchers = new Map<string, Set<Watcher>>();
  const connections = new Map<string, number>();

  const tell = (id: string, news: News) => {
    for (const watcher of watchers.get(id) ?? []) watcher(news);
  };
  const addressOf = (c: Context) => {
    const forwarded = trustProxy ? c.req.header("x-forwarded-for")?.split(",").at(-1)?.trim() : undefined;
    return addressGroup(forwarded || getConnInfo(c).remote.address || "unknown");
  };
  const fail = (c: Context, status: 400 | 403 | 404 | 413 | 429, error: string) => c.json({ error }, status);
  const tooMany = (c: Context) => {
    c.header("Retry-After", "60");
    return fail(c, 429, "Too many requests. Wait a minute and try again.");
  };
  const notFound = (c: Context) => fail(c, 404, "This sheet does not exist, or is no longer shared.");

  /** Checks the edit key. Returns the refusal to send, or null when it fits. */
  const refuseKey = (c: Context, id: string) => {
    const address = addressOf(c);
    if (wrongKeys.isSpent(address)) return tooMany(c);
    const key = /^Bearer (.+)$/.exec(c.req.header("authorization") ?? "")?.[1];
    if (key && store.canEdit(id, key)) return null;
    wrongKeys.allow(address);
    return fail(c, 403, "This edit link no longer works.");
  };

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

  app.use(async (c, next) => {
    await next();
    c.header("Content-Security-Policy", CONTENT_POLICY);
    c.header("Referrer-Policy", "no-referrer");
    c.header("X-Content-Type-Options", "nosniff");
    if (c.req.path.startsWith("/api/")) c.header("Cache-Control", "no-store");
    // View links are for the people who were given them, not for search engines.
    if (/^\/(api|s)\//.test(c.req.path)) c.header("X-Robots-Tag", "noindex");
  });
  app.onError((error, c) => {
    console.error(error);
    return c.json({ error: "The server had a problem. Try again." }, 500);
  });

  const api = new Hono();
  const refuseFlood = (c: Context) => {
    // The rest of the upload is never read, so this connection cannot be used again.
    c.header("Connection", "close");
    return fail(c, 413, TOO_LONG);
  };
  // Escaped text can take more room than the 100 KB it stands for.
  api.use(bodyLimit({ maxSize: 6 * MAX_SOURCE_BYTES, onError: refuseFlood }));

  api.get("/health", (c) => c.json({ ok: true }));

  api.post("/sheets", async (c) => {
    if (!creates.allow(addressOf(c))) return tooMany(c);
    const body = await readBody(c);
    if (!body) return fail(c, 400, "Send a name and source.");
    if (isTooLong(body.source)) return fail(c, 413, TOO_LONG);
    return c.json(store.create(body.name, body.source), 201);
  });

  api.get("/sheets/:id", (c) => {
    if (!reads.allow(addressOf(c))) return tooMany(c);
    const sheet = store.get(c.req.param("id"));
    if (!sheet) return notFound(c);
    store.markOpened(sheet.id);
    const canEdit = c.req.header("authorization") !== undefined && refuseKey(c, sheet.id) === null;
    return c.json({ sheet, canEdit });
  });

  api.put("/sheets/:id", async (c) => {
    if (!saves.allow(addressOf(c))) return tooMany(c);
    const id = c.req.param("id");
    if (!store.get(id)) return notFound(c);
    const refusal = refuseKey(c, id);
    if (refusal) return refusal;
    const body = await readBody(c);
    if (!body) return fail(c, 400, "Send a name, source and revision.");
    if (isTooLong(body.source)) return fail(c, 413, TOO_LONG);
    const result = store.save(id, body.revision, body.name, body.source);
    if (!result) return notFound(c);
    if ("stale" in result) return c.json({ sheet: result.stale }, 409);
    tell(id, { event: "sheet", sheet: result.saved });
    return c.json({ revision: result.saved.revision });
  });

  api.post("/sheets/:id/key", (c) => {
    const id = c.req.param("id");
    if (!store.get(id)) return notFound(c);
    return refuseKey(c, id) ?? c.json({ key: store.replaceKey(id) });
  });

  api.delete("/sheets/:id", (c) => {
    const id = c.req.param("id");
    if (!store.get(id)) return notFound(c);
    const refusal = refuseKey(c, id);
    if (refusal) return refusal;
    store.remove(id);
    tell(id, { event: "removed" });
    return c.json({ ok: true });
  });

  api.get("/sheets/:id/events", (c) => {
    const address = addressOf(c);
    if (!reads.allow(address)) return tooMany(c);
    const id = c.req.param("id");
    if (!store.get(id)) return notFound(c);
    const open = connections.get(address) ?? 0;
    if ((watchers.get(id)?.size ?? 0) >= MAX_WATCHERS || open >= limits.watch) return tooMany(c);

    // Proxies that hold back responses would delay every update.
    c.header("X-Accel-Buffering", "no");
    return streamSSE(c, async (stream) => {
      const group = watchers.get(id) ?? new Set<Watcher>();
      let latest: News[] = [];
      let wake = () => {};
      const watcher: Watcher = (news) => {
        // A slow reader only needs the newest of each kind.
        latest = [...latest.filter((waiting) => waiting.event !== news.event), news];
        wake();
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
        watcher(sheet ? { event: "sheet", sheet } : { event: "removed" });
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
  api.all("*", (c) => fail(c, 404, "There is nothing at this address."));

  app.route("/api", api);
  if (site) {
    app.get("/s/:id", serveStatic({ root: site, rewriteRequestPath: () => "/edit/index.html" }));
    app.use(
      serveStatic({
        root: site,
        onFound: (path, c) => {
          // Built files carry a hash of their contents in their name.
          if (/[\\/]assets[\\/]/.test(path)) c.header("Cache-Control", "public, max-age=31536000, immutable");
        },
      }),
    );
  }
  return app;
}
