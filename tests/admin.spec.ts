import { expect, test } from "@playwright/test";
import { check } from "./axe.ts";
import { newEmail, person, signUp } from "./people.ts";

test("an admin handles a report, an account and the log", async ({ browser }) => {
  const failures: string[] = [];
  const ann = await person(browser, failures, { account: false });
  const email = await signUp(ann, newEmail());
  const name = `Office plan ${Date.now()}`;
  const { sheet } = await (await ann.request.post("/api/sheets", { data: { name, source: "A -> B" } })).json();
  await ann.request.post(`/api/sheets/${sheet.id}/links`, { data: { public: true } });
  await ann.request.post("/api/messages", { data: { message: "This shows my home address.", email: "sam@example.org", diagram: sheet.id } });
  await ann.goto("/admin/");
  await expect(ann.getByRole("heading", { name: "There is nothing here" })).toBeVisible();

  const boss = await person(browser, failures, { account: false });
  await boss.goto("/admin/");
  await expect(boss.getByText("Sign in first.")).toBeVisible();
  await signUp(boss, "admin@example.org");
  await boss.goto("/account/");
  await boss.getByRole("link", { name: "Admin" }).click();
  const report = boss.getByRole("listitem").filter({ hasText: name });
  await expect(report).toContainText("This shows my home address.");
  await check(boss, "admin, reports");
  if (process.env.SHOTS) await boss.screenshot({ path: `${process.env.SHOTS}/admin-reports.png` });
  await boss.setViewportSize({ width: 320, height: 700 });
  expect(await boss.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  if (process.env.SHOTS) await boss.screenshot({ path: `${process.env.SHOTS}/admin-phone.png` });
  await boss.setViewportSize({ width: 1200, height: 800 });

  await report.getByRole("button", { name: "Take down" }).click();
  const question = boss.getByRole("dialog");
  await question.getByLabel("Reason").fill("Private address");
  await check(boss, "admin, question");
  if (process.env.SHOTS) await boss.screenshot({ path: `${process.env.SHOTS}/admin-question.png` });
  await question.getByRole("button", { name: "Take down" }).click();
  await expect(boss.getByText(`Took down: ${name}.`)).toBeVisible();
  await expect(boss.getByRole("heading", { name: "Reports" })).toBeFocused();
  await expect(report).toHaveCount(0);

  await boss.getByRole("link", { name: "Diagrams", exact: true }).click();
  await boss.getByRole("searchbox").fill(name);
  await boss.getByRole("button", { name: "Search" }).click();
  await expect(boss.getByRole("listitem")).toHaveCount(1);
  await expect(boss.getByRole("listitem")).toContainText("Taken down");
  await check(boss, "admin, diagrams");
  if (process.env.SHOTS) await boss.screenshot({ path: `${process.env.SHOTS}/admin-diagrams.png` });

  await boss.getByRole("link", { name: "Accounts" }).click();
  if (process.env.SHOTS) await (expect(boss.getByRole("listitem").first()).toBeVisible(), boss.waitForTimeout(500));
  if (process.env.SHOTS) await boss.screenshot({ path: `${process.env.SHOTS}/admin-accounts.png` });
  await boss.getByRole("searchbox").fill(email);
  await boss.getByRole("button", { name: "Search" }).click();
  await expect(boss.getByRole("listitem")).toHaveCount(1);
  await boss.getByRole("button", { name: `Delete ${email}` }).click();
  await expect(question.getByRole("button", { name: "Delete for good" })).toBeDisabled();
  await question.getByLabel("Type the email address").fill(email);
  await expect(question.getByRole("button", { name: "Delete for good" })).toBeEnabled();
  await boss.keyboard.press("Escape");
  await boss.getByRole("button", { name: `Block ${email}` }).click();
  await question.getByRole("button", { name: "Block" }).click();
  await expect(boss.getByRole("listitem")).toContainText("Blocked");
  expect((await ann.request.get("/api/sheets")).status()).toBe(401);
  await check(boss, "admin, accounts");

  await boss.getByRole("link", { name: "Log" }).click();
  await expect(boss.getByRole("listitem").filter({ hasText: `Blocked ${email}` })).toContainText("by admin@example.org");
  await expect(boss.getByRole("listitem").filter({ hasText: "Private address" }).first()).toContainText(`Took down ${name}`);
  await check(boss, "admin, log");
  if (process.env.SHOTS) await boss.screenshot({ path: `${process.env.SHOTS}/admin-log.png` });
  expect(failures).toEqual([]);
});
