import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { addressGroup, RateLimit } from "../src/limits.ts";
import { diskWatch } from "../src/server.ts";
import { MAX_SHEETS, MAX_VERSIONS, SheetStore } from "../src/store.ts";
import { startWorld, type Person } from "./people.ts";

const running: { close(): Promise<void> }[] = [];
afterEach(async () => {
  await Promise.all(running.splice(0).map((server) => server.close()));
});
async function world(options: Parameters<typeof startWorld>[0] = {}) {
  const made = await startWorld(options);
  running.push(made.server);
  const [ann, bob, stranger] = [await made.member("ann@example.org"), await made.member("bob@example.org"), made.person()];
  const sheet = (await ann.call("POST", "/sheets", { name: "Loan", source: "A -> B" })).json.sheet;
  const path = `/sheets/${sheet.id}`;
  const links = async (change: object) => (await ann.call("POST", `${path}/links`, change)).json.access;
  return { ...made, ann, bob, stranger, sheet, path, links };
}
const change = (revision: number, source = "changed") => ({ name: "Loan", source, revision });

/** Every way to reach a sheet, as status codes. */
async function reach(who: Person, path: string) {
  return {
    read: (await who.call("GET", path)).status,
    save: (await who.call("PUT", path, change(0, `by ${Math.random()}`))).status,
    links: (await who.call("POST", `${path}/links`, { public: true })).status,
    remove: (await who.call("DELETE", path)).status,
  };
}

describe("the contact form", () => {
  const hello = { name: "Ann", email: "ann@example.org", message: "Hello there" };
  async function withForm(options: Parameters<typeof startWorld>[0] = {}) {
    const made = await startWorld({ messagesTo: "owner@example.org", ...options });
    running.push(made.server);
    return { ...made, visitor: made.person() };
  }

  test("sends a message without an account, and answers go to its writer", async () => {
    const { visitor, outbox } = await withForm();
    expect((await visitor.call("POST", "/messages", hello)).status).toBe(200);
    expect(outbox).toMatchObject([{ to: "owner@example.org", replyTo: "ann@example.org" }]);
    expect(outbox[0]!.text).toContain("Hello there");
    expect((await visitor.call("POST", "/messages", { message: "No name" })).status).toBe(200);
    expect(outbox[1]).not.toHaveProperty("replyTo");
  });

  test("never tells visitors where messages go", async () => {
    const { visitor } = await withForm();
    const about = (await visitor.call("GET", "/about")).json;
    expect(about.form).toBe(true);
    expect(JSON.stringify(about)).not.toContain("owner@");
  });

  test("refuses empty and long messages, and addresses that could add mail headers", async () => {
    const { visitor, outbox } = await withForm();
    const bad = ["x", "a@b", "a@example.org, c@example.org", "a@example.org\nBcc: c@example.org", "A <a@example.org>"];
    const bodies = [{}, null, { message: "  " }, { message: 5 }, { message: "a".repeat(5001) }, ...bad.map((email) => ({ ...hello, email }))];
    for (const body of bodies) expect((await visitor.call("POST", "/messages", body)).status).toBe(400);
    expect((await visitor.call("POST", "/messages", hello, { Origin: "https://evil.example" })).status).toBe(403);
    expect(outbox).toEqual([]);
  });

  test("stops a flood, and says so when mail is down", async () => {
    const { visitor, outbox } = await withForm({ limits: { message: 2 } });
    const answers = [];
    for (let i = 0; i < 3; i++) answers.push((await visitor.call("POST", "/messages", hello)).status);
    expect(answers).toEqual([200, 200, 429]);
    expect(outbox).toHaveLength(2);
    const down = await withForm({ outbox: undefined, sendMail: () => Promise.reject(new Error("mail is down")) });
    expect((await down.visitor.call("POST", "/messages", hello)).status).toBe(502);
  });

  test("is left out when there is nowhere to send messages", async () => {
    const { visitor } = await withForm({ messagesTo: undefined });
    expect((await visitor.call("GET", "/about")).json.form).toBe(false);
    expect((await visitor.call("POST", "/messages", hello)).status).toBe(404);
  });
});

