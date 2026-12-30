import { afterEach, describe, expect, test, vi } from "vitest";
import { GITHUB, pretendGitHub, startWorld, viaGitHub, type Person } from "./people.ts";

const running: { close(): Promise<void> }[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(running.splice(0).map((server) => server.close()));
});
async function world(options: Parameters<typeof startWorld>[0] = {}) {
  const made = await startWorld(options);
  running.push(made.server);
  const mailTo = (to: string, about: RegExp) => made.outbox.filter((mail) => mail.to === to && about.test(mail.subject));
  /** Asks for a new address and returns the link that was sent there. */
  const move = async (who: Person, newEmail: string, password: string | undefined = made.PASSWORD) => {
    const answer = await who.call("POST", "/auth/change-email", { newEmail, password, callbackURL: "/account/?address=new" });
    const [mail] = mailTo(newEmail.toLowerCase(), /Confirm your new/).slice(-1);
    return { ...answer, code: answer.json?.code as string | undefined, link: mail && made.linkIn(mail) };
  };
  const signIn = (email: string, password = made.PASSWORD, who = made.person()) =>
    who.call("POST", "/auth/sign-in/email", { email, password }).then(({ status }) => ({ who, status }));
  return { ...made, mailTo, move, signIn };
}
const whoAmI = async (who: Person) => (await who.call("GET", "/auth/get-session")).json?.user?.email ?? null;
const landing = async (who: Person, link: string) => (await who.send(link)).headers.get("location");
const facts = async (who: Person) => (await who.call("GET", "/account")).json;

