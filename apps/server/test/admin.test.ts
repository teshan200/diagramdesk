import { afterEach, describe, expect, test } from "vitest";
import { startWorld, type Person } from "./people.ts";

const running: { close(): Promise<void> }[] = [];
afterEach(async () => void (await Promise.all(running.splice(0).map((server) => server.close()))));

async function world(options: Parameters<typeof startWorld>[0] = {}) {
  const made = await startWorld({ admins: ["boss@example.org"], ...options });
  running.push(made.server);
  const [boss, ann, stranger] = [await made.member("boss@example.org"), await made.member("ann@example.org"), made.person()];
  const make = async (name: string, links?: object) => {
    const { id } = (await ann.call("POST", "/sheets", { name, source: "A -> B" })).json.sheet;
    if (links) await ann.call("POST", `/sheets/${id}/links`, links);
    return id as string;
  };
  const act = (action: string, target: string, reason?: string, who = boss) => who.call("POST", "/admin/act", { action, target, reason });
  const search = async (what: string, text = "", who = boss) => (await who.call("POST", "/admin/search", { what, text })).json.found;
  const overview = async () => (await boss.call("GET", "/admin")).json;
  const report = (diagram: string, message = "Shows my address") => stranger.call("POST", "/messages", { message, diagram });
  return { ...made, boss, ann, stranger, make, act, search, overview, report };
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
    const { signUp, person } = await world({ admins: ["other@example.org"] });
    const eve = person();
    await signUp(eve, "other@example.org");
    expect(await everything(eve)).toEqual([401, 401, 401]);
  });

  test("an old sign-in is not enough, and a blocked admin is out", async () => {
    const { boss, server } = await world();
    const hoursAgo = (hours: number) => new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
    server.db.prepare(`UPDATE "session" SET "createdAt" = ?`).run(hoursAgo(13));
    const stale = await boss.call("GET", "/admin");
    expect([stale.status, stale.json.code]).toEqual([403, "SIGN_IN_AGAIN"]);
    server.db.prepare(`UPDATE "session" SET "createdAt" = ?`).run(hoursAgo(11));
    expect((await boss.call("GET", "/admin")).status).toBe(200);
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