describe("who can do what", () => {
  test("a new sheet is private to its owner", async () => {
    const { bob, stranger, ann, path } = await world();
    expect(await reach(stranger, path)).toEqual({ read: 401, save: 401, links: 401, remove: 401 });
    expect(await reach(bob, path)).toEqual({ read: 403, save: 403, links: 403, remove: 403 });
    expect((await stranger.call("GET", `${path}/events`)).status).toBe(401);
    expect((await bob.call("GET", `${path}/events`)).status).toBe(403);
    const mine = (await ann.call("GET", path)).json;
    expect([mine.sheet.source, mine.access]).toEqual(["A -> B", { role: "owner", public: false, editKey: null, takenDown: false }]);
    expect((await stranger.call("POST", "/sheets", { name: "", source: "" })).status).toBe(401);
    expect((await stranger.call("GET", "/sheets")).status).toBe(401);
  });

  test("a public link lets anyone view, and nothing more", async () => {
    const { bob, stranger, path, links } = await world();
    expect((await links({ public: true })).public).toBe(true);
    expect((await stranger.call("GET", path)).json.access).toEqual({ role: null, public: true, editKey: null, takenDown: false });
    expect(await reach(stranger, path)).toEqual({ read: 200, save: 401, links: 401, remove: 401 });
    expect(await reach(bob, path)).toEqual({ read: 200, save: 403, links: 403, remove: 403 });
    await links({ public: false });
    expect((await stranger.call("GET", path)).status).toBe(401);
  });

  test("an edit link needs an account, and lets that account edit", async () => {
    const { bob, stranger, path, links } = await world();
    const { editKey } = await links({ edit: true });
    expect(editKey).toMatch(/^[\w-]{22}$/);
    expect((await stranger.call("POST", `${path}/join`, { key: editKey })).status).toBe(401);
    for (const key of ["", "wrong", editKey.slice(1), null, 5]) {
      expect((await bob.call("POST", `${path}/join`, { key })).status).toBe(403);
    }
    expect((await bob.call("POST", `${path}/join`, { key: editKey })).json.access).toEqual({ role: "editor", public: false, editKey: null, takenDown: false });
    expect(await reach(bob, path)).toEqual({ read: 200, save: 409, links: 403, remove: 403 });
    expect((await bob.call("PUT", path, change(1))).json).toEqual({ revision: 2 });
    expect((await bob.call("GET", "/sheets")).json.sheets).toMatchObject([{ name: "Loan", role: "editor" }]);
  });

  test("replacing or removing the edit link puts earlier guests out", async () => {
    const { bob, path, links } = await world();
    const { editKey } = await links({ edit: true });
    await bob.call("POST", `${path}/join`, { key: editKey });
    const next = (await links({ edit: true })).editKey;
    expect(next).not.toBe(editKey);
    expect((await bob.call("PUT", path, change(1))).status).toBe(403);
    expect((await bob.call("POST", `${path}/join`, { key: editKey })).status).toBe(403);
    await bob.call("POST", `${path}/join`, { key: next });
    await links({ edit: false });
    expect((await bob.call("GET", path)).status).toBe(403);
    expect((await bob.call("POST", `${path}/join`, { key: next })).status).toBe(403);
  });

  test("requests from another website are refused", async () => {
    const { ann, path } = await world();
    const headers = { Origin: "https://evil.example" };
    for (const [method, where, body] of [["PUT", path, change(1)], ["POST", `${path}/links`, { public: true }], ["DELETE", path, undefined], ["POST", "/sheets", { name: "", source: "" }]] as const) {
      expect((await ann.call(method, where, body, headers)).status).toBe(403);
    }
    expect((await ann.call("GET", path)).json).toMatchObject({ sheet: { revision: 1 }, access: { public: false } });
  });

  test("deleting an account deletes its sheets and memberships", async () => {
    const { ann, bob, stranger, path, links, PASSWORD } = await world();
    const { editKey } = await links({ edit: true, public: true });
    await bob.call("POST", `${path}/join`, { key: editKey });
    await bob.call("POST", "/auth/delete-user", { password: PASSWORD });
    expect((await bob.call("GET", "/auth/get-session")).json).toBeNull();
    expect((await stranger.call("GET", path)).status).toBe(200);
    expect((await ann.call("POST", "/auth/delete-user", { password: "wrong password!" })).status).toBe(400);
    expect((await ann.call("POST", "/auth/delete-user", { password: PASSWORD })).status).toBe(200);
    expect((await stranger.call("GET", path)).status).toBe(404);
  });
});