describe("a new email address", () => {
  test("counts once its link was opened by someone signed in to the account", async () => {
    const { member, move, mailTo, signIn } = await world();
    const ann = await member("ann@example.org");
    await ann.call("POST", "/sheets", { name: "Mine", source: "x" });
    const { status, link } = await move(ann, "New@Example.org");
    expect(status).toBe(200);
    expect(await whoAmI(ann)).toBe("ann@example.org");
    const [warning] = mailTo("ann@example.org", /about to change/);
    expect(warning!.text).toContain("wants to use new@example.org instead");
    expect(warning!.text).not.toContain("token");

    expect(await landing(ann, link!)).toBe("/account/?address=new");
    expect(await whoAmI(ann)).toBe("new@example.org");
    expect((await ann.call("GET", "/sheets")).json.sheets).toHaveLength(1);
    expect([(await signIn("ann@example.org")).status, (await signIn("new@example.org")).status]).toEqual([401, 200]);
    // The link has done its work.
    expect(await landing(ann, link!)).toContain("error=INVALID_TOKEN");
    expect(await whoAmI(ann)).toBe("new@example.org");
  });

  test("nobody can put their own account in the name of someone else", async () => {
    const { member, person, move, server } = await world();
    const eve = await member("eve@example.org");
    const { link } = await move(eve, "victim@example.org");
    // The owner of the address opens the link, without an account, and then with one of their own.
    expect(await landing(person(), link!)).toMatch(/\/account\/\?error=change_elsewhere$/);
    const victim = await member("victim@example.org");
    expect(await landing(victim, link!)).toMatch(/error=change_elsewhere$/);
    expect(await whoAmI(victim)).toBe("victim@example.org");
    // Even with the link, an address that has an account by now stays with it.
    expect(await landing(eve, link!)).toMatch(/error=address_taken$/);
    expect(server.db.prepare(`SELECT "email" FROM "user" ORDER BY "email"`).all().map(({ email }) => email)).toEqual(["eve@example.org", "victim@example.org"]);
  });

  test("needs the password, so a borrowed computer is not enough", async () => {
    const { member, move, mailTo } = await world();
    const ann = await member("ann@example.org");
    for (const password of ["wrong password", "", "x".repeat(200), 5, { a: 1 }]) {
      const { status, code } = await move(ann, "eve@example.org", password as string);
      expect([status, code], JSON.stringify(password)).toEqual([400, "INVALID_PASSWORD"]);
    }
    const none = await ann.call("POST", "/auth/change-email", { newEmail: "eve@example.org" });
    expect([none.status, none.json.code]).toEqual([400, "INVALID_PASSWORD"]);
    expect([mailTo("eve@example.org", /./), mailTo("ann@example.org", /change/)]).toEqual([[], []]);
  });

  test("the answer does not show whether an address has an account, and its owner is told", async () => {
    const { member, move, mailTo } = await world();
    const ann = await member("ann@example.org");
    await member("bob@example.org");
    const [taken, free] = [await move(ann, "bob@example.org"), await move(ann, "free@example.org")];
    expect([taken.status, taken.json]).toEqual([free.status, free.json]);
    expect(taken.link).toBeUndefined();
    expect(mailTo("bob@example.org", /already have an account/)).toHaveLength(1);
    // What the person who asked gets to see is the same for both.
    const warnings = mailTo("ann@example.org", /about to change/).map(({ text }) => text.replace(/bob|free/, "X"));
    expect(warnings).toHaveLength(2);
    expect(warnings[0]).toBe(warnings[1]);
  });

  test("temporary and wrong addresses are refused, and so are strangers", async () => {
    const { member, person, move, outbox } = await world();
    const ann = await member("ann@example.org");
    const before = outbox.length;
    expect((await move(ann, "ann@mailinator.com")).code).toBe("THROWAWAY_EMAIL");
    expect((await move(ann, "ann@example.org")).status).toBe(400);
    expect((await move(ann, "no address")).status).toBeGreaterThanOrEqual(400);
    expect((await move(person(), "new@example.org")).status).toBe(401);
    expect(outbox.length).toBe(before);
  });

  test("choosing a new password from the old mailbox stops it", async () => {
    const { member, person, move, mailTo } = await world();
    const eve = await member("ann@example.org"); // Eve uses Ann's open session, and knows her password.
    const { link } = await move(eve, "eve@example.org");
    const ann = person();
    await ann.call("POST", "/auth/request-password-reset", { email: "ann@example.org", redirectTo: "/account/" });
    const reset = /https?:\S+/.exec(mailTo("ann@example.org", /Choose a new password/).at(-1)!.text)![0];
    const token = new URL((await landing(ann, reset))!, "http://x").searchParams.get("token");
    expect((await ann.call("POST", "/auth/reset-password", { newPassword: "only Ann knows this", token })).status).toBe(200);
    expect(await landing(eve, link!)).toMatch(/error=change_elsewhere$/);
    expect((await ann.call("POST", "/auth/sign-in/email", { email: "ann@example.org", password: "only Ann knows this" })).status).toBe(200);
  });

  test("a link in the old mailbox for a new password ends with the change", async () => {
    const { member, person, move, mailTo } = await world();
    const ann = await member("ann@example.org");
    const { link } = await move(ann, "new@example.org");
    const eve = person(); // Eve can read the old mailbox.
    await eve.call("POST", "/auth/request-password-reset", { email: "ann@example.org", redirectTo: "/account/" });
    const reset = /https?:\S+/.exec(mailTo("ann@example.org", /Choose a new password/).at(-1)!.text)![0];
    const token = new URL((await landing(eve, reset))!, "http://x").searchParams.get("token");
    await ann.send(link!);
    expect((await eve.call("POST", "/auth/reset-password", { newPassword: "Eve was here first", token })).status).toBe(400);
  });

  test("an admin must give up the page first", async () => {
    const { member, move, outbox } = await world({ admins: ["boss@example.org"] });
    const boss = await member("boss@example.org");
    const before = outbox.length;
    expect((await move(boss, "new@example.org")).code).toBe("ADMIN_ADDRESS");
    expect(outbox.length).toBe(before);
  });
});

