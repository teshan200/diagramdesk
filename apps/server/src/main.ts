import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { startServer } from "./server.ts";

const fromRoot = (path: string) => fileURLToPath(new URL(`../../../${path}`, import.meta.url));

const site = fromRoot("apps/web/dist");
if (!existsSync(site)) {
  console.error("The website is not built yet. Run: npm run build");
  process.exit(1);
}
const { DATABASE, HOST, PORT, TRUST_PROXY } = process.env;
const server = await startServer({
  database: DATABASE ?? fromRoot("data/sheets.db"),
  host: HOST,
  port: Number(PORT ?? 8080),
  site,
  trustProxy: TRUST_PROXY === "1",
});
console.log(`Diagram Desk is at http://localhost:${server.port}`);
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => void server.close().then(() => process.exit(0)));
}
