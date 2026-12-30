import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { brotliCompressSync, brotliDecompressSync, gunzipSync, gzipSync } from "node:zlib";
import { afterEach, describe, expect, test, vi } from "vitest";
import { kindOf } from "../src/request-log.ts";
import { startWorld } from "./people.ts";

const cleanUp: (() => unknown)[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const step of cleanUp.splice(0).reverse()) await step();
});
async function world(options: Parameters<typeof startWorld>[0] = {}) {
  const made = await startWorld(options);
  cleanUp.push(() => made.server.close());
  return made;
}

/** Asks without the unpacking that fetch does by itself. */
const raw = (url: string, headers: Record<string, string> = {}) =>
  new Promise<{ status: number; headers: Record<string, unknown>; body: Buffer }>((resolve, reject) => {
    request(url, { headers }, async (response) => {
      const parts: Buffer[] = [];
      for await (const part of response) parts.push(part as Buffer);
      resolve({ status: response.statusCode!, headers: response.headers, body: Buffer.concat(parts) });
    }).on("error", reject).end();
  });

test("large files go out compressed, for browsers that can read them", async () => {
  const site = mkdtempSync(join(tmpdir(), "desk-site-"));
  cleanUp.push(() => rmSync(site, { recursive: true, force: true }));
  const [code, page] = ["let answer = 42;\n".repeat(500), "<!doctype html>".repeat(200)];
  for (const [path, content] of [["assets/big-1a2b.js", code], ["edit/index.html", page]] as const) {
    mkdirSync(join(site, path, ".."), { recursive: true });
    writeFileSync(join(site, path), content);
    writeFileSync(join(site, `${path}.br`), brotliCompressSync(content));
    writeFileSync(join(site, `${path}.gz`), gzipSync(content));
  }
  const { root } = await world({ site });
  const big = `${root}/assets/big-1a2b.js`;
  const [br, gz, plain] = [await raw(big, { "Accept-Encoding": "gzip, deflate, br, zstd" }), await raw(big, { "Accept-Encoding": "gzip" }), await raw(big)];
  expect([br, gz, plain].map(({ headers }) => headers["content-encoding"])).toEqual(["br", "gzip", undefined]);
  expect([brotliDecompressSync(br.body), gunzipSync(gz.body), plain.body].map(String)).toEqual([code, code, code]);
  for (const { headers } of [br, gz, plain]) {
    expect(headers["content-type"]).toContain("javascript");
    expect(headers["cache-control"]).toContain("immutable");
  }
  expect(br.headers.vary).toContain("Accept-Encoding");
  const shared = await raw(`${root}/s/abc`, { "Accept-Encoding": "br" });
  expect([shared.headers["content-encoding"], shared.headers["cache-control"], shared.headers["x-robots-tag"]]).toEqual(["br", "no-cache", "noindex"]);
  expect(String(brotliDecompressSync(shared.body))).toBe(page);
});

test("browsers are told to insist on HTTPS, but only on a site that has it", async () => {
  const header = async (options: Parameters<typeof startWorld>[0]) => (await raw(`${(await world(options)).root}/api/options`)).headers;
  expect((await header({ url: "https://desk.example.org" }))["strict-transport-security"]).toBe("max-age=86400");
  expect((await header({ url: "https://desk.example.org", httpsDays: 365 }))["strict-transport-security"]).toBe("max-age=31536000");
  expect((await header({ url: "https://desk.example.org", httpsDays: 0 }))["strict-transport-security"]).toBeUndefined();
  const local = await header({});
  expect(local["strict-transport-security"]).toBeUndefined();
  expect(local["permissions-policy"]).toContain("camera=(), microphone=(), geolocation=()");
});

