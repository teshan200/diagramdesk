import { expect, test } from "@playwright/test";

test("the sheet comes first and the code opens over it", async ({ page }) => {
  await page.goto("/edit/");
  await expect(page.locator(".drawing svg")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByLabel("PlantUML code")).toBeHidden();
  await page.getByRole("button", { name: "Edit code" }).click();
  await expect(page.getByLabel("PlantUML code")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("the landing page fits a phone, with every kind of diagram in the first view", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".drawing svg")).toBeVisible();
  const kinds = page.getByRole("region", { name: "What you can draw" }).getByRole("link");
  await expect(kinds).toHaveCount(11);
  for (const kind of await kinds.all()) await expect(kind).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  // Picking one brings the sheet up.
  await kinds.filter({ hasText: "C4" }).tap();
  await expect(page.locator(".drawing svg")).toContainText("Bike owner");
  await expect(page.locator(".drawing svg")).toBeInViewport({ ratio: 1 });
});

test("the drawing stays in view while someone goes through the requests to Claude or ChatGPT", async ({ page }) => {
  await page.goto("/");
  const section = page.getByRole("region", { name: "Ask Claude or ChatGPT to draw it" });
  const sheet = section.getByRole("figure");
  await section.getByText("Now draw the tables this needs.").tap();
  await expect(sheet).toContainText("Cinema tables");
  await expect(sheet).toBeInViewport({ ratio: 1 });
  // With a keyboard, the picked request does not end up behind the sheet.
  for (const revision of [3, 2, 1]) {
    await page.keyboard.press("ArrowUp");
    await expect(sheet).toContainText(`Revision${revision}`);
    const [drawn, picked] = [(await sheet.boundingBox())!, (await section.getByRole("radio", { checked: true }).boundingBox())!];
    expect(picked.y).toBeGreaterThanOrEqual(drawn.y + drawn.height);
  }
});
