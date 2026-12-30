import { existsSync } from "node:fs";
import { backUpNow, listBackups, restoreBackup } from "./backup.ts";
import { storageFrom } from "./settings.ts";

const { database, folder } = storageFrom(process.env);
const [command, name] = process.argv.slice(2);

try {
  if (command === "backup") {
    if (!existsSync(database)) throw new Error(`There is no database at ${database}.`);
    console.log(`Saved ${await backUpNow(database, folder)} in ${folder}`);
  } else if (name) {
    const replaced = restoreBackup(database, folder, name);
    console.log(`Restored ${name}.`);
    if (replaced) console.log(`The database it replaced is kept as ${replaced}.`);
    console.log("Accounts and diagrams deleted since that backup are back. Delete them again if their owners asked for it, and repeat what was taken down or blocked since.");
  } else {
    const names = listBackups(folder);
    console.log(names.length ? `Backups in ${folder}, newest first:\n${names.join("\n")}` : `No backups in ${folder}`);
    if (names.length) console.log("\nStop the server, then run: npm run restore -- <name>");
  }
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
}
