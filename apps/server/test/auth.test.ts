import { afterEach, describe, expect, test, vi } from "vitest";
import { isThrowaway } from "../src/email-rules.ts";
import { startWorld, type Person } from "./people.ts";

const running: { close(): Promise<void> }[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(running.splice(0).map((server) => server.close()));
});
async function world(options: Parameters<typeof startWorld>[0] = {}) {
  const made = await startWorld(options);
  running.push(made.server);
  return made;
}
const whoAmI = async (who: Person) => (await who.call("GET", "/auth/get-session")).json?.user?.email ?? null;

describe("email and password", () => {
  test("an account works only after its address is confirmed", async () => {
    const { person, signUp, outbox, linkIn, PASSWORD } = await world();
    const ann = person();
    expect((await signUp(ann, "Ann@Example.org")).status).toBe(200);
    expect(await whoAmI(ann)).toBeNull();
    const early = await ann.call("POST", "/auth/sign-in/email", { email: "ann@example.org", password: PASSWORD });
    expect([early.status, early.json.code]).toEqual([403, "EMAIL_NOT_VERIFIED"]);
    expect(outbox.every((mail) => mail.to === "ann@example.org")).toBe(true);
    const opened = await ann.send(linkIn(outbox[0]));
    expect([opened.status, opened.headers.get("location")]).toEqual([302, "/account/"]);
    expect(await whoAmI(ann)).toBe("ann@example.org");

    const later = person();
    expect((await later.call("POST", "/auth/sign-in/email", { email: "ann@example.org", password: "wrong password" })).status).toBe(401);
    expect((await later.call("POST", "/auth/sign-in/email", { email: "ann@example.org", password: PASSWORD })).status).toBe(200);
    expect(await whoAmI(later)).toBe("ann@example.org");
    await later.call("POST", "/auth/sign-out", {});
    expect(await whoAmI(later)).toBeNull();
  });

  test("temporary addresses and short passwords are refused", async () => {
    const { person, signUp, outbox } = await world({ blockedDomains: ["burner.example"] });
    for (const email of ["a@mailinator.com", "a@x.mailinator.com", "a@yopmail.com", "a@guerrillamail.com", "a@10minutemail.com", "a@MAILINATOR.com", "a@burner.example", "a@mx.burner.example"]) {
      const answer = await signUp(person(), email);
      expect([answer.status, answer.json.message], email).toEqual([403, expect.stringContaining("Temporary email")]);
    }
    expect((await signUp(person(), "a@example.org", "short")).status).toBe(400);
    expect(outbox).toEqual([]);
  });

  test("ordinary addresses are not mistaken for temporary ones", () => {
    for (const domain of ["gmail.com", "outlook.com", "proton.me", "icloud.com", "yahoo.co.uk", "uom.lk", "users.noreply.github.com", "example.org"]) {
      expect(isThrowaway(`someone.name+tag@${domain}`), domain).toBe(false);
    }
  });

  test("signing up twice looks the same, and only tells the owner", async () => {
    const { person, member, signUp, outbox } = await world();
    await member("ann@example.org");
    const again = await signUp(person(), "ann@example.org", "another long password");
    const fresh = await signUp(person(), "new@example.org", "another long password");
    expect([again.status, Object.keys(again.json.user).sort()]).toEqual([fresh.status, Object.keys(fresh.json.user).sort()]);
    expect(outbox.at(-2)).toMatchObject({ to: "ann@example.org", subject: "You already have an account" });
  });

  test("a password reset works once and signs out everywhere else", async () => {
    const { person, member, outbox, PASSWORD } = await world();
    const ann = await member("ann@example.org");
    const helper = person();
    await helper.call("POST", "/auth/request-password-reset", { email: "nobody@example.org", redirectTo: "/account/" });
    const before = outbox.length;
    await helper.call("POST", "/auth/request-password-reset", { email: "ann@example.org", redirectTo: "/account/" });
    expect(outbox.length).toBe(before + 1);
    const link = /https?:\S+/.exec(outbox.at(-1)!.text)![0];
    const token = new URL((await helper.send(link)).headers.get("location")!, "http://x").searchParams.get("token");
    const reset = (newPassword: string) => helper.call("POST", "/auth/reset-password", { newPassword, token });
    expect((await reset("a brand new password")).status).toBe(200);
    expect((await reset("yet another password")).status).toBe(400);
    expect(await whoAmI(ann)).toBeNull();
    const signIn = (password: string) => person().call("POST", "/auth/sign-in/email", { email: "ann@example.org", password });
    expect([(await signIn(PASSWORD)).status, (await signIn("a brand new password")).status]).toEqual([401, 200]);
  });

  test("links in mail cannot send people to another site", async () => {
    const { person } = await world();
    const answer = await person().call("POST", "/auth/sign-up/email", {
      name: "x", email: "a@example.org", password: "a long enough password", callbackURL: "https://evil.example/",
    });
    expect(answer.status).toBe(403);
  });

  test("guessing passwords runs into a limit, and a made-up address header does not help", async () => {
    const { person } = await world({ limits: { auth: true } });
    const codes: number[] = [];
    for (let i = 0; i < 14; i++) {
      const headers = { "x-forwarded-for": `9.9.9.${i}`, "x-diagramdesk-address": `8.8.8.${i}` };
      codes.push((await person().call("POST", "/auth/sign-in/email", { email: "a@example.org", password: `guess number ${i}` }, headers)).status);
    }
    expect(codes.slice(0, 10).every((code) => code === 401)).toBe(true);
    expect(codes.slice(10).every((code) => code === 429)).toBe(true);
  });

  test("without a mail service, email sign-up is off", async () => {
    const { person, signUp } = await world({ outbox: undefined });
    expect((await person().call("GET", "/options")).json).toEqual({ email: false, github: false });
    expect((await signUp(person(), "a@example.org")).status).toBe(400);
    expect((await person().call("GET", "/outbox")).status).toBe(404);
  });
});

