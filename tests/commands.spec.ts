import { expect, test, type Page } from "@playwright/test";
import { openSheet, person } from "./people.ts";

const failures: string[] = [];
test.beforeEach(() => void failures.splice(0));
test.afterEach(() => expect(failures).toEqual([]));

const menu = (page: Page) => page.getByRole("dialog", { name: "Find an action" });
const options = (page: Page) => menu(page).getByRole("option");
const code = (page: Page) => page.getByLabel("PlantUML code");
/** Opens the menu by keyboard, types, and takes the first action. */
async function find(page: Page, typed: string, first: string | RegExp) {
  await page.keyboard.press("ControlOrMeta+k");
  await expect(page.getByRole("combobox", { name: "Action" })).toBeFocused();
  await page.keyboard.type(typed);
  await expect(options(page).first()).toContainText(first);
  await page.keyboard.press("Enter");
  await expect(menu(page)).toHaveCount(0);
}

test("the keyboard alone finds and runs actions", async ({ page }) => {
  await openSheet(page);
  await code(page).click();
  await find(page, "new cla", "New class diagram");
  await expect(page.locator(".drawing svg")).toContainText("Bicycle");
  await expect(code(page)).toBeFocused();

  await find(page, "ins inter", "Insert interface");
  await expect(code(page)).toContainText("interface Shape");
  await find(page, "undo", "Undo");
  await expect(code(page)).not.toContainText("interface Shape");

  const download = page.waitForEvent("download");
  await find(page, "png", "Export PNG");
  expect((await download).suggestedFilename()).toBe("bicycle-parts.png");
  const chooser = page.waitForEvent("filechooser");
  await find(page, "open file", "Open a file");
  await chooser;

  await find(page, "ren", "Rename the drawing");
  await page.keyboard.type("My bike");
  await expect(page).toHaveTitle("My bike - Diagram Desk");
  await find(page, "export link", "Export PlantUML link");
  await expect(page.getByRole("dialog", { name: "PlantUML link" })).toBeVisible();
  await page.keyboard.press("ControlOrMeta+k");
  await expect(menu(page)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await find(page, "share", "Share");
  await expect(page.getByRole("dialog", { name: "Share" })).toBeVisible();
});

test("arrow keys move through the list, and Escape changes nothing", async ({ page }) => {
  await openSheet(page);
  await code(page).click();
  const before = await code(page).textContent();
  await page.getByRole("button", { name: /Find an action/ }).click();
  await page.keyboard.type("export");
  await expect(options(page)).toHaveCount(4);
  await page.keyboard.press("ArrowDown");
  await expect(options(page).nth(1)).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowUp");
  await expect(options(page).nth(3)).toHaveAttribute("aria-selected", "true");
  await page.keyboard.type("zz");
  await expect(menu(page).getByRole("status")).toHaveText("No action has that name.");
  await page.keyboard.press("Enter");
  await expect(menu(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Find an action/ })).toBeFocused();
  expect(await code(page).textContent()).toBe(before);
});

test("offers only what works on this sheet", async ({ browser }) => {
  const page = await openSheet(await person(browser, failures));
  await page.keyboard.press("ControlOrMeta+k");
  await expect(options(page).filter({ hasText: "Save to my account" })).toHaveCount(1);
  await expect(options(page).filter({ hasText: "History" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await find(page, "save acc", "Save to my account");
  await expect(page.locator(".cell-link")).toContainText("Saved to your account");
  await find(page, "history", "History");
  await expect(page.getByRole("dialog", { name: "History" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Share" }).click();
  await page.getByLabel("Anyone with the link can view").click();
  const link = await page.getByLabel("View link", { exact: true }).inputValue();

  const viewer = await openSheet(await person(browser, failures, { account: false }), link);
  await viewer.keyboard.press("ControlOrMeta+k");
  await expect(options(viewer).filter({ hasText: "Make a copy" })).toHaveCount(1);
  await expect(options(viewer).filter({ hasText: /^(Insert|New|Undo|Rename|Open|Save|History)/ })).toHaveCount(0);
});