describe("saving", () => {
  test("a change made from an old revision is refused, with the current sheet", async () => {
    const { ann, path } = await world();
    expect((await ann.call("PUT", path, change(1, "one"))).json).toEqual({ revision: 2 });
    const late = await ann.call("PUT", path, change(1, "two"));
    expect([late.status, late.json.sheet.source, late.json.sheet.revision]).toEqual([409, "one", 2]);
    expect((await ann.call("PUT", path, change(2, "one"))).json).toEqual({ revision: 2 });
  });

  test("bad input is refused", async () => {
    const { ann } = await world();
    const post = (body: unknown) => ann.call("POST", "/sheets", body).then(({ status }) => status);
    for (const body of [null, [], "x", { name: 1, source: 2 }, { name: "a" }]) expect(await post(body)).toBe(400);
    expect(await post({ name: "", source: "x".repeat(102_401) })).toBe(413);
    expect(await post({ name: "", source: "é".repeat(60_000) })).toBe(413);
    // This is refused while it is still being sent, which can also look like a dropped line.
    expect(await post({ name: "", source: "x".repeat(700_000) }).catch(() => 413)).toBe(413);
    expect(await post({ name: "", source: "\n".repeat(102_400) })).toBe(201);
    expect((await ann.call("GET", "/sheets/nope")).status).toBe(404);
    expect((await ann.call("GET", "/sheets/' OR 1=1 --")).status).toBe(404);
    expect((await ann.call("POST", "/sheets", { name: "", source: "a\r\nb\rc" })).json.sheet.source).toBe("a\nb\nc");
  });

  test("wrong edit keys run out, also for the right one", async () => {
    const { bob, path, links } = await world({ limits: { wrongKey: 3 } });
    const { editKey } = await links({ edit: true });
    for (let i = 0; i < 3; i++) expect((await bob.call("POST", `${path}/join`, { key: `guess${i}` })).status).toBe(403);
    expect((await bob.call("POST", `${path}/join`, { key: editKey })).status).toBe(429);
  });

  test("answers carry the protective headers", async () => {
    const { stranger } = await world();
    const { headers } = await stranger.call("GET", "/health");
    expect(headers.get("content-security-policy")).toContain("default-src 'self'");
    expect(headers.get("referrer-policy")).toBe("no-referrer");
    expect(headers.get("access-control-allow-origin")).toBeNull();
  });
});

describe("live updates", () => {
  async function watch(who: Person, path: string) {
    const stop = new AbortController();
    const response = await who.send(`/api${path}/events`, { signal: stop.signal });
    const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
    let seen = "";
    const until = async (text: string) => {
      while (!seen.includes(text)) {
        const { value, done } = await reader.read();
        if (done) throw new Error(`ended before ${text}: ${seen}`);
        seen += value;
      }
    };
    return { until, stop, seen: () => seen };
  }

  test("watchers get changes and the head count, and lose access at once", async () => {
    const { ann, bob, stranger, path, links } = await world();
    const { editKey } = await links({ public: true, edit: true });
    await bob.call("POST", `${path}/join`, { key: editKey });
    const [a, b, c] = [await watch(ann, path), await watch(bob, path), await watch(stranger, path)];
    await a.until('"count":3');
    await ann.call("PUT", path, change(1, "news"));
    await Promise.all([a, b, c].map((one) => one.until("news")));
    await links({ edit: false });
    await b.until("You can no longer edit this sheet.");
    await links({ public: false });
    await c.until("no longer shared with you");
    await ann.call("PUT", path, change(2, "secret"));
    await a.until("secret");
    expect(b.seen() + c.seen()).not.toContain("secret");
    await ann.call("DELETE", path);
    await a.until("This sheet was deleted.");
  });

  test("one address cannot hold every connection", async () => {
    const { ann, path } = await world({ limits: { watch: 2 } });
    const open = () => ann.send(`/api${path}/events`);
    const [a, b] = [await open(), await open()];
    expect((await open()).status).toBe(429);
    await a.body!.cancel();
    await expect.poll(async () => (await open()).status).toBe(200);
    await b.body!.cancel();
  });
});

