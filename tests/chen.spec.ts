import { expect, test, type Locator, type Page } from "@playwright/test";
import { check } from "./axe.ts";
import { openSheet } from "./people.ts";

const saved = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem("diagramdesk:sheet")!).source as string);
const shape = (page: Page, name: string) => page.locator(`.drawing .entity[data-qualified-name="${name}"]`);
const tool = (page: Page, name: string) => page.getByRole("toolbar", { name: /^Edit / }).getByRole("button", { name, exact: true });
const choose = (page: Page, name: string | RegExp) => page.getByRole("menu").getByRole(/^(?:Key|Weak|Multi|Ord|Some|All)/.test(String(name)) ? "menuitemradio" : "menuitem", { name }).click();
const middle = async (target: Locator) => {
  const box = (await target.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};

test.beforeEach(async ({ page }) => {
  await openSheet(page);
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("menuitem", { name: /^ER \(Chen\)/ }).click();
  await expect(shape(page, "Adopts")).toBeVisible({ timeout: 15_000 });
  await expect(page.locator(".cell-check")).toContainText("No problems");
});

test("boxes, diamonds and ovals can be changed by clicking them", async ({ page }) => {
  await shape(page, "Dog/Born").hover();
  await expect(shape(page, "Dog/Born")).toHaveClass(/is-hovered/);
  await shape(page, "Dog/Born").dblclick();
  await page.getByLabel("Name", { exact: true }).fill("Born (year)");
  await page.keyboard.press("Enter");
  await expect.poll(() => saved(page)).toContain('  "Born (year)" as Born_year\n');
  await expect(page.locator(".drawing svg")).toContainText("Born (year)");

  // An oval has no lines of its own, and there are no notes here.
  await expect(page.getByRole("toolbar", { name: "Edit Born (year)" }).getByRole("button")).toHaveText(["Rename", "Attribute", "Kind", "Colour", "Delete"]);
  await tool(page, "Kind").click();
  await expect(page.getByRole("menuitemradio", { name: "Ordinary" })).toBeFocused();
  await expect(page.getByRole("menu").getByText("Ordinary")).toHaveCSS("text-decoration-line", "underline");
  await expect(page.getByRole("menu").getByText("Derived")).toHaveCSS("text-decoration-line", "none");
  await choose(page, "Multivalued");
  await expect.poll(() => saved(page)).toContain("Born_year <<multi>>\n");

  await shape(page, "Dog").click();
  await expect(page.getByRole("toolbar", { name: "Edit Dog" }).getByRole("button")).toHaveText(["Rename", "Connect", "Attribute", "Kind", "Colour", "Delete"]);
  await check(page, "an ER sheet with a box selected");
  await tool(page, "Add attribute").click();
  await page.getByLabel("New attribute").fill("Coat colour");
  await page.keyboard.press("Enter");
  await expect(shape(page, "Dog/Coat colour")).toBeVisible();
  await expect.poll(() => saved(page)).toContain("  Age <<derived>>\n  Coat colour\n}");

  await shape(page, "Dog").dblclick();
  await page.getByLabel("Name", { exact: true }).fill("Puppy");
  await page.keyboard.press("Enter");
  await expect.poll(() => saved(page)).toContain("Adopts -N- Puppy\n");
  await shape(page, "Puppy").click();
  await page.keyboard.press("Delete");
  await expect(page.getByRole("status").filter({ hasText: "Deleted" })).toHaveText("Deleted Puppy with 1 line and 4 attributes. Undo brings it all back.");
  await expect(shape(page, "Puppy")).toHaveCount(0);
});

test("connecting two boxes makes a diamond to name, and a drop on an oval means its box", async ({ page }) => {
  await shape(page, "Person").hover();
  const from = await middle(page.locator(".connect-handle"));
  const to = await middle(shape(page, "Dog/Age"));
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 4 });
  await page.mouse.move(to.x, to.y, { steps: 4 });
  await page.mouse.up();
  await expect(page.getByRole("menu", { name: "Kind of line" })).toBeVisible();
  await choose(page, /One to many/);
  await page.getByLabel("Name", { exact: true }).fill("Walks");
  await page.keyboard.press("Enter");
  await expect.poll(() => saved(page)).toContain("Adopts -N- Dog\nrelationship Walks {\n}\nPerson -1- Walks\nWalks -N- Dog\n@endchen");
  await expect(shape(page, "Walks")).toHaveClass(/is-active/);

  // Two diamonds cannot be joined, and the site says why.
  await tool(page, "Connect").click();
  await expect(page.getByRole("menu", { name: "Connect to" }).getByRole("menuitem")).toHaveText(["Person", "Dog", "Adopts", "Walks"]);
  await choose(page, "Adopts");
  await expect(page.getByRole("alert")).toHaveText("Two relationships cannot be joined. Put an entity between them.");
});

test("a line says how many take part, and whether all of them do", async ({ page }) => {
  const line = page.locator(".drawing .link", { hasText: "N" });
  await line.locator("text").dblclick();
  await page.getByLabel("Count").fill("0..*");
  await page.keyboard.press("Enter");
  await expect.poll(() => saved(page)).toContain("Adopts -(0,N)- Dog");
  await expect(page.getByRole("toolbar", { name: "Edit line (0,N)" }).getByRole("button")).toHaveText(["Count", "Kind", "Colour", "Delete"]);
  await tool(page, "Kind").click();
  await choose(page, "All take part");
  await expect.poll(() => saved(page)).toContain("Adopts =(0,N)= Dog");
  await line.locator("text").dblclick();
  await page.getByLabel("Count").fill("a few");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("alert")).toHaveText("Say how many take part, such as 1, N or (0,N).");
});

test("the tools and suggestions know this kind", async ({ page }) => {
  await page.locator(".cm-line", { hasText: "Chip" }).click();
  await page.getByRole("button", { name: "Attribute", exact: true }).click();
  await expect(shape(page, "Dog/Detail")).toBeVisible();
  await page.getByRole("button", { name: "Subtype", exact: true }).click();
  await expect(shape(page, "Subtype")).toBeVisible();
  await expect(page.locator(".cell-check")).toContainText("No problems");

  await page.locator(".cm-line", { hasText: "->- Subtype" }).click();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Person ->- Sub");
  await expect(page.getByRole("option", { name: "Subtype" })).toBeVisible();
  await page.waitForTimeout(100);
  await page.keyboard.press("Enter");
  await expect.poll(() => saved(page)).toContain("Person ->- Subtype\n");
  await expect(page.locator(".cell-check")).toContainText("No problems");
});
