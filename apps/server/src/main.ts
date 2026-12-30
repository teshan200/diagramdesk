import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { leakCheck } from "./leaked.ts";
import { smtp } from "./mail.ts";
import { startServer } from "./server.ts";
import { readSettings } from "./settings.ts";

const fromRoot = (path: string) => fileURLToPath(new URL(`../../../${path}`, import.meta.url));

const site = fromRoot("apps/web/dist");
if (!existsSync(site)) {
  console.error("The website is not built yet. Run: npm run build");
  process.exit(1);
}
const settings = readSettings(process.env);
if (settings.problems) {
  console.error(["Diagram Desk did not start. Fix these settings first:", ...settings.problems].join("\n- "));
  process.exit(1);
}
const { checkLeaks, mail, options, warnings } = settings;
const server = await startServer({
  ...options,
  sendMail: mail && smtp(mail.url, mail.from),
  isLeaked: checkLeaks ? leakCheck() : undefined,
  site,
  log: console.log,
  view: fromRoot("apps/server/dist/view.js"),
});
console.log(`Diagram Desk is at ${server.url}`);
for (const warning of warnings) console.warn(warning);
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => void server.close().then(() => process.exit(0)));
}
