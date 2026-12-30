import { expect, test } from "@playwright/test";
import { check } from "./axe.ts";
import { openSheet, person } from "./people.ts";

const failures: string[] = [];
test.beforeEach(() => void failures.splice(0));
test.afterEach(() => expect(failures).toEqual([]));

test("pages to read", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".drawing svg")).toBeVisible();
  await check(page, "landing page");
  for (const path of ["privacy", "terms", "about/?report=abc", "connect", "account"]) {
    await page.goto(path.includes("?") ? `/${path}` : `/${path}/`);
    await expect(page.getByRole("heading").first()).toBeVisible();
    await check(page, path);
  }
  await page.getByRole("button", { name: "Create an account" }).click();
  await check(page, "sign up");
  await page.goto("/s/nothing-here");
  await expect(page.getByRole("heading").first()).toBeVisible();
  await check(page, "missing sheet");
});

test("the editor and its menus", async ({ page }) => {
  await openSheet(page);
  await check(page, "editor");
  for (const menu of ["New", "Open", "Export", "Share"]) {
    await page.getByRole("button", { name: menu, exact: true }).click();
    await check(page, `${menu} menu`);
    await page.keyboard.press("Escape");
  }
  await page.keyboard.press("ControlOrMeta+k");
  await check(page, "find an action");
  await page.keyboard.type("zebra");
  await check(page, "find an action, nothing found");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Open", exact: true }).click();
  await page.getByRole("menuitem", { name: "A PlantUML link" }).click();
  await page.getByLabel("Link", { exact: true }).fill("nothing");
  await page.keyboard.press("Enter");
  await check(page, "open link");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Export" }).click();
  await page.getByRole("menuitem", { name: "PlantUML link" }).click();
  await check(page, "export link");
});

test("the tools on the drawing and in the code", async ({ page }) => {
  await openSheet(page);
  await page.locator('.participant-head[data-qualified-name="Desk"]').click();
  await check(page, "shape tools");
  await page.getByRole("button", { name: "Colour" }).click();
  await check(page, "colour menu");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Connect" }).click();
  await check(page, "connect menu");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Rename" }).click();
  await check(page, "rename field");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await page.locator(".cm-line", { hasText: "Copy 3" }).click();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("d");
  await expect(page.getByRole("listbox")).toBeVisible();
  await check(page, "suggestions");
  await page.keyboard.press("Escape");
  await page.keyboard.type("((");
  await expect(page.locator(".cell-check")).toContainText("Line");
  await check(page, "broken code");
});

test("a saved sheet, its history and the account page", async ({ browser }) => {
  const page = await openSheet(await person(browser, failures));
  await page.getByRole("button", { name: "Save to my account" }).click();
  await expect(page.locator(".cell-link")).toContainText("Saved to your account");
  await page.getByRole("button", { name: "Share" }).click();
  await page.getByLabel("Anyone with the link can view").click();
  await page.getByRole("button", { name: "Make an edit link" }).click();
  const edit = await page.getByLabel("Edit link", { exact: true }).inputValue();
  await check(page, "share panel");
  await page.keyboard.press("Escape");
  await expect(page.locator(".cell-link")).toContainText("Saved for everyone");
  await page.locator(".cm-line", { hasText: "class Dog" }).click();
  await page.keyboard.press("End");
  await page.keyboard.insertText("gy");
  await expect(page.locator(".drawing svg")).toContainText("Doggy");
  await expect(page.locator(".cell-link")).toContainText("Saved for everyone");
  await page.getByRole("button", { name: "History" }).click();
  const history = page.getByRole("dialog", { name: "History" });
  await expect(history.locator("figure svg").first()).toBeVisible({ timeout: 15_000 });
  await check(page, "history, drawing");
  await history.getByLabel("Code").check();
  await check(page, "history, code");
  await page.goto("/account/");
  await expect(page.getByText("Pets")).toBeVisible();
  await check(page, "my diagrams");
  await page.getByLabel("Find").fill("zebra");
  await check(page, "my diagrams, nothing found");
  await page.getByLabel("Find").fill("");
  await page.getByRole("button", { name: "Change password" }).click();
  await page.getByLabel("Current password").fill("wrong password");
  await page.getByLabel(/^New password/).fill("another long password");
  await page.getByRole("button", { name: "Save password" }).click();
  await expect(page.getByText("That is not your password.")).toBeVisible();
  await page.getByRole("button", { name: "Change email address" }).click();
  await check(page, "account settings");
  const viewer = await openSheet(await person(browser, failures, { account: false }), edit.split("#")[0]);
  await check(viewer, "view only");
});

test("the editor on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 760 });
  await openSheet(page);
  await check(page, "phone, sheet");
  await page.getByRole("button", { name: "Edit code" }).click();
  await check(page, "phone, code");
});

test("everything fits at 320 pixels, which is what 400% zoom leaves", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  for (const path of ["/", "/about/", "/edit/", "/account/", "/connect/", "/privacy/", "/terms/", "/about/?report=abc"]) {
    await page.goto(path);
    await expect(page.getByRole("heading").first()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth), path).toBeLessThanOrEqual(320);
  }
  await openSheet(page);
  expect(await page.locator(".bar").evaluate((bar) => bar.scrollWidth <= bar.clientWidth)).toBe(true);
});

test("the keyboard gets into the code and out again", async ({ page }) => {
  await openSheet(page);
  const code = page.getByLabel("PlantUML code");
  await page.getByRole("link", { name: "Source code" }).focus();
  await page.keyboard.press("Tab");
  await expect(code).toBeFocused();
  await expect(page.getByText("To move on, press Esc and then Tab.")).toBeVisible();
  await expect(code).toHaveAccessibleDescription(/press Esc and then Tab/);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("separator", { name: "Resize code panel" })).toBeFocused();
  await expect(page.getByText("To move on, press Esc and then Tab.")).toBeHidden();
  await code.click();
  await expect(page.getByText("To move on, press Esc and then Tab.")).toBeHidden();
});

test("the focus never gets lost", async ({ page }) => {
  await openSheet(page);
  for (const [menu, item] of [["Open", "A PlantUML link"], ["Export", "PlantUML link"]] as const) {
    const button = page.getByRole("button", { name: menu, exact: true });
    for (const leave of ["Escape", "button"]) {
      await button.focus();
      await page.keyboard.press("Enter");
      await page.getByRole("menuitem", { name: item }).focus();
      await page.keyboard.press("Enter");
      const dialog = page.getByRole("dialog");
      await expect(dialog).toBeVisible();
      if (leave === "Escape") await page.keyboard.press("Escape");
      else await dialog.getByRole("button", { name: /^(Cancel|Close)$/ }).press("Enter");
      await expect(dialog).toHaveCount(0);
      await expect(button).toBeFocused();
    }
  }
  await page.goto("/account/");
  await page.getByRole("button", { name: "Create an account" }).press("Enter");
  await expect(page.getByRole("heading", { name: "Create an account" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByLabel("Email")).toBeFocused();
  await page.getByRole("button", { name: "Back to sign in" }).press("Enter");
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeFocused();
});

test("trouble in the code is said once it settles, and so is its end", async ({ page }) => {
  await openSheet(page);
  const spoken = page.locator(".title-block p[role=status]");
  await expect(spoken).toHaveText("");
  await page.locator(".cm-line", { hasText: "Copy 3" }).click();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.insertText("((");
  await expect(page.locator(".cell-check")).toContainText("Line");
  await expect(spoken).toContainText("not valid PlantUML");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  await expect(spoken).toHaveText("No problems");
});
