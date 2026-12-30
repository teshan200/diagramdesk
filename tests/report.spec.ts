import { expect, test } from "@playwright/test";
import { check } from "./axe.ts";
import { openSheet, person, SITE } from "./people.ts";

test("a visitor reports a shared diagram, and its owner sees when it is taken down", async ({ browser }) => {
  const failures: string[] = [];
  const ann = await person(browser, failures);
  const { sheet } = await (await ann.request.post("/api/sheets", { data: { name: "Pets", source: "A -> B" } })).json();
  await ann.request.post(`/api/sheets/${sheet.id}/links`, { data: { public: true } });
  const visitor = await person(browser, failures, { account: false });
  await openSheet(visitor, `/s/${sheet.id}`);
  await check(visitor, "shared sheet with a report link");
  await visitor.setViewportSize({ width: 375, height: 760 });
  await expect(visitor.getByText("View only, updates live").last()).toBeInViewport();
  await visitor.getByRole("link", { name: "Report", exact: true }).click();
  await expect(visitor.getByRole("heading", { name: "Report a diagram" })).toBeVisible();
  await visitor.getByLabel("What is wrong with it").fill(`Shows an address ${sheet.id}`);
  await visitor.getByRole("button", { name: "Send report" }).click();
  await expect(visitor.getByText("Your report was sent.")).toBeFocused();
  const mails: { subject: string; text: string }[] = await (await visitor.request.get(`${SITE}/api/outbox`)).json();
  expect(mails.find((mail) => mail.text.includes(`Shows an address ${sheet.id}`))?.subject).toContain("Report");

  // The owner's commands work on the database file, which this server does not have.
  await ann.route(`**/api/sheets/${sheet.id}`, async (route) => {
    const answer = await route.fetch();
    const body = await answer.json();
    await route.fulfill({ response: answer, json: { ...body, access: { role: "owner", public: false, editKey: null, takenDown: true } } });
  });
  await openSheet(ann, `/s/${sheet.id}`);
  await expect(ann.getByRole("link", { name: "Report", exact: true })).toHaveCount(0);
  await ann.getByRole("button", { name: "Share" }).click();
  await expect(ann.getByRole("dialog", { name: "Share" })).toContainText("has taken this sheet down");
  await check(ann, "taken down sheet");
  await ann.getByRole("link", { name: "terms" }).click();
  await expect(ann.getByRole("heading", { name: "What is not allowed" })).toBeVisible();
  expect(failures).toEqual([]);
});

test("a blocked person is told so", async ({ page }) => {
  await page.goto("/account/?error=blocked");
  await expect(page.getByRole("alert")).toContainText("This account is blocked.");
});
