import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { check } from "./axe.ts";
import { openSheet } from "./people.ts";

const code = (page: Page) => page.getByLabel("PlantUML code");
const shape = (page: Page, name: string) => page.locator(`.drawing [data-qualified-name$="${name}"]`).first();

async function openC4(page: Page) {
  await openSheet(page);
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("menuitem", { name: /^C4/ }).click();
  await expect(shape(page, "owner")).toBeVisible({ timeout: 15000 });
}

test("a C4 drawing can be changed by clicking it", async ({ page }) => {
  await openC4(page);
  await expect(page.locator(".cell-check")).toContainText("No problems");
  await expect(page.locator(".drawing image")).toHaveCount(2);

  await shape(page, "planner").hover();
  await expect(shape(page, "planner")).toHaveClass(/is-hovered/);
  await shape(page, "planner").dblclick();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("Work planner");
  await page.keyboard.press("Enter");
  await expect(code(page)).toContainText('Container(planner, "Work planner", "Node"');
  await expect(page.locator(".drawing svg")).toContainText("Work planner");

  // White words on a dark shape stay white, or nobody could read them.
  await expect(shape(page, "planner")).toHaveClass(/is-active/);
  await expect(shape(page, "planner").locator("text").first()).toHaveCSS("fill", "rgb(255, 255, 255)");
  expect(await page.locator(".cm-scroller").evaluate((box) => box.scrollLeft)).toBe(0);

  const tools = page.getByRole("toolbar", { name: /^Edit / });
  await expect(tools.getByRole("button")).toHaveText(["Rename", "Connect", "Note", "Delete"]);
  await tools.getByRole("button", { name: "Connect" }).click();
  await page.getByRole("menuitem", { name: "owner" }).click();
  await page.getByRole("menuitem", { name: /One way/ }).click();
  await expect(page.getByLabel("Arrow label")).toBeFocused();
  await page.keyboard.type("Calls back");
  await page.keyboard.press("Enter");
  await expect(code(page)).toContainText('Rel(planner, owner, "Calls back")');
  await expect(page.locator(".drawing svg")).toContainText("Calls back");

  await shape(page, "parts").click();
  await page.keyboard.press("Delete");
  await expect(page.getByRole("status").filter({ hasText: "Deleted Parts supplier" })).toHaveText("Deleted Parts supplier with 1 arrow. Undo brings it all back.");
  await expect(code(page)).not.toContainText("Orders tubes");
});

test("the tools and suggestions know C4", async ({ page }) => {
  await openC4(page);
  await check(page, "a C4 sheet");
  await page.getByRole("button", { name: "Database", exact: true }).click();
  await expect(code(page)).toContainText('ContainerDb(store, "Store", "Technology")');
  await expect(page.locator(".drawing svg")).toContainText("Store");

  await page.locator(".cm-line", { hasText: "Orders tubes" }).click();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Rel(mec");
  await expect(page.getByRole("option", { name: /mechanic/ })).toBeVisible();
  await page.waitForTimeout(100);
  await page.keyboard.press("Enter");
  await page.keyboard.type(', store, "Looks up")');
  await expect(page.locator(".drawing svg")).toContainText("Looks");
  await expect(page.locator(".cell-check")).toContainText("No problems");
});

test("a C4 drawing with icons can be saved as a picture", async ({ page }) => {
  await openC4(page);
  await page.getByRole("button", { name: "Export", exact: true }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: /^PNG/ }).click();
  expect((await readFile((await (await download).path())!)).length).toBeGreaterThan(10_000);
});

test("the library loads only for a C4 sheet", async ({ page }) => {
  const loaded: string[] = [];
  page.context().on("request", (request) => void loaded.push(request.url()));
  await openSheet(page);
  await expect(page.locator(".cell-check")).toContainText("No problems");
  expect(loaded.filter((url) => /library/.test(url))).toEqual([]);
});
