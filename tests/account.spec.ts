import { expect, test } from "@playwright/test";
import { mailedLink, newEmail, openSheet, PASSWORD, person, signUp } from "./people.ts";

const failures: string[] = [];
test.beforeEach(() => void failures.splice(0));
test.afterEach(() => expect(failures).toEqual([]));

test("from drawing, through signing up, to a saved diagram", async ({ browser }) => {
  const page = await openSheet(await person(browser, failures, { account: false }));
  const email = newEmail();
  await expect(page.locator(".cell-link")).toContainText("In this browser only");
  await page.getByRole("button", { name: "Save to my account" }).click();
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await page.getByRole("button", { name: "Create an account" }).click();
  await page.getByLabel("Email").fill("someone@mailinator.com");
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("alert")).toContainText("Temporary email addresses cannot be used");
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("status")).toContainText("We sent a link");

  // The link leads back to the drawing they came from.
  await page.goto(await mailedLink(page, email));
  await expect(page).toHaveURL(/\/edit\/$/);
  await expect(page.locator(".drawing svg")).toContainText("Cat", { timeout: 15_000 });
  await page.getByRole("button", { name: "Save to my account" }).click();
  await expect(page.locator(".cell-link")).toContainText("Saved to your account");
  await expect(page).toHaveURL(/\/s\/[\w-]{16}$/);
  await page.getByRole("textbox", { name: "Drawing" }).fill("House pets");
  await expect(page.locator(".cell-link")).toContainText("Saving");
  await expect(page.locator(".cell-link")).toContainText("Saved to your account");

  await page.getByRole("link", { name: "My diagrams" }).click();
  const row = page.getByRole("row", { name: /House pets/ });
  await expect(row).toContainText("Class");
  await expect(row).toContainText("Only you");
  await row.getByRole("link", { name: "House pets" }).click();
  await expect(page.locator(".drawing svg")).toContainText("Dog", { timeout: 15_000 });
  await page.goto("/account/");
  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: "Delete House pets" }).click();
  await expect(page.getByText("Nothing saved yet")).toBeVisible();
});

test("a forgotten password can be replaced", async ({ browser }) => {
  const page = await person(browser, failures, { account: false });
  const email = await signUp(page);
  await page.goto("/account/");
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("not the password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveText("That email and password do not match an account.");
  await page.route("**/api/auth/sign-in/email", (route) => route.fulfill({ status: 429, json: { code: "TOO_MANY_GUESSES" } }));
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Try again in 15 minutes, or choose a new password");
  await page.unroute("**/api/auth/sign-in/email");
  await page.getByRole("button", { name: "Forgot your password?" }).click();
  await page.getByRole("button", { name: "Send a link" }).click();
  await expect(page.getByRole("status")).toContainText("on its way");
  await page.goto(await mailedLink(page, email));
  await expect(page.getByRole("heading", { name: "Choose a new password" })).toBeVisible();
  expect(page.url()).not.toContain("token");
  await page.getByRole("textbox", { name: /^New password/ }).fill("a leaked password");
  await page.getByRole("button", { name: "Save password" }).click();
  await expect(page.getByRole("alert")).toContainText("list of leaked passwords");
  await page.getByRole("textbox", { name: /^New password/ }).fill("a different password");
  await page.getByRole("button", { name: "Save password" }).click();
  await expect(page.getByRole("status")).toContainText("saved");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("a different password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "My diagrams" })).toBeVisible();
});

test("deleting an account signs out and removes it", async ({ browser }) => {
  const page = await person(browser, failures);
  await page.goto("/account/");
  await page.getByRole("button", { name: "Delete account" }).click();
  await page.getByLabel("Password", { exact: true }).fill("wrong password");
  await page.getByRole("button", { name: "Delete my account" }).click();
  await expect(page.getByText("That is not your password.")).toBeVisible();
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Delete my account" }).click();
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
});

test("an invited person signs in and lands on the sheet, ready to edit", async ({ browser }) => {
  const owner = await openSheet(await person(browser, failures));
  await owner.getByRole("button", { name: "Share" }).click();
  await owner.getByRole("button", { name: "Save and share" }).click();
  await owner.getByRole("button", { name: "Make an edit link" }).click();
  const edit = await owner.getByLabel("Edit link", { exact: true }).inputValue();

  const friend = await person(browser, failures, { account: false });
  const email = await signUp(friend);
  await friend.context().clearCookies();
  await friend.goto(edit);
  await expect(friend.getByText("You need an account to edit this sheet.")).toBeVisible();
  await friend.getByRole("button", { name: "Sign in" }).click();
  await friend.getByLabel("Email").fill(email);
  await friend.getByLabel("Password").fill(PASSWORD);
  await friend.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(friend).toHaveURL(edit.split("#")[0]!);
  await expect(friend.getByLabel("PlantUML code")).toHaveAttribute("contenteditable", "true", { timeout: 15_000 });
  await friend.goto("/account/");
  await expect(friend.getByRole("row", { name: /Pets/ })).toContainText("Shared with you");
});

test("the sign-in page cannot be used to send people to another site", async ({ browser }) => {
  const page = await person(browser, failures);
  for (const to of ["https://evil.example/", "//evil.example/", "/\\evil.example/", "javascript:alert(1)"]) {
    await page.goto("/edit/");
    await page.evaluate((target) => localStorage.setItem("diagramdesk:next", JSON.stringify({ to: target, at: Date.now() })), to);
    await page.goto("/account/");
    await expect(page.getByRole("heading", { name: "My diagrams" })).toBeVisible();
  }
});

test("the account pages fit a phone", async ({ browser }) => {
  const page = await openSheet(await person(browser, failures, { width: 375 }));
  await page.getByRole("button", { name: "Save to my account" }).click();
  await expect(page.locator(".cell-link")).toContainText("Saved to your account");
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
  await page.getByRole("button", { name: "Open" }).click();
  await page.getByRole("menuitem", { name: "My diagrams" }).click();
  await expect(page.getByRole("link", { name: "Pets" })).toBeVisible();
  expect(await fits()).toBe(true);
  await page.getByRole("button", { name: "Change password" }).click();
  await page.getByRole("button", { name: "Change email address" }).click();
  await page.setViewportSize({ width: 320, height: 640 });
  expect(await fits()).toBe(true);
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  expect(await fits()).toBe(true);
});