test("sign-ups nobody confirmed, and old sessions, are deleted", async () => {
  const { member, person, signUp, server } = await world();
  await member("ann@example.org");
  await signUp(person(), "never@example.org");
  const left = (table: string) => server.db.prepare(`SELECT count(*) AS n FROM "${table}"`).get()!.n;
  const day = 24 * 60 * 60 * 1000;
  server.tidy(Date.now() + 6 * day);
  expect([left("user"), left("account"), left("session")]).toEqual([2, 2, 1]);
  server.tidy(Date.now() + 8 * day);
  expect([left("user"), left("account"), left("session")]).toEqual([1, 1, 1]);
  server.tidy(Date.now() + 31 * day);
  expect([left("user"), left("session")]).toEqual([1, 0]);
});

describe("GitHub", () => {
  const github = { clientId: "id", clientSecret: "secret" };
  /** Stands in for github.com, and lets every other request through. */
  function pretend(email: string, verified = true, id = 7) {
    const real = globalThis.fetch;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.startsWith("https://github.com/login/oauth/access_token")) return Response.json({ access_token: "t", token_type: "bearer", scope: "" });
      if (url === "https://api.github.com/user") return Response.json({ id, login: "someone", name: "Some One", email, avatar_url: "" });
      if (url === "https://api.github.com/user/emails") return Response.json([{ email, primary: true, verified, visibility: null }]);
      if (/^https:\/\/([^/]+\.)?github\.com/.test(url)) throw new Error(`Unexpected request to ${url}`);
      return real(input, init);
    });
  }
  async function viaGitHub(who: Person) {
    const start = await who.call("POST", "/auth/sign-in/social", { provider: "github", callbackURL: "/account/", errorCallbackURL: "/account/" });
    const state = new URL(start.json.url).searchParams.get("state");
    const back = await who.send(`/api/auth/callback/github?code=abc&state=${state}`);
    return back.headers.get("location")!;
  }

  test("keeps no name, picture, address, browser or GitHub access", async () => {
    const { person, server } = await world({ github });
    pretend("dev@example.org");
    expect(await viaGitHub(person())).toBe("/account/");
    const rows = (table: string) => server.db.prepare(`SELECT * FROM "${table}"`).all();
    expect(rows("user")).toMatchObject([{ email: "dev@example.org", name: "", image: null }]);
    expect(rows("account")).toMatchObject([{ providerId: "github", accountId: "7", accessToken: null, refreshToken: null, idToken: null, scope: null }]);
    expect(rows("session")).toMatchObject([{ ipAddress: null, userAgent: null }]);
  });

  test("signs in, and again later as the same person", async () => {
    const { person } = await world({ github });
    pretend("dev@example.org");
    const [one, two] = [person(), person()];
    expect(await viaGitHub(one)).toBe("/account/");
    expect(await whoAmI(one)).toBe("dev@example.org");
    await one.call("POST", "/sheets", { name: "Mine", source: "x" });
    await viaGitHub(two);
    expect((await two.call("GET", "/sheets")).json.sheets).toHaveLength(1);
  });

  test("a temporary or unconfirmed address is refused here too", async () => {
    const { person } = await world({ github });
    pretend("dev@mailinator.com");
    const one = person();
    expect(await viaGitHub(one)).toContain("throwaway_email");
    expect(await whoAmI(one)).toBeNull();
    vi.restoreAllMocks();
    pretend("dev@example.org", false, 8);
    const two = person();
    await viaGitHub(two);
    expect(await whoAmI(two)).toBeNull();
  });

  test("an unconfirmed sign-up cannot lie in wait for the real owner", async () => {
    const { person, signUp, PASSWORD } = await world({ github });
    await signUp(person(), "victim@example.org");
    pretend("victim@example.org");
    const victim = person();
    await viaGitHub(victim);
    const attacker = person();
    await attacker.call("POST", "/auth/sign-in/email", { email: "victim@example.org", password: PASSWORD });
    expect(await whoAmI(attacker)).toBeNull();
  });

  test("a confirmed email account and GitHub become one account", async () => {
    const { member, person } = await world({ github });
    const ann = await member("ann@example.org");
    await ann.call("POST", "/sheets", { name: "Mine", source: "x" });
    pretend("ann@example.org");
    const again = person();
    await viaGitHub(again);
    expect((await again.call("GET", "/sheets")).json.sheets).toHaveLength(1);
  });
});
