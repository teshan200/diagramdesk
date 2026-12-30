/** The built site and its server, with an empty database, for browser tests. */
import { fileURLToPath } from "node:url";
import { startServer } from "../apps/server/src/server.ts";

await startServer({
  database: ":memory:",
  port: 4173,
  outbox: [],
  admins: ["admin@example.org"],
  operator: "Test Operator",
  contact: "privacy@example.org",
  messagesTo: "owner@example.org",
  view: fileURLToPath(new URL("../apps/server/dist/view.js", import.meta.url)),
  isLeaked: async (password) => password === "a leaked password",
  // Stands in for the page where a chat app describes itself.
  fetchAppDetails: async (input) =>
    Response.json({
      client_id: input instanceof Request ? input.url : String(input),
      client_name: "Test Assistant",
      redirect_uris: ["https://assistant.example/callback"],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    }),
  site: fileURLToPath(new URL("../apps/web/dist", import.meta.url)),
  // Every test comes from this one computer.
  limits: { auth: false, connector: 1000, create: 1000, message: 1000, save: 10_000, read: 10_000, watch: 1000 },
});