test("an account can only hold so many sheets", () => {
  const store = new SheetStore(":memory:");
  for (let i = 0; i < MAX_SHEETS; i++) store.create({ user: "ann" }, `${i}`, "");
  expect(store.create({ user: "ann" }, "one more", "")).toBeNull();
  expect(store.create({ user: "bob" }, "first", "")).not.toBeNull();
  expect(store.list("ann")).toHaveLength(MAX_SHEETS);
  store.close();
});

describe("room", () => {
  const KB = 1024;
  const text = (kilobytes: number, letter = "x") => letter.repeat(kilobytes * KB);

  test("a full account takes nothing more, by any route, and room comes back", async () => {
    const { ann, bob, path, links } = await world({ accountBytes: 100 * KB });
    const { editKey } = await links({ edit: true });
    await bob.call("POST", `${path}/join`, { key: editKey });
    const storage = async (who: Person) => (await who.call("GET", "/sheets")).json.storage;

    const big = (await ann.call("POST", "/sheets", { name: "Big", source: text(45) })).json.sheet;
    // The code counts twice: as it is now, and as its first version.
    expect((await storage(ann)).used).toBeGreaterThan(90 * KB);
    const before = (await ann.call("GET", path)).json.sheet;

    for (const refused of [
      await ann.call("POST", "/sheets", { name: "More", source: text(6) }),
      await ann.call("PUT", path, change(1, text(6))),
    ]) {
      expect(refused).toMatchObject({ status: 413, json: { error: "Account full. Delete some diagrams" } });
    }
    const byGuest = await bob.call("PUT", path, change(1, text(6)));
    expect(byGuest).toMatchObject({ status: 413, json: { error: "The owner's account is full" } });
    // A refused change leaves nothing behind.
    expect((await ann.call("GET", path)).json.sheet).toEqual(before);
    expect((await ann.call("GET", `${path}/versions`)).json.versions).toHaveLength(1);
    // It is the owner's room, not the guest's.
    expect((await storage(bob)).used).toBe(0);
    expect((await bob.call("POST", "/sheets", { name: "Own", source: text(6) })).status).toBe(201);

    // Small changes still fit, and restoring is a change like any other.
    expect((await ann.call("PUT", path, change(1, text(2)))).status).toBe(200);
    expect((await ann.call("PUT", path, change(2, "small"))).status).toBe(200);
    let last = 200;
    for (let i = 0; i < 9 && last === 200; i++) last = (await ann.call("POST", `${path}/versions/${i % 2 ? 1 : 2}/restore`)).status;
    expect(last).toBe(413);

    expect((await ann.call("DELETE", `/sheets/${big.id}`)).status).toBe(200);
    expect((await ann.call("POST", "/sheets", { name: "More", source: text(6) })).status).toBe(201);
  });

  test("the size kept for each sheet is right after every kind of change", () => {
    const store = new SheetStore(":memory:");
    const real = () =>
      store.db
        .prepare(
          `SELECT coalesce(sum(octet_length(source) + octet_length(name)), 0) + (SELECT coalesce(sum(octet_length(source) + octet_length(name)), 0) FROM versions) AS n FROM sheets`,
        )
        .get()!.n;
    const { id } = store.create({ user: "ann" }, "Näme", "één")!;
    expect(store.used("ann")).toBe(real());
    for (let i = 1; i < 130; i++) store.save(id, i, "Näme", text(i % 20, "é"), { user: "ann", app: "App" });
    expect(store.used("ann")).toBe(real());
    store.restore(id, 1, { user: "ann" });
    expect(store.used("ann")).toBe(real());
    store.remove(id);
    expect(store.used("ann")).toBe(0);
    store.close();
  });

  test("nothing is saved on a nearly full disk, but it can be read and deleted", () => {
    let free = 1e12;
    const watch = diskWatch(".", () => free);
    expect(watch()).toBe(true);
    let hasRoom = true;
    const store = new SheetStore(":memory:", { hasRoom: () => hasRoom });
    const { id } = store.create({ user: "ann" }, "Loan", "A -> B")!;
    hasRoom = false;
    expect(() => store.create({ user: "ann" }, "Loan", "")).toThrow("no room left");
    expect(() => store.save(id, 1, "Loan", "A -> C", { user: "ann" })).toThrow("no room left");
    expect(store.get(id)).toMatchObject({ source: "A -> B" });
    store.remove(id);
    expect(store.get(id)).toBeNull();
    store.close();
    free = 1000;
    expect(diskWatch(".", () => free)()).toBe(false);
  });

  test("lists never touch the code of a sheet", () => {
    const store = new SheetStore(":memory:");
    const [mine, theirs] = [store.create({ user: "ann" }, "Mine", "A -> B")!, store.create({ user: "bob" }, "Theirs", "class A")!];
    store.setEditLink(theirs.id, true);
    store.join(theirs.id, "ann", store.access(theirs.id, "bob")!.editKey!);
    expect(store.list("ann").map(({ id, type, role, hasEditLink }) => [id, type, role, hasEditLink]).toSorted()).toEqual(
      [[mine.id, "sequence", "owner", false], [theirs.id, "class", "editor", true]].toSorted(),
    );
    store.save(mine.id, 1, "Mine", "[*] --> Open", { user: "ann" });
    expect(store.list("ann").find(({ id }) => id === mine.id)!.type).toBe("state");
    const plan = store.db
      .prepare(
        "EXPLAIN QUERY PLAN SELECT id, name, type, changed_at, public, edit_key FROM sheets INDEXED BY sheets_by_owner WHERE owner_id = 'ann'",
      )
      .all();
    expect(String(plan[0]!.detail)).toContain("COVERING INDEX");
    store.close();
  });
});