test("changing links, leaving, joining, disconnecting and deleting share the limit for saving", async () => {
  const { member } = await world({ limits: { save: 3 } });
  const ann = await member("ann@example.org");
  const { id } = (await ann.call("POST", "/sheets", { name: "Loan", source: "A -> B" })).json.sheet;
  const tries = [["POST", `/sheets/${id}/links`, { public: true }], ["POST", "/apps/disconnect", { id: "x" }], ["POST", "/sheets/none/leave"], ["POST", `/sheets/${id}/links`, { public: false }], ["POST", "/apps/disconnect", { id: "x" }], ["POST", `/sheets/${id}/leave`], ["POST", `/sheets/${id}/join`, { key: "x" }], ["DELETE", `/sheets/${id}`]] as const;
  const answers: number[] = [];
  for (const [method, path, body] of tries) answers.push((await ann.call(method, path, body)).status);
  expect(answers).toEqual([200, 200, 200, 429, 429, 429, 429, 429]);
  expect((await ann.call("GET", `/sheets/${id}`)).json.access.public).toBe(true);
});

test("the health check notices a database that does not answer", async () => {
  const said = vi.spyOn(console, "error").mockImplementation(() => {});
  const { person, server } = await world();
  expect(await person().call("GET", "/health")).toMatchObject({ status: 200, json: { ok: true } });
  server.db.exec("ALTER TABLE sheets RENAME TO gone");
  expect(await person().call("GET", "/health")).toMatchObject({ status: 503, json: { ok: false } });
  expect(said).toHaveBeenCalledOnce();
  server.db.exec("ALTER TABLE gone RENAME TO sheets");
});

describe("the request log", () => {
  test("says what was asked and how it went, and nothing about who or which diagram", async () => {
    const lines: string[] = [];
    const { member, person, root, server } = await world({ log: (line) => lines.push(line) });
    const ann = await member("ann@example.org");
    const { id } = (await ann.call("POST", "/sheets", { name: "Secret plan", source: "A -> B" })).json.sheet;
    const { access } = (await ann.call("POST", `/sheets/${id}/links`, { edit: true })).json;
    await person().call("GET", `/sheets/${id}/versions/1`);
    await person().send(`/ann@example.org?mail=ann@example.org`);
    await person().call("GET", "/health");
    const kinds = lines.map((line) => line.split(" ").slice(1, 4).join(" "));
    expect(kinds).toEqual([
      "POST /api/auth/sign-up/email 200",
      "GET /api/auth/verify-email 302",
      "POST /api/sheets 201",
      "POST /api/sheets/:id/links 200",
      "GET /api/sheets/:id/versions/:number 401",
      "GET (other) 404",
    ]);
    expect(lines[0]).toMatch(/^\d{4}-\d\d-\d\dT[\d:.]+Z POST \S+ 200 \d+ms$/);
    const all = lines.join("\n");
    for (const secret of [id, access.editKey, "ann", "token", "Secret", "127.0.0.1"]) expect(all).not.toContain(secret);
    server.db.exec("ALTER TABLE sheets RENAME TO gone");
    vi.spyOn(console, "error").mockImplementation(() => {});
    await fetch(`${root}/api/health`);
    expect(lines.at(-1)).toContain("GET /api/health 503");
    server.db.exec("ALTER TABLE gone RENAME TO sheets");
  });

  test("made-up addresses cannot write into it", () => {
    expect(["/", "/admin/", "/s/Ab-3", "/assets/big-1a.js", "/mcp"].map(kindOf)).toEqual(["/", "/admin/", "/s/:id", "/assets/:file", "/mcp"]);
    expect(kindOf("/api/sheets/abc/versions/12/restore")).toBe("/api/sheets/:id/versions/:number/restore");
    expect(kindOf("/api/sheets/12")).toBe("/api/sheets/:id");
    for (const path of ["/api/account", "/api/download", "/api/auth/change-email", "/api/auth/change-password", "/api/auth/revoke-other-sessions"]) expect(kindOf(path)).toBe(path);
    expect(kindOf("/api/auth/reset-password/s3cr3t")).toBe("/api/auth/reset-password/:token");
    expect(kindOf("/.well-known/oauth-protected-resource/mcp")).toBe("/.well-known/oauth-protected-resource");
    for (const path of ["/x\n2026 GET / 200", "/admin/ann@example.org", "/api/ann", "/api/auth/ann@example.org", "/edit", "/.env"]) expect(kindOf(path)).toBe("(other)");
  });
});
