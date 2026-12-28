import { expect, test, type Page } from "@playwright/test";
import { check } from "./axe.ts";
import { openSheet } from "./people.ts";

const code = (page: Page) => page.getByLabel("PlantUML code");
const shape = (page: Page, name: string) => page.locator(`.drawing [data-qualified-name$="${name}"]`).first();
const allCode = (page: Page) => page.locator(".cm-line").allTextContents();

async function openAzure(page: Page) {
  await openSheet(page);
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("menuitem", { name: /^Azure/ }).click();
  await expect(shape(page, "permits")).toBeVisible({ timeout: 15000 });
}

test("an Azure drawing can be changed by clicking it", async ({ page }) => {
  await openAzure(page);
  await expect(page.locator(".drawing image")).toHaveCount(4);
  await shape(page, "check").dblclick();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("Look up the plate");
  await page.keyboard.press("Enter");
  await expect(code(page)).toContainText('AzureFunction(check, "Look up the plate", "Node")');
  await expect(page.locator(".drawing svg")).toContainText("Look up the plate");
  await expect(page.getByRole("toolbar", { name: /^Edit / }).getByRole("button")).toHaveText(["Rename", "Connect", "Note", "Delete"]);
  await page.keyboard.press("Delete");
  await expect(code(page)).not.toContainText("AzureFunction(check");
  await expect(page.locator(".cell-check")).toContainText("No problems");
});

test("any icon can be found and added, with the line it needs", async ({ page }) => {
  await openAzure(page);
  await check(page, "an Azure sheet");
  await page.getByRole("button", { name: "All icons" }).click();
  await expect(page.getByRole("combobox", { name: "Action" })).toHaveValue("Azure ");
  await expect(page.getByRole("option").first()).toBeVisible();
  await page.keyboard.type("key vau");
  await expect(page.getByRole("option")).toHaveText(["Insert Azure Key VaultSecurity"]);
  await page.keyboard.press("Enter");
  await expect(page.locator(".drawing image")).toHaveCount(5);
  const lines = await allCode(page);
  expect(lines).toContain("!include <azure/Security/AzureKeyVault>");
  expect(lines).toContain('AzureKeyVault(keyVault, "Key Vault", "Azure Key Vault")');
  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.locator(".drawing image")).toHaveCount(4);
  expect(await allCode(page)).not.toContain("!include <azure/Security/AzureKeyVault>");
});

test("typing an icon's name adds its line too", async ({ page }) => {
  await openAzure(page);
  await page.locator(".cm-line", { hasText: "AzureCosmosDb(permits" }).click();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("blob");
  await expect(page.getByRole("option", { name: /AzureBlobStorage/ })).toBeVisible();
  await page.waitForTimeout(100);
  await page.keyboard.press("Enter");
  await page.keyboard.type("photos");
  await expect(page.locator(".drawing image")).toHaveCount(5);
  expect(await allCode(page)).toEqual(expect.arrayContaining(["!include <azure/Storage/AzureBlobStorage>", 'AzureBlobStorage(photos, "Blob Storage", "Azure Blob Storage")']));
  await expect(page.locator(".cell-check")).toContainText("No problems");
});

test("the icons load only for an Azure sheet, and stay out of the full list of actions", async ({ page }) => {
  const loaded: string[] = [];
  page.context().on("request", (request) => void loaded.push(request.url()));
  await openSheet(page);
  await page.keyboard.press("ControlOrMeta+k");
  await expect(page.getByRole("option", { name: "Export SVG" })).toBeAttached();
  await expect(page.getByRole("option", { name: /Azure Key Vault/ })).toHaveCount(0);
  expect(loaded.filter((url) => /library/.test(url))).toEqual([]);
});
