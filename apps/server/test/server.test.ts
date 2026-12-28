import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { addressGroup, RateLimit } from "../src/limits.ts";
import { MAX_SHEETS, SheetStore } from "../src/store.ts";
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

describe("who can do what", () => {
  test("a new sheet is private to its owner", async () => {
    const { bob, stranger, ann, path } = await world();
    expect(await reach(stranger, path)).toEqual({ read: 401, save: 401, links: 401, remove: 401 });
    expect(await reach(bob, path)).toEqual({ read: 403, save: 403, links: 403, remove: 403 });
    expect((await stranger.call("GET", `${path}/events`)).status).toBe(401);
    expect((await bob.call("GET", `${path}/events`)).status).toBe(403);
    const mine = (await ann.call("GET", path)).json;
    expect([mine.sheet.source, mine.access]).toEqual(["A -> B", { role: "owner", public: false, editKey: null }]);
    expect((await stranger.call("POST", "/sheets", { name: "", source: "" })).status).toBe(401);
    expect((await stranger.call("GET", "/sheets")).status).toBe(401);
  });

  test("a public link lets anyone view, and nothing more", async () => {
    const { bob, stranger, path, links } = await world();
    expect((await links({ public: true })).public).toBe(true);
    expect((await stranger.call("GET", path)).json.access).toEqual({ role: null, public: true, editKey: null });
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
    expect((await bob.call("POST", `${path}/join`, { key: editKey })).json.access).toEqual({ role: "editor", public: false, editKey: null });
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
  for (let i = 0; i < MAX_SHEETS; i++) store.create("ann", `${i}`, "");
  expect(store.create("ann", "one more", "")).toBeNull();
  expect(store.create("bob", "first", "")).not.toBeNull();
  expect(store.list("ann")).toHaveLength(MAX_SHEETS);
  store.close();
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
      expect(store.access("abc", null)).toEqual({ role: null, public: true, editKey: null });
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
