import { expect, test } from "@playwright/test";
import { person } from "./people.ts";

test("the privacy page says who runs the site, and visiting sets no cookies", async ({ browser }) => {
  const failures: string[] = [];
  const page = await person(browser, failures, { account: false });
  await page.goto("/");
  await page.getByRole("link", { name: "Privacy" }).click();
  await expect(page.getByRole("heading", { name: "Privacy" })).toBeVisible();
  await expect(page.getByText("This site is run by Test Operator")).toBeVisible();
  await expect(page.getByRole("link", { name: "privacy@example.org" })).toHaveAttribute("href", "mailto:privacy@example.org");
  await expect(page.getByRole("term")).toHaveText(["Email address", "Password", "Sign-ins", "Diagrams", "Connected apps", "Takedowns and blocks"]);
  await expect(page.getByText("Have I Been Pwned")).toBeVisible();
  for (const path of ["/edit/", "/account/", "/connect/"]) {
    await page.goto(path);
    await expect(page.getByRole("heading").first()).toBeVisible();
  }
  expect(await page.context().cookies()).toEqual([]);
  await page.goto("/account/");
  await page.getByRole("button", { name: "Create an account" }).click();
  await page.getByRole("link", { name: "What is kept about you" }).click();
  await page.setViewportSize({ width: 375, height: 700 });
  await expect(page.getByRole("term").first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(failures).toEqual([]);
});
