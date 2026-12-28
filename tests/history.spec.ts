import { expect, test, type Page } from "@playwright/test";
import { openSheet, person } from "./people.ts";

const code = (page: Page) => page.getByLabel("PlantUML code");
const failures: string[] = [];
test.beforeEach(() => void failures.splice(0));
test.afterEach(() => expect(failures).toEqual([]));

async function editLine(page: Page, line: string, text: string) {
  await page.locator(".cm-line", { hasText: line }).first().click();
  await page.keyboard.press("Home");
  await page.keyboard.press("Shift+End");
  await page.keyboard.insertText(text);
}
async function savedSheet(page: Page) {
  await openSheet(page);
  await expect(page.getByRole("button", { name: "History" })).toHaveCount(0);
  await page.getByRole("button", { name: "Save to my account" }).click();
  await expect(page.locator(".cell-link")).toContainText("Saved to your account");
}

test("an earlier version can be compared and brought back", async ({ browser }) => {
  const page = await person(browser, failures);
  await savedSheet(page);
  await editLine(page, "class Dog", "class Wolf");
  await editLine(page, "Cat -->", "Cat --> Wolf : flees");
  await expect(page.locator(".drawing svg")).toContainText("flees");
  await expect(page.locator(".cell-link")).toContainText("Saved to your account");

  await page.getByRole("button", { name: "History" }).click();
  const history = page.getByRole("dialog", { name: "History" });
  const versions = history.getByRole("list").getByRole("button");
  await expect(versions).toHaveCount(2);
  await expect(versions.nth(1)).toHaveAttribute("aria-current", "true");
  const [before, after] = [history.locator("figure").nth(0), history.locator("figure").nth(1)];
  await expect(before.locator(".is-changed", { hasText: "Dog" })).toBeVisible({ timeout: 15_000 });
  await expect(after.locator(".is-changed", { hasText: "Wolf" })).toBeVisible();
  await expect(before.locator(".is-changed", { hasText: "Cat" })).toHaveCount(0);
  await history.getByLabel("Code").check();
  await expect(history.locator("del")).toHaveText([/class Dog/, /chases/]);
  await expect(history.locator("ins")).toHaveText([/class Wolf/, /flees/]);

  await versions.nth(0).click();
  await expect(history.getByRole("combobox")).toHaveValue("before");
  await expect(history.getByRole("button", { name: "Restore version 2" })).toBeDisabled();
  await versions.nth(1).click();
  await history.getByRole("button", { name: "Restore version 1" }).click();
  await expect(history).toHaveCount(0);
  await expect(code(page)).toContainText("class Dog");
  await expect(code(page)).not.toContainText("Wolf");
  await expect(page.locator(".drawing svg")).toContainText("chases");

  await expect(page.getByRole("button", { name: "History" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(versions).toHaveCount(3);
  await expect(versions.nth(0)).toContainText("brought back version 1");
  await versions.nth(1).click();
  await history.getByRole("button", { name: "Restore version 2" }).click();
  await expect(code(page)).toContainText("Cat --> Wolf : flees");
  await page.reload();
  await expect(code(page)).toContainText("Cat --> Wolf : flees");
});

test("history follows other editors, and view links do not show it", async ({ browser }) => {
  const owner = await person(browser, failures);
  await savedSheet(owner);
  await owner.getByRole("button", { name: "Share" }).click();
  await owner.getByLabel("Anyone with the link can view").click();
  await owner.getByRole("button", { name: "Make an edit link" }).click();
  const edit = await owner.getByLabel("Edit link", { exact: true }).inputValue();
  await owner.keyboard.press("Escape");

  const viewer = await openSheet(await person(browser, failures, { account: false }), edit.split("#")[0]);
  await expect(viewer.getByRole("button", { name: "Make a copy" })).toBeVisible();
  await expect(viewer.getByRole("button", { name: "History" })).toHaveCount(0);

  await owner.getByRole("button", { name: "History" }).click();
  const history = owner.getByRole("dialog", { name: "History" });
  await expect(history.getByRole("list").getByRole("button")).toHaveCount(1);
  const friend = await openSheet(await person(browser, failures), edit);
  await editLine(friend, "class Dog", "class Hamster");
  await expect(history.getByRole("list").getByRole("button").first()).toContainText("Someone with the edit link");
  await expect(history.locator("figure").nth(1).locator(".is-changed", { hasText: "Hamster" })).toBeVisible({ timeout: 15_000 });
  await owner.keyboard.press("Escape");
  await expect(history).toHaveCount(0);

  for (const page of [owner, friend]) {
    await page.setViewportSize({ width: 375, height: 700 });
    expect(await page.locator(".bar").evaluate((bar) => bar.scrollWidth <= innerWidth)).toBe(true);
  }
  await owner.getByRole("button", { name: "History" }).click();
  await expect(history.locator("figure").nth(0).locator(".participant, .entity").first()).toBeInViewport({ timeout: 15_000 });
  const second = history.locator("figure").nth(1).locator(".participant, .entity").first();
  await second.scrollIntoViewIfNeeded();
  await expect(second).toBeInViewport();
});
