/** The built site and its server, with an empty database, for browser tests. */
import { fileURLToPath } from "node:url";
import { startServer } from "../apps/server/src/server.ts";

await startServer({
  database: ":memory:",
  port: 4173,
  outbox: [],
  site: fileURLToPath(new URL("../apps/web/dist", import.meta.url)),
  // Every test comes from this one computer.
  limits: { auth: false, create: 1000, save: 10_000, read: 10_000, watch: 1000 },
});
