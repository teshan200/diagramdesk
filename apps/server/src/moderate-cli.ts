import { existsSync } from "node:fs";
import { HELP, moderate } from "./moderate.ts";
import { storageFrom } from "./settings.ts";
import { SheetStore } from "./store.ts";

const args = process.argv.slice(2);
try {
  const { database } = storageFrom(process.env);
  if (!args.length || args[0] === "help") console.log(HELP);
  else if (!existsSync(database)) throw new Error(`There is no database at ${database}.`);
  else {
    const store = new SheetStore(database);
    try {
      console.log(moderate(store, args));
    } finally {
      store.close();
    }
  }
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
}
