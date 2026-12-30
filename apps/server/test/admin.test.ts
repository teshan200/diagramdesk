import { afterEach, describe, expect, test } from "vitest";
import { codeAt, stepAt } from "../src/codes.ts";
import { startWorld, type Person } from "./people.ts";

const running: { close(): Promise<void> }[] = [];
afterEach(async () => void (await Promise.all(running.splice(0).map((server) => server.close()))));

async function world(options: Parameters<typeof startWorld>[0] = {}) {
  const made = await startWorld({ admins: ["boss@example.org"], ...options });
  running.push(made.server);
  const [boss, ann, stranger] = [await made.member("boss@example.org"), await made.member("ann@example.org"), made.person()];
  const { key, recovery } = options.admins?.length === 0 ? { key: "", recovery: [] } : await made.enterAdmin(boss);
  const code = (steps = 0) => codeAt(key, stepAt(Date.now()) + steps);
  const make = async (name: string, links?: object) => {
    const { id } = (await ann.call("POST", "/sheets", { name, source: "A -> B" })).json.sheet;
    if (links) await ann.call("POST", `/sheets/${id}/links`, links);
    return id as string;
  };
  const act = (action: string, target: string, reason?: string, who = boss) => who.call("POST", "/admin/act", { action, target, reason });
  const search = async (what: string, text = "", who = boss) => (await who.call("POST", "/admin/search", { what, text })).json.found;
  const overview = async () => (await boss.call("GET", "/admin")).json;
  const report = (diagram: string, message = "Shows my address") => stranger.call("POST", "/messages", { message, diagram });
  return { ...made, key, recovery, code, boss, ann, stranger, make, act, search, overview, report };
}

describe("who gets in", () => {
  const everything = async (who: Person) => [
    (await who.call("GET", "/admin")).status,
    (await who.call("POST", "/admin/search", { what: "accounts", text: "" })).status,
    (await who.call("POST", "/admin/act", { action: "remove", target: "ann@example.org" })).status,
  ];

  test("only admins, and others are not told that there is anything", async () => {
    const { boss, ann, stranger, server } = await world();
    expect(await everything(stranger)).toEqual([401, 401, 401]);
    expect(await everything(ann)).toEqual([404, 404, 404]);
    expect((await ann.call("GET", "/admin")).json).toEqual((await ann.call("GET", "/nothing")).json);
    expect((await ann.call("GET", "/sheets")).json.admin).toBe(false);
    expect((await boss.call("GET", "/sheets")).json.admin).toBe(true);
    expect(server.db.prepare(`SELECT count(*) AS n FROM "user"`).get()!.n).toBe(2);
    expect(await everything(boss)).toEqual([200, 200, 200]);
  });

  test("an unconfirmed sign-up with an admin's address gets nothing", async () => {
    const { signUp, person } = await world({ admins: ["boss@example.org", "other@example.org"] });
    const eve = person();
    await signUp(eve, "other@example.org");
    expect(await everything(eve)).toEqual([401, 401, 401]);
  });

  test("a blocked admin is out", async () => {
    const { boss, server } = await world();
    server.db.exec(`INSERT INTO blocked SELECT "id" FROM "user" WHERE "email" = 'boss@example.org'`);
    expect(await everything(boss)).toEqual([401, 401, 401]);
  });

  test("other websites cannot act through an admin's browser", async () => {
    const { boss, ann } = await world();
    const headers = { Origin: "https://evil.example" };
    expect((await boss.call("POST", "/admin/act", { action: "block", target: "ann@example.org" }, headers)).status).toBe(403);
    expect((await ann.call("GET", "/sheets")).status).toBe(200);
  });

  test("without admins there is no page at all", async () => {
    const { boss } = await world({ admins: [] });
    expect(await everything(boss)).toEqual([404, 404, 404]);
  });
});

