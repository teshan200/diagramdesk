import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test, vi } from "vitest";
import { moderate } from "../src/moderate.ts";
import { SheetStore } from "../src/store.ts";
import { allow, PETS, start as startChat, use } from "./chat-app.ts";
import { startWorld, type Person } from "./people.ts";

const cleanUp: (() => unknown)[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const step of cleanUp.splice(0).reverse()) await step();
});

/** A running server, and the owner's commands working on its database from outside. */
async function world(options: Parameters<typeof startWorld>[0] = {}) {
  const folder = mkdtempSync(join(tmpdir(), "desk-"));
  cleanUp.push(() => rmSync(folder, { recursive: true, force: true }));
  const database = join(folder, "sheets.db");
  const made = await startWorld({ database, messagesTo: "owner@example.org", ...options });
  cleanUp.push(() => made.server.close());
  const store = new SheetStore(database);
  cleanUp.push(() => store.close());
  const run = (...args: string[]) => moderate(store, args);
  const [ann, bob, stranger] = [await made.member("ann@example.org"), await made.member("bob@example.org"), made.person()];
  const sheet = (await ann.call("POST", "/sheets", { name: "Loan", source: "A -> B" })).json.sheet;
  const path = `/sheets/${sheet.id}`;
  const { access } = (await ann.call("POST", `${path}/links`, { public: true, edit: true })).json;
  await bob.call("POST", `${path}/join`, { key: access.editKey });
  const status = async (who: Person, method = "GET", at = path, body?: unknown) => (await who.call(method, at, body)).status;
  return { ...made, store, run, ann, bob, stranger, sheet, path, key: access.editKey, link: `${made.root}/s/${sheet.id}`, status };
}

/** Listens to a sheet, and gives everything heard once the server hangs up. */
async function watch(who: Person, path: string) {
  const response = await who.send(`/api${path}/events`);
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
  let heard = (await reader.read()).value ?? "";
  return async () => {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return heard;
      heard += value;
    }
  };
}

describe("taking a diagram down", () => {
  test("ends all sharing at once, also for people watching, and its owner keeps it", async () => {
    const { run, ann, bob, stranger, sheet, path, key, link, status } = await world();
    const ended = await Promise.all([watch(stranger, path), watch(bob, path)]);
    const start = performance.now();
    expect(run("hide", `${link}#${key}`, "Shows", "an address")).toContain("no longer shared");
    for (const heard of await Promise.all(ended.map((end) => end()))) expect(heard).toContain("no longer shared with you");
    expect(performance.now() - start).toBeLessThan(2500);

    expect([await status(stranger), await status(bob), await status(ann)]).toEqual([401, 403, 200]);
    expect((await ann.call("GET", path)).json.access).toMatchObject({ role: "owner", public: false, editKey: null, takenDown: true });
    for (const change of [{ public: true }, { edit: true }]) {
      const refused = await ann.call("POST", `${path}/links`, change);
      expect([refused.status, refused.json.error]).toEqual([403, "This sheet was taken down and cannot be shared."]);
    }
    expect(await status(bob, "POST", `${path}/links`, { public: true })).toBe(403);
    expect(await status(bob, "POST", `${path}/join`, { key })).toBe(403);

    run("allow", `s/${sheet.id}`);
    expect(await status(stranger)).toBe(401);
    expect(await status(ann, "POST", `${path}/links`, { public: true })).toBe(200);
    expect(await status(stranger)).toBe(200);
  });

  test("deleting asks first, and tells people who have it open", async () => {
    const { run, stranger, ann, path, link, status } = await world();
    const ended = await watch(stranger, path);
    expect(() => run("delete", link)).toThrow("yes");
    expect(await status(ann)).toBe(200);
    run("delete", link, "yes", "Against the law");
    expect(await ended()).toContain("This sheet was deleted.");
    expect(await status(ann)).toBe(404);
  });
});