describe("history", () => {
  const minute = 60_000;
  function book() {
    let now = 0;
    const store = new SheetStore(":memory:", { now: () => now });
    const { id } = store.create({ user: "ann" }, "Loan", "first text here")!;
    const save = (source: string, user = "ann", app?: string) => {
      const result = store.save(id, store.get(id)!.revision, "Loan", source, { user, app });
      expect(result).toHaveProperty("saved");
    };
    const kept = () => store.versions(id, "ann").map(({ number }) => store.version(id, number)!.source).reverse();
    return { store, id, save, kept, wait: (minutes: number) => (now += minutes * minute) };
  }

  test("one stretch of typing is one version, and the first save stays", () => {
    const { save, kept, wait } = book();
    save("first text here a");
    wait(1);
    save("first text here ab");
    expect(kept()).toEqual(["first text here", "first text here ab"]);
    wait(6);
    save("first text here abc");
    expect(kept()).toHaveLength(3);
    // Typing without a pause still leaves a version every ten minutes.
    for (let i = 0; i < 12; i++) {
      wait(1);
      save(`first text here abc${i}`);
    }
    expect(kept()).toHaveLength(4);
  });

  test("a big cut, another person and an app never overwrite the version before", () => {
    const { store, id, save, kept } = book();
    save("first text here, and more");
    save("first");
    save("first by bob", "bob");
    save("first by claude", "ann", "Claude");
    save("first by claude again", "ann", "Claude");
    save("first by ann again now");
    expect(kept()).toEqual([
      "first text here", "first text here, and more", "first", "first by bob", "first by claude", "first by claude again", "first by ann again now",
    ]);
    expect(store.versions(id, "bob").map(({ by, app }) => [by, app]).reverse().slice(2, 5)).toEqual([
      ["owner", null], ["you", null], ["owner", "Claude"],
    ]);
  });

  test("restoring adds a version and loses nothing", () => {
    const { store, id, save, kept } = book();
    save("second text here");
    expect(store.restore(id, 1, { user: "ann" })).toMatchObject({ source: "first text here", revision: 3 });
    save("first text here, changed");
    expect(kept()).toEqual(["first text here", "second text here", "first text here", "first text here, changed"]);
    expect(store.versions(id, "ann")[1]).toMatchObject({ number: 3, restored: 1 });
    expect(store.restore(id, 99, { user: "ann" })).toBeNull();
    expect(store.restore(id, 4, { user: "ann" })).toMatchObject({ revision: 4 });
    expect(kept()).toHaveLength(4);
  });

  test("a flood of changes thins itself out, not the older work", () => {
    const { save, kept, wait } = book();
    for (const day of ["one", "two", "three"]) {
      wait(24 * 60);
      save(`work of day ${day}`);
    }
    wait(24 * 60);
    for (let i = 0; i < 300; i++) save(`flood number ${i}`, "ann", "App");
    expect(kept()).toHaveLength(MAX_VERSIONS);
    expect(kept().slice(0, 4)).toEqual(["first text here", "work of day one", "work of day two", "work of day three"]);
    expect(kept().at(-1)).toBe("flood number 299");
    for (let i = 0; i < 30; i++) save(String(i).padEnd(100_000, "x"), "ann", "App");
    expect(kept().join("").length).toBeLessThanOrEqual(1024 * 1024);
    expect(kept().at(-1)).toMatch(/^29x/);
  });

  test("only people who can edit see it, and they can restore", async () => {
    const { ann, bob, stranger, path, links } = await world();
    const { editKey } = await links({ public: true, edit: true });
    await ann.call("PUT", path, change(1, "A -> C"));
    for (const [who, status] of [[stranger, 401], [bob, 403]] as const) {
      expect((await who.call("GET", path)).status).toBe(200);
      expect((await who.call("GET", `${path}/versions`)).status).toBe(status);
      expect((await who.call("GET", `${path}/versions/1`)).status).toBe(status);
      expect((await who.call("POST", `${path}/versions/1/restore`)).status).toBe(status);
    }
    await bob.call("POST", `${path}/join`, { key: editKey });
    expect((await bob.call("GET", `${path}/versions`)).json.versions).toMatchObject([
      { number: 2, by: "owner" }, { number: 1, by: "owner" },
    ]);
    expect((await bob.call("GET", `${path}/versions/1`)).json).toEqual({ name: "Loan", source: "A -> B" });
    expect((await bob.call("GET", `${path}/versions/9`)).status).toBe(404);
    expect((await bob.call("GET", `${path}/versions/x`)).status).toBe(404);
    expect((await bob.call("POST", `${path}/versions/1/restore`, undefined, { Origin: "https://evil.example" })).status).toBe(403);
    expect((await bob.call("POST", `${path}/versions/1/restore`)).json.sheet).toMatchObject({ source: "A -> B", revision: 3 });
    expect((await ann.call("GET", `${path}/versions`)).json.versions[0]).toMatchObject({ number: 3, by: "editor", restored: 1 });
    expect((await ann.call("DELETE", path)).status).toBe(200);
    expect((await ann.call("GET", `${path}/versions/1`)).status).toBe(404);
  });
});

