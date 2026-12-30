import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { mailedLink, newEmail, PASSWORD, person, petShop, saveSheet, SITE, signUp } from "./people.ts";

const failures: string[] = [];
test.beforeEach(() => void failures.splice(0));
test.afterEach(() => expect(failures).toEqual([]));

test("diagrams can be found, sorted and copied", async ({ browser }) => {
  const page = await person(browser, failures);
  await saveSheet(page, "Zoo", petShop);
  await saveSheet(page, "Ark", "@startuml\nNoah -> Cat : come in\n@enduml");
  const zoo = await saveSheet(page, "Barn", petShop);
  await page.goto("/account/");
  const names = () => page.locator(".diagrams tbody a").allTextContents();
  const status = page.locator(".find-bar").getByRole("status");
  await expect(status).toHaveText("3 diagrams");
  expect(await names()).toEqual(["Barn", "Ark", "Zoo"]);
  await page.getByLabel("Sort by").selectOption("Name");
  expect(await names()).toEqual(["Ark", "Barn", "Zoo"]);
  await page.getByLabel("Find").fill("class");
  expect(await names()).toEqual(["Barn", "Zoo"]);
  await expect(status).toHaveText("2 of 3 diagrams");
  await page.getByLabel("Find").fill("yak");
  await expect(page.getByText("No diagram has “yak” in its name or type.")).toBeVisible();
  await page.getByLabel("Find").fill("barn");

  const copy = page.getByRole("button", { name: "Copy Barn", exact: true });
  await copy.click();
  await expect(status).toHaveText("Copied as “Barn (copy)”");
  await expect(copy).toBeFocused();
  await copy.click();
  await expect(status).toHaveText("Copied as “Barn (copy 2)”");
  expect(await names()).toEqual(["Barn", "Barn (copy)", "Barn (copy 2)"]);
  // It is a diagram of its own: the first one stays when the copy goes, and the other way around.
  const link = await page.getByRole("link", { name: "Barn (copy)", exact: true }).getAttribute("href");
  expect(link).not.toContain(zoo);
  page.on("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: "Delete Barn", exact: true }).click();
  await expect(status).toHaveText("Deleted “Barn”");
  await expect(page.getByRole("link", { name: "Barn (copy)", exact: true })).toBeFocused();
  await page.goto(link!);
  await expect(page.locator(".drawing svg")).toContainText("Dog", { timeout: 15_000 });
});

test("the search field stays in sight along the list, and never hides what has the focus", async ({ browser }) => {
  const page = await person(browser, failures);
  await Promise.all(Array.from({ length: 30 }, (_, i) => saveSheet(page, `Sheet ${i + 1}`, petShop)));
  await page.goto("/account/");
  await page.getByLabel("Sort by").selectOption("Name");
  const field = page.getByLabel("Find");
  await page.getByRole("button", { name: "Delete Sheet 30" }).focus();
  await expect(field).toBeInViewport({ ratio: 1 });
  // Backwards, the page scrolls up and rows come in from under the bar.
  for (let i = 0; i < 60; i++) await page.keyboard.press("Shift+Tab");
  const covered = await page.evaluate(() => {
    const { left, top } = document.activeElement!.getBoundingClientRect();
    return document.elementFromPoint(left + 2, top + 2)?.closest(".find-bar") !== null;
  });
  expect(covered).toBe(false);
  // Further down it would only be in the way.
  await page.setViewportSize({ width: 1200, height: 480 });
  await page.getByRole("button", { name: "Delete account" }).scrollIntoViewIfNeeded();
  await expect(field).not.toBeInViewport();
});

test("a new email address counts after its link was opened", async ({ browser }) => {
  const page = await person(browser, failures, { account: false });
  const old = await signUp(page);
  const email = newEmail();
  await page.goto("/account/");
  const button = page.getByRole("button", { name: "Change email address" });
  await button.click();
  await expect(page.getByLabel("New email address")).toBeFocused();
  await page.getByLabel("New email address").fill(old);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Send a link" }).click();
  await expect(page.getByText("This is your address already.")).toBeVisible();
  await page.getByLabel("New email address").fill(email);
  await page.getByRole("button", { name: "Send a link" }).click();
  await expect(page.getByText(`We sent a link to ${email}`)).toBeVisible();
  await expect(button).toBeFocused();
  const link = await mailedLink(page, email);

  // Someone else who gets hold of the link can do nothing with it.
  const other = await person(browser, failures);
  await other.goto(link);
  await expect(other.getByRole("alert").first()).toContainText("another account");
  const stranger = await person(browser, failures, { account: false });
  await stranger.goto(link);
  await expect(stranger.getByRole("alert")).toContainText("Sign in to your account here, then open the link");

  await page.goto(link);
  await expect(page.getByText(`Your email address is now ${email}.`)).toBeVisible();
  expect(new URL(page.url()).search).toBe("");
  await page.goto(link);
  await expect(page.getByRole("alert").first()).toContainText("expired or was already used");
  await expect(page.locator(".setting-list")).toContainText(email);
});

test("a new password signs out other devices, and so does the button for it", async ({ browser }) => {
  const page = await person(browser, failures, { account: false });
  const email = await signUp(page);
  const signIn = async (password: string) => {
    const phone = await person(browser, failures, { account: false });
    const answer = await phone.request.post(`${SITE}/api/auth/sign-in/email`, { headers: { Origin: SITE }, data: { email, password } });
    expect(answer.ok()).toBe(true);
    return phone;
  };
  const phone = await signIn(PASSWORD);
  await page.goto("/account/");
  await expect(page.getByText("Signed in on 1 more")).toBeVisible();
  await page.getByRole("button", { name: "Change password" }).click();
  await page.getByLabel("Current password").fill(PASSWORD);
  await page.getByLabel(/^New password/).fill("a leaked password");
  await page.getByRole("button", { name: "Save password" }).click();
  await expect(page.getByText("on a list of leaked passwords")).toBeVisible();
  await page.getByLabel(/^New password/).fill("a different password");
  await page.getByRole("button", { name: "Save password" }).click();
  await expect(page.getByText("Your new password is saved")).toBeVisible();
  await expect(page.getByText("Not signed in anywhere else")).toBeVisible();
  await phone.goto("/account/");
  await expect(phone.getByRole("heading", { name: "Sign in" })).toBeVisible();

  const tablet = await signIn("a different password");
  await page.reload();
  await page.getByRole("button", { name: "Sign out other devices" }).press("Enter");
  await expect(page.getByText("Signed out everywhere else.")).toBeVisible();
  // The button has nothing left to do and is gone, but the focus is still in its place.
  await expect(page.getByRole("heading", { name: "Other devices" })).toBeFocused();
  await tablet.goto("/account/");
  await expect(tablet.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: "My diagrams" })).toBeVisible();
});

test("all diagrams can be downloaded in one file", async ({ browser }) => {
  const page = await person(browser, failures);
  await page.goto("/account/");
  await expect(page.getByText("None yet")).toBeVisible();
  await saveSheet(page, "Zoo", petShop);
  await page.reload();
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download all diagrams" }).click()]);
  expect(download.suggestedFilename()).toBe("diagrams.zip");
  const file = readFileSync(await download.path()).toString("latin1");
  expect(file.startsWith("PK")).toBe(true);
  expect(file).toContain("Zoo.puml");
  await expect(page.getByText("Downloaded.")).toBeVisible();

  // After too many times, the page says how long to wait.
  await Promise.all(Array.from({ length: 9 }, () => page.request.get("/api/download")));
  await page.getByRole("button", { name: "Download all diagrams" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Try again in an hour." })).toBeVisible();
});

test("a leaked password is refused when signing up", async ({ page }) => {
  await page.goto("/account/");
  await page.getByRole("button", { name: "Create an account" }).click();
  await page.getByLabel("Email").fill(newEmail());
  await page.getByLabel("Password").fill("a leaked password");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("alert")).toContainText("on a list of leaked passwords");
});