test("reports wait for an admin, also without mail, and taking the diagram down closes them", async () => {
  const { make, report, overview, act, ann, stranger, outbox } = await world();
  const [bad, fine] = [await make("Bad", { public: true }), await make("Fine", { public: true })];
  const mails = outbox.length;
  expect((await stranger.call("GET", "/about")).json).toMatchObject({ form: false, reports: true });
  expect((await stranger.call("POST", "/messages", { message: "Hello" })).status).toBe(404);
  for (const id of [bad, fine, bad]) expect((await report(id)).status).toBe(200);
  expect(outbox).toHaveLength(mails);
  const { reports } = await overview();
  expect(reports.map(({ diagram, reports: all }: any) => [diagram.name, diagram.owner, all.length])).toEqual([["Bad", "ann@example.org", 2], ["Fine", "ann@example.org", 1]]);

  const watched = await stranger.send(`/api/sheets/${bad}/events`);
  expect((await act("hide", bad, "Shows an address")).status).toBe(200);
  expect(await watched.text()).toContain("no longer shared with you");
  expect((await stranger.call("GET", `/sheets/${bad}`)).status).toBe(401);
  expect((await ann.call("POST", `/sheets/${bad}/links`, { public: true })).status).toBe(403);
  await act("dismiss", fine);
  expect((await stranger.call("GET", `/sheets/${fine}`)).status).toBe(200);
  expect(await overview()).toMatchObject({
    reports: [],
    notes: [
      { action: "dismiss", about: fine, reason: "", by: "boss@example.org" },
      { action: "hide", about: bad, reason: "Shows an address", by: "boss@example.org" },
      { action: "setup", about: "boss@example.org", by: "boss@example.org" },
    ],
  });
  for (let i = 0; i < 25; i++) await stranger.call("POST", "/messages", { message: "again", diagram: fine }, {});
  expect((await overview()).reports[0].reports.length).toBeLessThanOrEqual(20);
});

test("a report reaches both the mailbox and the page", async () => {
  const { make, report, overview, outbox } = await world({ messagesTo: "owner@example.org" });
  await report(await make("Bad", { public: true }));
  expect(outbox.at(-1)!.text).toContain("/admin/ or run: npm run moderate");
  expect((await overview()).reports).toHaveLength(1);
});

test("search finds shared diagrams, and private ones only by their whole link", async () => {
  const { make, search, act, root } = await world();
  const [open, invited, secret] = [await make("Open 100%", { public: true }), await make("Invited", { edit: true }), await make("Secret plan")];
  const names = async (text: string) => (await search("diagrams", text)).map(({ name }: { name: string }) => name).sort();
  expect(await names("")).toEqual(["Invited", "Open 100%"]);
  expect(await names("OPEN")).toEqual(["Open 100%"]);
  expect(await names("%")).toEqual(["Open 100%"]);
  expect(await names("ann@")).toEqual(["Invited", "Open 100%"]);
  expect(await names("secret")).toEqual([]);
  expect(await names(`${root}/s/${secret}`)).toEqual(["Secret plan"]);
  await act("hide", open);
  expect((await search("diagrams", open))[0]).toMatchObject({ takenDown: true, public: false });
  expect(await names("")).toEqual(["Invited", "Open 100%"]);
  expect(JSON.stringify(await search("diagrams"))).not.toContain("A -> B");
  expect(invited).not.toBe(secret);
});

test("accounts are found, blocked, let back in and deleted, but admins are safe", async () => {
  const { make, search, act, ann, stranger } = await world();
  const id = await make("Pets", { public: true });
  expect(await search("accounts", "ANN@")).toMatchObject([{ email: "ann@example.org", confirmed: true, blocked: false, admin: false, diagrams: 1 }]);
  expect((await act("block", "boss@example.org")).status).toBe(403);
  expect((await act("remove", "BOSS@example.org")).status).toBe(403);
  await act("block", "ann@example.org", "Spam");
  expect((await ann.call("GET", "/sheets")).status).toBe(401);
  expect((await search("accounts", "ann@"))[0].blocked).toBe(true);
  expect((await search("diagrams"))[0].ownerBlocked).toBe(true);
  await act("unblock", "ann@example.org");
  expect((await stranger.call("GET", `/sheets/${id}`)).status).toBe(200);
  expect((await act("unblock", "ann@example.org")).status).toBe(409);
  expect((await act("erase", "ann@example.org")).status).toBe(400);
  await act("remove", "ann@example.org");
  expect(await search("accounts", "ann@")).toEqual([]);
  expect((await stranger.call("GET", `/sheets/${id}`)).status).toBe(404);
});