test("sheets from before accounts keep their view links", () => {
  const folder = mkdtempSync(join(tmpdir(), "diagramdesk-"));
  try {
    const path = join(folder, "old.db");
    const old = new DatabaseSync(path);
    old.exec(`
      CREATE TABLE sheets (id TEXT PRIMARY KEY, key_hash BLOB NOT NULL, name TEXT NOT NULL, source TEXT NOT NULL,
        revision INTEGER NOT NULL, opened_at INTEGER NOT NULL) STRICT;
      CREATE INDEX sheets_opened ON sheets (opened_at);
      INSERT INTO sheets VALUES ('abc', x'00', 'Old', 'A -> B', 4, 1000);`);
    old.close();
    for (let run = 0; run < 2; run++) {
      const store = new SheetStore(path);
      expect(store.get("abc")).toEqual({ id: "abc", name: "Old", source: "A -> B", revision: 4 });
      expect(store.access("abc", null)).toEqual({ role: null, public: true, editKey: null, takenDown: false });
      expect(store.db.prepare("SELECT type, bytes FROM sheets").get()).toEqual({ type: "sequence", bytes: 18 });
      expect(store.versions("abc", "ann")).toMatchObject([{ number: 1, name: "Old", savedAt: 1000, by: null }]);
      store.close();
    }
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test("addresses are grouped, and limits reset each minute", () => {
  expect(addressGroup("::ffff:10.0.0.7")).toBe("10.0.0.7");
  expect(addressGroup("2001:db8:1:2:3:4:5:6")).toBe("2001:db8:1:2");
  expect(addressGroup("2001:db8::1")).toBe("2001:db8:0:0");
  let now = 0;
  const limit = new RateLimit(1, () => now);
  expect([limit.allow("a"), limit.allow("a"), limit.allow("b")]).toEqual([true, false, true]);
  now = 60_000;
  expect(limit.allow("a")).toBe(true);
});