describe("a new password", () => {
  test("needs the old one, signs out everywhere else, and is told by mail", async () => {
    const { member, signIn, mailTo, PASSWORD } = await world();
    const ann = await member("ann@example.org");
    const { who: phone } = await signIn("ann@example.org");
    const change = (currentPassword: string, newPassword = "a brand new password") =>
      ann.call("POST", "/auth/change-password", { currentPassword, newPassword, revokeOtherSessions: true });
    expect((await change("wrong password")).json.code).toBe("INVALID_PASSWORD");
    expect((await change(PASSWORD, "short")).status).toBe(400);
    expect(mailTo("ann@example.org", /was changed/)).toEqual([]);
    expect(await whoAmI(phone)).toBe("ann@example.org");

    expect((await change(PASSWORD)).status).toBe(200);
    expect([await whoAmI(ann), await whoAmI(phone)]).toEqual(["ann@example.org", null]);
    expect(mailTo("ann@example.org", /was changed/)).toHaveLength(1);
    expect([(await signIn("ann@example.org")).status, (await signIn("ann@example.org", "a brand new password")).status]).toEqual([401, 200]);
  });

  test("a leaked one is refused wherever a password is chosen, and nowhere else", async () => {
    const asked: string[] = [];
    const isLeaked = async (password: string) => (asked.push(password), password.startsWith("leaked"));
    const { member, person, signUp, mailTo, signIn, outbox, PASSWORD } = await world({ isLeaked });
    const refused = await signUp(person(), "bob@example.org", "leaked password");
    expect([refused.status, refused.json.code, refused.json.message]).toEqual([400, "LEAKED_PASSWORD", expect.stringContaining("list of leaked passwords")]);
    expect(outbox).toEqual([]);

    const ann = await member("ann@example.org");
    const changed = await ann.call("POST", "/auth/change-password", { currentPassword: PASSWORD, newPassword: "leaked password", revokeOtherSessions: true });
    expect(changed.json.code).toBe("LEAKED_PASSWORD");
    await ann.call("POST", "/auth/request-password-reset", { email: "ann@example.org", redirectTo: "/account/" });
    const reset = /https?:\S+/.exec(mailTo("ann@example.org", /Choose a new password/).at(-1)!.text)![0];
    const token = new URL((await landing(ann, reset))!, "http://x").searchParams.get("token");
    const choose = (newPassword: string) => ann.call("POST", "/auth/reset-password", { newPassword, token });
    expect((await choose("leaked password")).json.code).toBe("LEAKED_PASSWORD");
    // The link still works, so they can try another one.
    expect((await choose("a brand new password")).status).toBe(200);

    asked.length = 0;
    expect((await signIn("ann@example.org", "leaked password")).status).toBe(401);
    expect((await signIn("nobody@example.org", "leaked password")).status).toBe(401);
    expect((await signUp(person(), "carl@example.org", "short")).status).toBe(400);
    expect(asked).toEqual([]);
  });

  test("a leaked password gets the same answer whether or not the address has an account", async () => {
    const { member, person, signUp } = await world({ isLeaked: async (password) => password.startsWith("leaked") });
    await member("ann@example.org");
    const [known, unknown] = [await signUp(person(), "ann@example.org", "leaked password"), await signUp(person(), "new@example.org", "leaked password")];
    expect([known.status, known.json]).toEqual([unknown.status, unknown.json]);
  });
});

describe("an account that only uses GitHub", () => {
  async function gitHubber() {
    const made = await world({ github: GITHUB });
    pretendGitHub("dev@example.org");
    const dev = made.person();
    await viaGitHub(dev);
    /** Makes it look as if they signed in some time ago. */
    const wait = (minutes: number) => made.server.db.prepare(`UPDATE "session" SET "createdAt" = ?`).run(new Date(Date.now() - minutes * 60_000).toISOString());
    return { ...made, dev, wait };
  }

  test("changes its address right after signing in, and stays the same account", async () => {
    const { dev, wait, move, person } = await gitHubber();
    expect(await facts(dev)).toEqual({ password: false, github: true, elsewhere: 0, mail: true });
    await dev.call("POST", "/sheets", { name: "Mine", source: "x" });
    wait(61);
    expect((await move(dev, "new@example.org", undefined)).code).toBe("SESSION_NOT_FRESH");
    wait(59);
    const { link } = await move(dev, "new@example.org", undefined);
    expect(await landing(dev, link!)).toBe("/account/?address=new");
    const again = person();
    await viaGitHub(again);
    expect([await whoAmI(again), (await again.call("GET", "/sheets")).json.sheets.length]).toEqual(["new@example.org", 1]);
  });

  test("gets a password by mail, and is then asked for it", async () => {
    const { dev, wait, mailTo, signIn } = await gitHubber();
    await dev.call("POST", "/auth/request-password-reset", { email: "dev@example.org", redirectTo: "/account/" });
    const reset = /https?:\S+/.exec(mailTo("dev@example.org", /Choose a new password/)[0]!.text)![0];
    const token = new URL((await landing(dev, reset))!, "http://x").searchParams.get("token");
    expect((await dev.call("POST", "/auth/reset-password", { newPassword: "a brand new password", token })).status).toBe(200);
    const { who } = await signIn("dev@example.org", "a brand new password");
    expect(await facts(who)).toEqual({ password: true, github: true, elsewhere: 0, mail: true });
    wait(1);
    expect((await who.call("POST", "/auth/delete-user", {})).json.code).toBe("INVALID_PASSWORD");
  });

  test("is only deleted right after signing in", async () => {
    const { dev, wait } = await gitHubber();
    wait(61);
    expect((await dev.call("POST", "/auth/delete-user", {})).json.code).toBe("SESSION_EXPIRED");
    wait(59);
    expect((await dev.call("POST", "/auth/delete-user", {})).status).toBe(200);
  });
});