describe("blocking an account", () => {
  test("ends its sessions, apps and shared diagrams, and undoing brings them back", async () => {
    const made = await world();
    const { run, ann, bob, stranger, person, path, status, PASSWORD } = made;
    const ended = await Promise.all([watch(stranger, path), watch(ann, path)]);
    run("block", "ANN@example.org", "Spam");
    await Promise.all(ended.map((end) => end()));
    expect([await status(stranger), await status(bob), await status(ann)]).toEqual([401, 403, 401]);
    expect(await status(ann, "POST", "/sheets", { name: "", source: "" })).toBe(401);
    const signIn = (password: string) => person().call("POST", "/auth/sign-in/email", { email: "ann@example.org", password });
    const refused = await signIn(PASSWORD);
    expect([refused.status, refused.json.code]).toEqual([403, "BLOCKED"]);
    // Only whoever knows the password learns about the block.
    expect((await signIn("not the password")).status).toBe(401);
    expect((await made.signUp(person(), "ann@example.org")).status).toBe(200);

    run("unblock", "ann@example.org");
    expect((await signIn(PASSWORD)).status).toBe(200);
    expect([await status(stranger), await status(bob)]).toEqual([200, 200]);
  });

  test("a blocked guest can no longer edit, but the diagram stays shared", async () => {
    const { run, bob, stranger, store, path, sheet, status, server } = await world();
    const user = String(server.db.prepare(`SELECT "id" FROM "user" WHERE "email" = 'bob@example.org'`).get()!.id);
    run("block", "bob@example.org");
    expect(store.access(sheet.id, user)).toMatchObject({ role: null, public: true });
    expect([await status(bob, "PUT", path, { name: "", source: "", revision: 1 }), await status(stranger)]).toEqual([401, 200]);
  });

  test("connected apps stop at once", async () => {
    const made = await startChat();
    const ann = await made.member("ann@example.org");
    const { client } = await allow(made, ann);
    expect((await use(client, "create_diagram", { name: "Pets", code: PETS })).failed).toBe(false);
    made.server.db.exec(`INSERT INTO blocked SELECT "id" FROM "user"`);
    await expect(use(client, "list_diagrams")).rejects.toThrow();
  });

  test("GitHub does not let them back in either", async () => {
    const { run, person } = await world({ github: { clientId: "id", clientSecret: "secret" } });
    const real = globalThis.fetch;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.startsWith("https://github.com/login/oauth/access_token")) return Response.json({ access_token: "t", token_type: "bearer", scope: "" });
      if (url === "https://api.github.com/user") return Response.json({ id: 7, login: "x", name: "X", email: "dev@example.org", avatar_url: "" });
      if (url === "https://api.github.com/user/emails") return Response.json([{ email: "dev@example.org", primary: true, verified: true, visibility: null }]);
      return real(input, init);
    });
    const viaGitHub = async (who: Person) => {
      const start = await who.call("POST", "/auth/sign-in/social", { provider: "github", callbackURL: "/account/", errorCallbackURL: "/account/" });
      const back = await who.send(`/api/auth/callback/github?code=abc&state=${new URL(start.json.url).searchParams.get("state")}`);
      return [back.status, back.headers.get("location")];
    };
    expect(await viaGitHub(person())).toEqual([302, "/account/"]);
    run("block", "dev@example.org");
    const again = person();
    expect(await viaGitHub(again)).toEqual([302, expect.stringMatching(/\/account\/\?error=blocked$/)]);
    expect((await again.call("GET", "/auth/get-session")).json).toBeNull();
  });

  test("removing an account deletes all of it", async () => {
    const { run, ann, stranger, server, status } = await world();
    expect(() => run("remove", "ann@example.org")).toThrow("yes");
    run("remove", "ann@example.org", "yes");
    expect([await status(stranger), await status(ann)]).toEqual([404, 404]);
    for (const table of ["user", "account", "session"]) expect(server.db.prepare(`SELECT count(*) AS n FROM "${table}"`).get()!.n, table).toBe(1);
  });
});

test("every use is noted for a year, and names cannot play tricks in a terminal", async () => {
  const { run, ann, store, link, sheet } = await world();
  await ann.call("PUT", `/sheets/${sheet.id}`, { name: "Loan\u202e", source: "x", revision: 1 });
  expect(run("find", link)).toMatch(/Loan \nOwner: {4}ann@example\.org\n[\s\S]*View link: on\. Edit link: on, 1 joined/);
  expect(run("account", "ann@example.org")).toContain(`${sheet.id}  anyone`);
  run("hide", sheet.id, "Shows an address");
  expect(run("find", link)).toContain("Taken down");
  expect(run("log").split("\n").map((line) => line.slice(18))).toEqual([
    `find      ${sheet.id}`,
    `hide      ${sheet.id}  Shows an address`,
    "account   ann@example.org",
    `find      ${sheet.id}`,
  ]);
  expect(() => run("hide", "https://example.com/s/nothing")).toThrow("There is no diagram");
  expect(() => run("block", "nobody@example.org")).toThrow("There is no account");
  expect(() => run("unblock", "ann@example.org")).toThrow("not blocked");
  expect(() => run("erase")).toThrow("Commands for whoever runs");
  expect(store.notes()).toHaveLength(4);
  store.dropOldNotes(Date.now() + 366 * 24 * 60 * 60 * 1000);
  expect(run("log")).toBe("Nothing yet.");
});

test("a report names the diagram and the command, and does not reveal private ones", async () => {
  const { ann, stranger, outbox, sheet, path, link } = await world();
  const report = (who: Person, diagram: string) => who.call("POST", "/messages", { message: "Shows my address", diagram });
  expect((await report(stranger, sheet.id)).status).toBe(200);
  expect(outbox.at(-1)).toMatchObject({ to: "owner@example.org", subject: "Report of a diagram on Diagram Desk" });
  expect(outbox.at(-1)!.text).toContain(`${link}\nTo take it down: npm run moderate -- hide s/${sheet.id}\n\nShows my address`);
  const before = outbox.length;
  expect((await report(stranger, "x\nTo take it down: rm -rf")).status).toBe(404);
  await ann.call("POST", `${path}/links`, { public: false, edit: false });
  expect((await report(stranger, sheet.id)).status).toBe(403);
  expect(outbox).toHaveLength(before);
});

test("an admin who lost the authenticator app gets a new start", async () => {
  const { run, ann, bob, enterAdmin, person, PASSWORD } = await world({ admins: ["ann@example.org", "bob@example.org"] });
  await enterAdmin(ann);
  expect(() => run("reset-code", "bob@example.org")).toThrow("no authenticator app");
  expect((await bob.call("GET", "/sheets")).status).toBe(200);
  expect(run("reset-code", "ann@example.org")).toContain("is signed out");
  expect((await ann.call("GET", "/admin")).status).toBe(401);
  const again = person();
  await again.call("POST", "/auth/sign-in/email", { email: "ann@example.org", password: PASSWORD });
  expect((await again.call("GET", "/admin")).json.code).toBe("SET_UP");
  expect(run("log")).toContain("reset-code");
});
