import { afterEach, expect, test } from "vitest";
import { gate, Guesses } from "../src/guesses.ts";
import { startWorld, type Person } from "./people.ts";

const running: { close(): Promise<void> }[] = [];
afterEach(async () => void (await Promise.all(running.splice(0).map((server) => server.close()))));

/** A server behind one proxy, with limits on, where everyone can have an address of their own. */
async function world(options: Parameters<typeof startWorld>[0] = {}) {
  const made = await startWorld({ proxies: 1, limits: { auth: true }, ...options });
  running.push(made.server);
  let last = 0;
  const post = (who: Person, path: string, body: unknown) =>
    who.call("POST", `/auth/${path}`, body, { "x-forwarded-for": `198.51.${last >> 8}.${last++ & 255}` });
  const signIn = (who: Person, password: string, email = "ann@example.org") => post(who, "sign-in/email", { email, password });
  return { ...made, post, signIn };
}

test("guesses from many addresses are stopped, and the owner still gets in", async () => {
  const { member, person, signIn, post, outbox, PASSWORD } = await world();
  const ann = await member("ann@example.org");
  await ann.call("POST", "/auth/sign-out", {});

  const codes = (await Promise.all(Array.from({ length: 25 }, (_, i) => signIn(person(), `guess number ${i}`)))).map(({ status }) => status);
  expect([codes.filter((code) => code === 401).length, codes.filter((code) => code === 429).length]).toEqual([10, 15]);
  const refused = await signIn(person(), PASSWORD, "ANN@example.org");
  expect([refused.status, refused.json.code]).toEqual([429, "TOO_MANY_GUESSES"]);

  // A browser that has been in the account before.
  expect((await signIn(ann, PASSWORD)).status).toBe(200);
  // Any other browser, by way of the mailbox.
  const phone = person();
  await post(phone, "request-password-reset", { email: "ann@example.org", redirectTo: "/account/" });
  const link = /https?:\S+/.exec(outbox.at(-1)!.text)![0];
  const token = new URL((await phone.send(link)).headers.get("location")!, "http://x").searchParams.get("token");
  expect((await post(phone, "reset-password", { newPassword: "a brand new password", token })).status).toBe(200);
  expect((await signIn(phone, "a brand new password")).status).toBe(200);
  expect((await signIn(person(), "a brand new password")).status).toBe(429);
});

test("a known browser can guess no more than others, and its mark fits no other account", async () => {
  const { member, signIn } = await world();
  const eve = await member("eve@example.org");
  await member("ann@example.org");
  const tries = async (email: string) => {
    const codes: number[] = [];
    for (let i = 0; i < 12; i++) codes.push((await signIn(eve, `guess number ${i}`, email)).status);
    return codes.filter((code) => code === 401).length;
  };
  expect(await tries("eve@example.org")).toBe(10);
  expect(await tries("ann@example.org")).toBe(10);
});

test("an address without an account is refused in the same way", async () => {
  const { person, signIn } = await world();
  let last;
  for (let i = 0; i < 11; i++) last = await signIn(person(), `guess number ${i}`, "nobody@example.org");
  expect([last!.status, last!.json.code]).toEqual([429, "TOO_MANY_GUESSES"]);
});

test("right passwords are not counted, and the count ends", () => {
  let now = 0;
  const guesses = new Guesses("secret", () => now);
  for (let i = 0; i < 50; i++) {
    expect(guesses.start("ann@example.org")).toBe(true);
    guesses.takeBack("ann@example.org");
  }
  for (let i = 0; i < 10; i++) guesses.start("ann@example.org");
  expect(guesses.start("ann@example.org")).toBe(false);
  expect(guesses.start("ann@example.org", "made.up")).toBe(false);
  now += 15 * 60 * 1000;
  expect(guesses.start("ann@example.org")).toBe(true);
});

test("only a few passwords are checked at once", async () => {
  const run = gate(2, 3);
  let [running, most] = [0, 0];
  const work = async () => {
    most = Math.max(most, ++running);
    await new Promise((resolve) => setTimeout(resolve, 5));
    running--;
    return "done";
  };
  const answers = await Promise.all(Array.from({ length: 8 }, () => run(work)));
  expect([most, answers.filter((answer) => answer === "done").length, answers.filter((answer) => answer === null).length]).toEqual([2, 5, 3]);
  // Someone who goes first gets in, and is done before the crowd that came earlier.
  const order: string[] = [];
  const named = (name: string) => () => work().then(() => order.push(name));
  await Promise.all([...["a", "b", "c", "d", "e", "refused"].map((name) => run(named(name))), run(named("owner"), true)]);
  expect(order.toSorted()).toEqual(["a", "b", "c", "d", "e", "owner"]);
  expect(order.indexOf("owner")).toBeLessThan(4);
  await expect(run(() => Promise.reject(new Error("no")))).rejects.toThrow("no");
  expect(await run(work)).toBe("done");
});

test("answers do not wait for mail, so their timing shows nothing, and a stopping server finishes it", async () => {
  const sent: string[] = [];
  const sendMail = async ({ to }: { to: string }) => {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    sent.push(to);
  };
  const { server, person, post } = await world({ outbox: undefined, sendMail });
  const signUp = (email: string) => post(person(), "sign-up/email", { name: "x", email, password: "a long enough password" });
  await signUp("ann@example.org");
  server.db.exec(`UPDATE "user" SET "emailVerified" = 1`);
  const time = async (work: () => Promise<{ status: number }>) => {
    const start = performance.now();
    expect((await work()).status).toBe(200);
    return performance.now() - start;
  };
  const reset = (email: string) => post(person(), "request-password-reset", { email, redirectTo: "/account/" });
  for (const ask of [reset, signUp]) {
    const [known, unknown] = [await time(() => ask("ann@example.org")), await time(() => ask("new@example.org"))];
    expect(Math.min(known, unknown)).toBeGreaterThan(240);
    expect(Math.max(known, unknown)).toBeLessThan(900);
  }
  await running.pop()!.close();
  expect(sent).toEqual(["ann@example.org", "ann@example.org", "ann@example.org", "new@example.org"]);
});