describe("the code", () => {
  const signIn = async (made: Awaited<ReturnType<typeof world>>) => {
    const who = made.person();
    expect((await who.call("POST", "/auth/sign-in/email", { email: "boss@example.org", password: made.PASSWORD })).status).toBe(200);
    return who;
  };
  const enter = async (who: Person, code: unknown) => (await who.call("POST", "/admin/enter", { code })).status;

  test("a password alone opens nothing, and cannot replace the app", async () => {
    const made = await world();
    const thief = await signIn(made);
    for (const [method, path] of [["GET", "/admin"], ["POST", "/admin/search"], ["POST", "/admin/act"], ["POST", "/admin/leave"], ["GET", "/admin/setup/"]] as const) {
      const { status, json } = await thief.call(method, path, method === "POST" ? { what: "accounts" } : undefined);
      expect([path, status, json.code]).toEqual([path, 403, "ENTER_CODE"]);
    }
    expect((await thief.call("POST", "/admin/setup")).status).toBe(409);
    expect((await thief.call("GET", "/sheets")).json.admin).toBe(true);
    // The code the owner just used is already spent.
    expect(await enter(thief, made.code())).toBe(400);
    expect(await enter(thief, made.code(1))).toBe(200);
    expect((await thief.call("GET", "/admin")).status).toBe(200);
    expect((await thief.call("POST", "/admin/leave")).status).toBe(200);
    expect((await thief.call("GET", "/admin")).status).toBe(403);
    expect((await made.boss.call("GET", "/admin")).status).toBe(200);
  });

  test("guessing stops after five tries, also for the right code", async () => {
    const made = await world();
    const thief = await signIn(made);
    const answers = await Promise.all(["000000", "1", "", null, "AAAA-AAAA-AAAA-AAAA", "123456", made.code(1)].map((code) => enter(thief, code)));
    expect(answers.filter((status) => status === 429).length).toBeGreaterThanOrEqual(2);
    expect(await enter(thief, made.code(1))).toBe(429);
  });

  test("a recovery code works once, and the owner hears about it", async () => {
    const made = await world();
    expect(made.recovery).toHaveLength(8);
    const other = await signIn(made);
    expect(await enter(other, made.recovery[0]!.toLowerCase().replaceAll("-", " "))).toBe(200);
    expect((await other.call("GET", "/admin")).json.recoveryLeft).toBe(7);
    expect(await enter(await signIn(made), made.recovery[0])).toBe(400);
    expect(made.outbox.at(-1)).toMatchObject({ to: "boss@example.org", subject: "A recovery code was used" });
  });

  test("it opens the page for 12 hours, and setting up needs a fresh sign-in", async () => {
    const { boss, server, code } = await world();
    const hoursAgo = (hours: number) => Date.now() - hours * 60 * 60 * 1000;
    server.db.prepare("UPDATE admin_entered SET at = ?").run(hoursAgo(11));
    expect((await boss.call("GET", "/admin")).status).toBe(200);
    server.db.prepare("UPDATE admin_entered SET at = ?").run(hoursAgo(13));
    expect((await boss.call("GET", "/admin")).json.code).toBe("ENTER_CODE");
    expect(await enter(boss, code(1))).toBe(200);
    server.db.exec("DELETE FROM admin_codes");
    expect((await boss.call("GET", "/admin")).json.code).toBe("SET_UP");
    server.db.prepare(`UPDATE "session" SET "createdAt" = ?`).run(new Date(hoursAgo(2)).toISOString());
    expect((await boss.call("POST", "/admin/setup")).json.code).toBe("SIGN_IN_AGAIN");
    expect((await boss.call("POST", "/admin/enter", { code: "1" })).json.code).toBe("SIGN_IN_AGAIN");
  });

  test("the database does not hold the key or the recovery codes, and both go together", async () => {
    const { server, key, recovery, boss } = await world();
    const stored = JSON.stringify([server.db.prepare("SELECT * FROM admin_codes").all(), server.db.prepare("SELECT * FROM admin_recovery").all()]);
    for (const secret of [key, ...recovery, ...recovery.map((code) => code.replaceAll("-", ""))]) expect(stored).not.toContain(secret);
    server.db.exec("DELETE FROM admin_codes");
    expect(server.db.prepare("SELECT (SELECT count(*) FROM admin_recovery) + (SELECT count(*) FROM admin_entered) AS n").get()!.n).toBe(0);
    expect((await boss.call("GET", "/admin")).json.code).toBe("SET_UP");
  });

  test("codes are the ones every authenticator app shows", () => {
    // From RFC 6238, for the key "12345678901234567890".
    const key = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
    expect([59, 1111111109, 20000000000].map((second) => codeAt(key, stepAt(second * 1000)))).toEqual(["287082", "081804", "353130"]);
  });
});