describe("the settings", () => {
  test("say how someone signs in and where else, and can end that", async () => {
    const { member, person, signIn } = await world();
    const ann = await member("ann@example.org");
    expect(await facts(ann)).toEqual({ password: true, github: false, elsewhere: 0, mail: true });
    const { who: phone } = await signIn("ann@example.org");
    await signIn("ann@example.org");
    expect((await facts(ann)).elsewhere).toBe(2);
    expect((await ann.call("POST", "/auth/revoke-other-sessions", {})).status).toBe(200);
    expect([await whoAmI(ann), await whoAmI(phone), (await facts(ann)).elsewhere]).toEqual(["ann@example.org", null, 0]);
    expect((await person().call("GET", "/account")).status).toBe(401);
  });

  test("deleting an account needs its password", async () => {
    const { member, PASSWORD } = await world();
    const ann = await member("ann@example.org");
    for (const body of [{}, { password: "" }, { password: "wrong password" }]) {
      expect((await ann.call("POST", "/auth/delete-user", body)).json.code).toBe("INVALID_PASSWORD");
    }
    expect((await ann.call("POST", "/auth/delete-user", { password: PASSWORD })).status).toBe(200);
    expect(await whoAmI(ann)).toBeNull();
  });

  test("what this site does not use cannot be reached", async () => {
    const { member } = await world();
    const ann = await member("ann@example.org");
    for (const path of ["link-social", "unlink-account", "update-user", "revoke-session", "revoke-sessions", "get-access-token", "refresh-token"]) {
      expect((await ann.send(`/api/auth/${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })).status, path).toBe(404);
    }
    for (const path of ["list-sessions", "list-accounts", "account-info"]) expect((await ann.send(`/api/auth/${path}`)).status, path).toBe(404);
  });

  test("everything can be downloaded, but only what is one's own", async () => {
    const { member, person } = await world({ limits: { download: 2 } });
    const ann = await member("ann@example.org");
    const bob = await member("bob@example.org");
    await ann.call("POST", "/sheets", { name: "Shop", source: "@startuml\nclass Shop\n@enduml" });
    await ann.call("POST", "/sheets", { name: "Shop", source: "second" });
    const { id } = (await bob.call("POST", "/sheets", { name: "Bob's", source: "third" })).json.sheet;
    const { editKey } = (await bob.call("POST", `/sheets/${id}/links`, { edit: true })).json.access;
    await ann.call("POST", `/sheets/${id}/join`, { key: editKey });
    expect((await ann.call("GET", "/sheets")).json.sheets).toHaveLength(3);

    const answer = await ann.send("/api/download");
    expect([answer.status, answer.headers.get("content-type"), answer.headers.get("content-disposition")]).toEqual([200, "application/zip", 'attachment; filename="diagrams.zip"']);
    expect(answer.headers.get("cache-control")).toBe("no-store");
    const names = Buffer.from(await answer.arrayBuffer()).toString("latin1").match(/Shop(?: \(\d\))?\.puml|Bob/g)!;
    expect(names.sort()).toEqual(["Shop (2).puml", "Shop (2).puml", "Shop.puml", "Shop.puml"]);
    expect((await ann.send("/api/download")).status).toBe(200);
    expect((await ann.send("/api/download")).status).toBe(429);
    expect((await bob.send("/api/download")).status).toBe(200);
    expect((await person().send("/api/download")).status).toBe(401);
  });
});
