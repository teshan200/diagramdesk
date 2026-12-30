/** Runs the website with live reload, and the server that shared sheets need. */
import { fileURLToPath } from "node:url";
import { build, createServer } from "vite";
import { leakCheck } from "../apps/server/src/leaked.ts";
import { startServer } from "../apps/server/src/server.ts";
import { githubFrom, isOn, listFrom } from "../apps/server/src/settings.ts";

const fromRoot = (path: string) => fileURLToPath(new URL(`../${path}`, import.meta.url));

await build({ configFile: fromRoot("apps/web/vite.view.config.ts"), logLevel: "warn" });

// Mail is not sent while developing. It waits at /api/outbox instead.
const api = await startServer({
  database: fromRoot("data/dev.db"),
  port: 0,
  url: "http://localhost:5173",
  outbox: [],
  isLeaked: isOn(process.env.CHECK_LEAKED_PASSWORDS) === false ? undefined : leakCheck(),
  // Sign up with this address to see the admin page while developing.
  admins: listFrom(process.env.ADMIN_EMAILS || "admin@example.org"),
  operator: process.env.OPERATOR || undefined,
  contact: process.env.CONTACT || undefined,
  messagesTo: "owner@example.org",
  view: fromRoot("apps/server/dist/view.js"),
  github: githubFrom(process.env),
  blockedDomains: listFrom(process.env.BLOCKED_EMAIL_DOMAINS),
});
const site = await createServer({
  root: fromRoot("apps/web"),
  server: { port: 5173, strictPort: true, proxy: Object.fromEntries(["/api", "/mcp", "/.well-known"].map((path) => [path, `http://127.0.0.1:${api.port}`])) },
});
await site.listen();
site.printUrls();