test("nobody gets an account by signing up with someone else's address first", async () => {
  const { person, signUp, linkIn, outbox } = await world();
  const [eve, owner] = [person(), person()];
  const email = "late@example.org";
  await signUp(eve, email, "eve knows this one");
  const planted = linkIn(outbox.at(-1));
  const open = async (who: Person, link: string) => (await who.send(link)).headers.get("location");
  expect(await open(owner, planted)).toContain("error=other_browser");
  const signIn = (who: Person, password: string) => who.call("POST", "/auth/sign-in/email", { email, password });
  expect((await signIn(eve, "eve knows this one")).status).toBe(403);

  // Signing up as well does not make the planted link work.
  await signUp(owner, email, "the owner's own password");
  expect(await open(owner, planted)).toContain("error=other_browser");
  expect((await signIn(eve, "eve knows this one")).status).toBe(403);

  // The owner takes the address back with a new password, then confirms it.
  await owner.call("POST", "/auth/request-password-reset", { email, redirectTo: "/account/" });
  const token = /reset-password\/([^?]+)/.exec(outbox.at(-1)!.text)![1];
  expect((await owner.call("POST", "/auth/reset-password", { token, newPassword: "the owner's own password" })).status).toBe(200);
  expect((await signIn(eve, "eve knows this one")).status).toBe(401);
  expect((await signIn(owner, "the owner's own password")).status).toBe(403);
  expect(await open(owner, linkIn(outbox.at(-1)))).not.toContain("error");
  expect((await owner.call("GET", "/sheets")).status).toBe(200);
});

test("a flood of reports shows the ones that waited longest", async () => {
  const { server, make, overview } = await world();
  const id = await make("One", { public: true });
  server.db.exec("PRAGMA foreign_keys = OFF");
  const columns = server.db.prepare("PRAGMA table_info(sheets)").all().map(({ name }) => String(name));
  const copy = server.db.prepare(`INSERT INTO sheets SELECT ${columns.map((name) => (name === "id" ? "?1" : name)).join()} FROM sheets WHERE id = ?2`);
  const report = server.db.prepare("INSERT INTO reports VALUES (?, ?, 'x', '')");
  for (let i = 0; i < 60; i++) {
    copy.run(`copy${i}`, id);
    report.run(`copy${i}`, 1000 - i);
  }
  const { counts, reports } = await overview();
  expect([counts.reported, reports.length, reports[0].diagram.id]).toEqual([60, 50, "copy59"]);
});
