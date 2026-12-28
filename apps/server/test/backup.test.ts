import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { backUpDaily, backUpNow, listBackups, restoreBackup } from "../src/backup.ts";
import { allow, PETS, start, use } from "./chat-app.ts";
import { startWorld } from "./people.ts";

let home: string;
beforeEach(() => void (home = mkdtempSync(join(tmpdir(), "diagramdesk-"))));
afterEach(() => rmSync(home, { recursive: true, force: true }));
const paths = () => ({ database: join(home, "sheets.db"), folder: join(home, "backups") });
const DAY = 24 * 60 * 60 * 1000;

test("a backup made while the server runs brings everything back", async () => {
  const { database, folder } = paths();
  const world = await startWorld({ database, backups: { folder, keepDays: 14 } });
  const ann = await world.member("ann@example.org");
  const { sheet } = (await ann.call("POST", "/sheets", { name: "Kept", source: "A -> B" })).json;
  const name = await backUpNow(database, folder);
  await ann.call("PUT", `/sheets/${sheet.id}`, { name: "Kept", source: "ruined", revision: 1 });
  expect(() => restoreBackup(database, folder, name)).toThrow("Stop the server first");
  expect((await ann.call("GET", `/sheets/${sheet.id}`)).json.sheet.source).toBe("ruined");
  await world.server.close();

  const replaced = restoreBackup(database, folder, name)!;
  const again = await startWorld({ database });
  const who = again.person();
  const signIn = { email: "ann@example.org", password: world.PASSWORD };
  expect((await who.call("POST", "/auth/sign-in/email", signIn)).status).toBe(200);
  expect((await who.call("GET", `/sheets/${sheet.id}`)).json.sheet).toMatchObject({ source: "A -> B", revision: 1 });
  await again.server.close();
  // Changing your mind works too.
  restoreBackup(database, folder, replaced);
  const third = await startWorld({ database });
  expect(third.server.db.prepare("SELECT source FROM sheets").get()).toEqual({ source: "ruined" });
  await third.server.close();
});

test("there is one backup a day, and old ones go", async () => {
  const { database, folder } = paths();
  const { server } = await startWorld({ database });
  const start = Date.UTC(2026, 0, 1, 12);
  for (let i = 0; i < 6; i++) await backUpDaily(server.db, database, { folder, keepDays: 3 }, start + (i * DAY) / 2);
  expect(listBackups(folder)).toEqual(["sheets-2026-01-04.db", "sheets-2026-01-03.db", "sheets-2026-01-02.db", "sheets-2026-01-01.db"]);
  const later = await backUpNow(database, folder, start + 3 * DAY);
  expect(listBackups(folder).slice(0, 2)).toEqual([later, "sheets-2026-01-04.db"]);
  writeFileSync(join(folder, "notes.txt"), "mine");
  await backUpDaily(server.db, database, { folder, keepDays: 3 }, start + 10 * DAY);
  expect(readdirSync(folder).sort()).toEqual(["auth-secret", "notes.txt", "sheets-2026-01-11.db"]);
  expect(readFileSync(join(folder, "auth-secret"), "utf8")).toBe(readFileSync(join(home, "auth-secret"), "utf8"));
  await server.close();
});

test("a damaged or foreign file is never put in place", async () => {
  const { database, folder } = paths();
  const { server } = await startWorld({ database, backups: { folder, keepDays: 14 } });
  await server.close();
  const before = readFileSync(database);
  writeFileSync(join(folder, "sheets-2020-01-01.db"), "not a database".repeat(1000));
  for (const name of ["sheets-2020-01-01.db", "sheets-2021-01-01.db", "../sheets.db", "auth-secret"]) {
    expect(() => restoreBackup(database, folder, name), name).toThrow();
  }
  expect(readFileSync(database).equals(before)).toBe(true);
  expect(existsSync(`${database}.part`)).toBe(false);
});

test("deleting an account leaves nothing that points to its owner", async () => {
  const world = await start();
  const [ann, bob] = [await world.member("ann@example.org"), await world.member("bob@example.org")];
  const { client } = await allow(world, ann);
  await use(client, "create_diagram", { name: "Pets", code: PETS });
  const { sheet } = (await bob.call("POST", "/sheets", { name: "Bob's", source: "x" })).json;
  const { editKey } = (await bob.call("POST", `/sheets/${sheet.id}/links`, { edit: true })).json.access;
  await ann.call("POST", `/sheets/${sheet.id}/join`, { key: editKey });
  await ann.call("PUT", `/sheets/${sheet.id}`, { name: "Bob's", source: "by ann", revision: 1 });
  const { db } = world.server;
  const id = db.prepare(`SELECT id FROM "user" WHERE email = 'ann@example.org'`).get()!.id as string;
  const traces = () =>
    db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().flatMap(({ name }) => {
      const text = JSON.stringify(db.prepare(`SELECT * FROM "${name}"`).all());
      return text.includes(id) || text.includes("ann@example.org") ? [name] : [];
    });
  expect(traces()).toEqual(expect.arrayContaining(["user", "session", "sheets", "versions", "editors", "oauthConsent"]));
  expect((await ann.call("POST", "/auth/delete-user", { password: world.PASSWORD })).status).toBe(200);
  expect(traces()).toEqual([]);
  expect((await bob.call("GET", `/sheets/${sheet.id}`)).json.sheet.source).toBe("by ann");
});
