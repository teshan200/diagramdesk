/** Runs the website with live reload, and the server that shared sheets need. */
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { startServer } from "../apps/server/src/server.ts";
import { githubFrom, listFrom } from "../apps/server/src/settings.ts";

const fromRoot = (path: string) => fileURLToPath(new URL(`../${path}`, import.meta.url));

// Mail is not sent while developing. It waits at /api/outbox instead.
const api = await startServer({
  database: fromRoot("data/dev.db"),
  port: 0,
  url: "http://localhost:5173",
  outbox: [],
  github: githubFrom(process.env),
  blockedDomains: listFrom(process.env.BLOCKED_EMAIL_DOMAINS),
});
const site = await createServer({
  root: fromRoot("apps/web"),
  server: { port: 5173, strictPort: true, proxy: { "/api": `http://127.0.0.1:${api.port}` } },
});
await site.listen();
site.printUrls();
