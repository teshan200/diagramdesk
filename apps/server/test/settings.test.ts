import { describe, expect, test, vi } from "vitest";
import { readSettings } from "../src/settings.ts";
import { visitors } from "../src/visitors.ts";

const real = { PUBLIC_URL: "https://diagrams.example.com", TRUST_PROXY: "1" };

describe("settings", () => {
  test("nothing is needed on your own computer", () => {
    const { problems, options } = readSettings({});
    expect(problems).toBeNull();
    expect(options).toMatchObject({ host: "127.0.0.1", port: 8080, url: undefined, proxies: 0 });
    expect(readSettings({ PUBLIC_URL: "http://localhost:8080", HOST: "0.0.0.0" }).problems).toBeNull();
  });

  test("a real server starts with the right settings", () => {
    const { problems, options, mail } = readSettings({
      ...real, PUBLIC_URL: "https://diagrams.example.com/", HOST: "0.0.0.0", TRUST_PROXY: "2",
      SMTP_URL: "smtps://user:p%40ss@mail.example.com", MAIL_FROM: "Diagram Desk <hello@example.com>",
    });
    expect(problems).toBeNull();
    expect(options).toMatchObject({ url: "https://diagrams.example.com", proxies: 2 });
    expect(mail).toEqual({ url: "smtps://user:p%40ss@mail.example.com", from: "Diagram Desk <hello@example.com>" });
  });

  test.each([
    [{ HOST: "0.0.0.0" }, "PUBLIC_URL is missing"],
    [{ TRUST_PROXY: "1" }, "PUBLIC_URL is needed"],
    [{ PUBLIC_URL: "http://diagrams.example.com" }, "https://"],
    [{ PUBLIC_URL: "http://localhost.example.com" }, "https://"],
    [{ PUBLIC_URL: "http://localhost:8080", TRUST_PROXY: "1" }, "https://"],
    [{ PUBLIC_URL: "diagrams.example.com" }, "full address"],
    [{ PUBLIC_URL: "https://example.com/diagrams" }, "nothing after it"],
    [{ ...real, TRUST_PROXY: "true" }, "TRUST_PROXY must be"],
    [{ ...real, TRUST_PROXY: "-1" }, "TRUST_PROXY must be"],
    [{ PORT: "http" }, "PORT must be"],
    [{ AUTH_SECRET: "secret" }, "AUTH_SECRET must have"],
    [{ GITHUB_CLIENT_ID: "id" }, "GITHUB_CLIENT_SECRET"],
    [{ SMTP_URL: "mail.example.com", MAIL_FROM: "a@example.com" }, "SMTP_URL must look like"],
    [{ SMTP_URL: "smtps://mail.example.com" }, "MAIL_FROM is needed"],
    [{ SMTP_URL: "smtps://mail.example.com", MAIL_FROM: "Diagram Desk" }, "MAIL_FROM must be"],
    [{ ADMIN_EMAILS: "me@example.org, boss" }, "ADMIN_EMAILS must be"],
    [{ MESSAGES_TO: "me" }, "MESSAGES_TO must be"],
    [{ HTTPS_DAYS: "forever" }, "HTTPS_DAYS must be"],
    [{ BACKUP_DAYS: "some" }, "BACKUP_DAYS must be"],
    [{ CHECK_LEAKED_PASSWORDS: "maybe" }, "CHECK_LEAKED_PASSWORDS must be"],
    [{ ACCOUNT_MB: "0" }, "ACCOUNT_MB must be"],
  ])("%j is refused", (env, message) => {
    expect(readSettings(env).problems).toEqual([expect.stringContaining(message)]);
  });

  test("leaked passwords are looked for unless that is turned off", () => {
    const checks = (CHECK_LEAKED_PASSWORDS?: string) => readSettings({ CHECK_LEAKED_PASSWORDS }).checkLeaks;
    expect([checks(), checks(""), checks("on"), checks("off"), checks(" OFF ")]).toEqual([true, true, true, false, false]);
  });

  test("everything wrong is named at once", () => {
    expect(readSettings({ HOST: "0.0.0.0", PORT: "0.5", TRUST_PROXY: "yes" }).problems).toHaveLength(3);
  });
});

describe("who a request comes from", () => {
  const from = (proxies: number, caller: string, forwarded?: string) => {
    const warn = vi.fn();
    const address = visitors(proxies, warn)(caller, forwarded);
    return [address, warn.mock.calls.length];
  };

  test("without a proxy, a made-up address is ignored", () => {
    expect(from(0, "203.0.113.5")).toEqual(["203.0.113.5", 0]);
    expect(from(0, "203.0.113.5", "9.9.9.9")).toEqual(["203.0.113.5", 0]);
  });
  test("a proxy nobody mentioned is noticed, once", () => {
    const warn = vi.fn();
    const visitor = visitors(0, warn);
    for (const last of [1, 2, 3]) expect(visitor("127.0.0.1", `198.51.100.${last}`)).toBe("127.0.0.1");
    expect(warn.mock.calls).toEqual([[expect.stringContaining("TRUST_PROXY is not set")]]);
    expect(from(0, "::ffff:172.18.0.2", "198.51.100.1")[1]).toBe(1);
  });
  test("one proxy", () => {
    expect(from(1, "127.0.0.1", "198.51.100.7")).toEqual(["198.51.100.7", 0]);
    expect(from(1, "127.0.0.1", "9.9.9.9, 198.51.100.7")).toEqual(["198.51.100.7", 1]);
    expect(from(1, "127.0.0.1", "198.51.100.7:51234")).toEqual(["198.51.100.7", 0]);
  });
  test("two proxies", () => {
    expect(from(2, "127.0.0.1", "198.51.100.7, 172.70.1.1")).toEqual(["198.51.100.7", 0]);
    expect(from(2, "127.0.0.1", "9.9.9.9, 198.51.100.7, 172.70.1.1")).toEqual(["198.51.100.7", 1]);
  });
  test("fewer proxies than expected are noticed, and nonsense is not used", () => {
    expect(from(2, "127.0.0.1", "198.51.100.7")).toEqual(["198.51.100.7", 1]);
    expect(from(1, "127.0.0.1")).toEqual(["127.0.0.1", 1]);
    expect(from(1, "127.0.0.1", "not an address")).toEqual(["127.0.0.1", 0]);
    expect(from(1, "127.0.0.1", "[2001:db8:1:2:3::4]:443")).toEqual(["2001:db8:1:2", 0]);
  });
});
