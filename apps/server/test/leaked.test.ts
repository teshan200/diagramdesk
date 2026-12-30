import { afterEach, expect, test, vi } from "vitest";
import { leakCheck } from "../src/leaked.ts";

afterEach(() => void vi.restoreAllMocks());

// The hash of "password" is 5BAA61E4C9B93F3F0682250B6CF8331B7EE68FD8.
const REST = "1E4C9B93F3F0682250B6CF8331B7EE68FD8";
const answering = (text: string, status = 200) => vi.fn<typeof fetch>(async () => new Response(text, { status }));

test("a leaked password is found, and only the start of its hash is sent", async () => {
  const ask = answering(`0018A45C4D1DEF81644B54AB7F969B88D65:3\r\n${REST}:9545824\r\nFFF:1`);
  expect(await leakCheck(ask)("password")).toBe(true);
  const [address, init] = ask.mock.calls[0]!;
  expect(address).toBe("https://api.pwnedpasswords.com/range/5BAA6");
  expect(JSON.stringify([address, init])).not.toMatch(/password"|1E4C9/i);
  expect(await leakCheck(ask)("another password")).toBe(false);
});

test("made-up lines, which have a count of 0, are not leaks", async () => {
  expect(await leakCheck(answering(`${REST}:0\r\n`))("password")).toBe(false);
});

test("nobody is kept out while the service is down, wrong or slow", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  expect(await leakCheck(answering("no", 503))("password")).toBe(false);
  expect(await leakCheck(async () => Promise.reject(new TypeError("fetch failed")))("password")).toBe(false);
  const silent: typeof fetch = (_, init) => new Promise((_, reject) => init!.signal!.addEventListener("abort", () => reject(init!.signal!.reason)));
  const start = performance.now();
  expect(await leakCheck(silent)("password")).toBe(false);
  expect(performance.now() - start).toBeLessThan(4000);
  expect(log).toHaveBeenCalledTimes(3);
  expect(JSON.stringify(log.mock.calls)).not.toMatch(/5BAA6|"password"/i);
});
