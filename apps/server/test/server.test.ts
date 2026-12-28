import { afterEach, describe, expect, test } from "vitest";
import { addressGroup, RateLimit } from "../src/limits.ts";
import { startServer, type ServerOptions } from "../src/server.ts";
import { KEEP_DAYS, SheetStore } from "../src/store.ts";

const running: { close(): Promise<void> }[] = [];
afterEach(async () => {
  await Promise.all(running.splice(0).map((server) => server.close()));
});

async function start(options: Partial<ServerOptions> = {}) {
  const server = await startServer({ database: ":memory:", port: 0, ...options });
  running.push(server);
  const call = async (method: string, path: string, { key, body, raw }: { key?: string; body?: unknown; raw?: string } = {}) => {
    const response = await fetch(`http://127.0.0.1:${server.port}/api${path}`, {
      method,
      headers: { "Content-Type": "application/json", ...(key && { Authorization: `Bearer ${key}` }) },
      body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
    });
    return { status: response.status, headers: response.headers, json: (await response.json()) as any };
  };
  const create = async (source = "@startuml\nA -> B\n@enduml") => (await call("POST", "/sheets", { body: { name: "Loan", source } })).json;
  return { call, create, port: server.port };
}

describe("sheets", () => {
  test("anyone with the link can read, but only the key can change", async () => {
    const { call, create } = await start();
    const { sheet, key } = await create();
    expect(sheet.id).toMatch(/^[\w-]{16}$/);
    expect(key).toMatch(/^[\w-]{22}$/);
    expect((await call("GET", `/sheets/${sheet.id}`)).json).toEqual({ sheet, canEdit: false });
    expect((await call("GET", `/sheets/${sheet.id}`, { key })).json.canEdit).toBe(true);
    expect((await call("GET", `/sheets/${sheet.id}`, { key: "wrong" })).json.canEdit).toBe(false);
    const body = { name: "x", source: "y", revision: 1 };
    for (const wrong of [undefined, "wrong", key.slice(1)]) {
      expect((await call("PUT", `/sheets/${sheet.id}`, { key: wrong, body })).status).toBe(403);
      expect((await call("DELETE", `/sheets/${sheet.id}`, { key: wrong })).status).toBe(403);
      expect((await call("POST", `/sheets/${sheet.id}/key`, { key: wrong })).status).toBe(403);
    }
    const other = await create();
    expect((await call("PUT", `/sheets/${sheet.id}`, { key: other.key, body })).status).toBe(403);
    expect((await call("GET", `/sheets/${sheet.id}`)).json.sheet).toEqual(sheet);
  });

  test("a change made from an old revision is refused, with the current sheet", async () => {
    const { call, create } = await start();
    const { sheet, key } = await create();
    const save = (revision: number, source: string) => call("PUT", `/sheets/${sheet.id}`, { key, body: { name: "Loan", source, revision } });
    expect((await save(1, "one")).json).toEqual({ revision: 2 });
    const late = await save(1, "two");
    expect(late.status).toBe(409);
    expect(late.json.sheet).toMatchObject({ source: "one", revision: 2 });
    expect((await save(2, "one")).json).toEqual({ revision: 2 });
  });

  test("a new edit link ends the old one, and removing ends both", async () => {
    const { call, create } = await start();
    const { sheet, key } = await create();
    const next = (await call("POST", `/sheets/${sheet.id}/key`, { key })).json.key;
    expect((await call("GET", `/sheets/${sheet.id}`, { key })).json.canEdit).toBe(false);
    expect((await call("GET", `/sheets/${sheet.id}`, { key: next })).json.canEdit).toBe(true);
    expect((await call("DELETE", `/sheets/${sheet.id}`, { key: next })).status).toBe(200);
    expect((await call("GET", `/sheets/${sheet.id}`)).status).toBe(404);
  });

  test("bad input is refused", async () => {
    const { call, create } = await start({ limits: { create: 100 } });
    for (const raw of ["", "{", "null", "[]", '{"name":1,"source":2}', '{"name":"a"}']) {
      expect((await call("POST", "/sheets", { raw })).status, raw).toBe(400);
    }
    expect((await call("POST", "/sheets", { body: { name: "", source: "x".repeat(102_401) } })).status).toBe(413);
    expect((await call("POST", "/sheets", { body: { name: "", source: "é".repeat(60_000) } })).status).toBe(413);
    expect((await call("POST", "/sheets", { body: { name: "", source: "x".repeat(700_000) } })).status).toBe(413);
    expect((await call("POST", "/sheets", { body: { name: "", source: "\n".repeat(102_400) } })).status).toBe(201);
    expect((await call("GET", "/sheets/nope")).status).toBe(404);
    expect((await call("GET", "/sheets/' OR 1=1 --")).status).toBe(404);
    const { sheet } = await create("a\r\nb\rc");
    expect(sheet.source).toBe("a\nb\nc");
  });

  test("limits apply per minute, and wrong keys run out sooner", async () => {
    const { call, create } = await start({ limits: { create: 2, wrongKey: 3 } });
    const { sheet, key } = await create();
    for (let i = 0; i < 3; i++) expect((await call("DELETE", `/sheets/${sheet.id}`, { key: `guess${i}` })).status).toBe(403);
    expect((await call("DELETE", `/sheets/${sheet.id}`, { key })).status).toBe(429);
    await create();
    const third = await call("POST", "/sheets", { body: { name: "", source: "" } });
    expect([third.status, third.headers.get("retry-after")]).toEqual([429, "60"]);
  });

  test("answers carry the protective headers", async () => {
    const { call } = await start();
    const { headers } = await call("GET", "/health");
    expect(headers.get("content-security-policy")).toContain("default-src 'self'");
    expect(headers.get("referrer-policy")).toBe("no-referrer");
    expect(headers.get("access-control-allow-origin")).toBeNull();
  });
});

