import { expect, test } from "@playwright/test";

test("the sheet comes first and the code opens over it", async ({ page }) => {
  await page.goto("/edit/");
  await expect(page.locator(".drawing svg")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByLabel("PlantUML code")).toBeHidden();
  await page.getByRole("button", { name: "Edit code" }).click();
  await expect(page.getByLabel("PlantUML code")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("the landing page fits a phone", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".drawing svg")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