describe("live updates", () => {
  test("watchers get the sheet, changes, the head count and the end", async () => {
    const { call, create, port } = await start();
    const { sheet, key } = await create();
    const watch = async () => {
      const stop = new AbortController();
      const response = await fetch(`http://127.0.0.1:${port}/api/sheets/${sheet.id}/events`, { signal: stop.signal });
      const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
      let seen = "";
      const until = async (text: string) => {
        while (!seen.includes(text)) {
          const { value, done } = await reader.read();
          if (done) throw new Error(`ended before ${text}: ${seen}`);
          seen += value;
        }
      };
      return { until, stop };
    };
    const one = await watch();
    await one.until('"count":1');
    const two = await watch();
    await two.until("A -> B");
    await one.until('"count":2');
    await call("PUT", `/sheets/${sheet.id}`, { key, body: { name: "Loan", source: "changed", revision: 1 } });
    await Promise.all([one.until("changed"), two.until("changed")]);
    two.stop.abort();
    const three = await watch();
    await three.until('"count":2');
    await call("DELETE", `/sheets/${sheet.id}`, { key });
    await Promise.all([one.until("event: removed"), three.until("event: removed")]);
  });

  test("one address cannot hold every connection", async () => {
    const { create, port } = await start({ limits: { watch: 2 } });
    const { sheet } = await create();
    const open = () => fetch(`http://127.0.0.1:${port}/api/sheets/${sheet.id}/events`);
    const [a, b] = [await open(), await open()];
    expect((await open()).status).toBe(429);
    await a.body!.cancel();
    await expect.poll(async () => (await open()).status).toBe(200);
    await b.body!.cancel();
  });
});

test("sheets nobody opens expire, and opening one keeps it", () => {
  let now = Date.UTC(2026, 0, 1);
  const store = new SheetStore(":memory:", () => now);
  const kept = store.create("kept", "").sheet.id;
  const left = store.create("left", "").sheet.id;
  now += (KEEP_DAYS - 10) * 86_400_000;
  store.markOpened(kept);
  now += 20 * 86_400_000;
  expect(store.removeExpired()).toBe(1);
  expect([store.get(kept)?.name, store.get(left)]).toEqual(["kept", null]);
  store.close();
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
