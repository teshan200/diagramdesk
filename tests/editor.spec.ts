import { expect, test, type Page } from "@playwright/test";

const drawing = (page: Page) => page.locator(".drawing svg");
const code = (page: Page) => page.getByLabel("PlantUML code");

async function write(page: Page, source: string) {
  await code(page).click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText(source);
}

test.beforeEach(async ({ page }) => {
  await page.goto("/edit/");
  await expect(drawing(page)).toBeVisible({ timeout: 15_000 });
});

test("typing redraws the sheet, and a reload keeps it", async ({ page }) => {
  await write(page, "@startuml\nCat -> Dog : meow\n@enduml");
  await expect(drawing(page)).toContainText("meow");
  await page.waitForTimeout(400);
  await page.reload();
  await expect(drawing(page)).toContainText("meow", { timeout: 15_000 });
});

test("picking a message selects its line, and the cursor marks the message", async ({ page }) => {
  await page.locator(".drawing .message", { hasText: "Find a free copy" }).locator("text").click();
  await expect(page.locator(".cm-activeLine")).toContainText("Find a free copy");
  await expect(page.locator(".drawing .is-active", { hasText: "Find a free copy" })).toBeVisible();
});

test("broken code keeps the last drawing, unlinked, and names the line", async ({ page }) => {
  await write(page, "@startuml\nCat -> Dog : meow\n@enduml");
  await expect(drawing(page)).toContainText("meow");
  await write(page, "@startuml\nfoo ((\nCat -> Dog : meow\n@enduml");
  await expect(page.getByRole("button", { name: "Line 2: not valid PlantUML" })).toBeVisible();
  await expect(drawing(page)).toContainText("meow");
  await expect(page.locator(".drawing .is-active")).toHaveCount(0);
});

test("inserting is one undo step", async ({ page }) => {
  await page.getByRole("button", { name: "Actor" }).click();
  await expect(code(page)).toContainText("actor Person");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(code(page)).not.toContainText("actor Person");
});

test("every starter draws", async ({ page }) => {
  for (const [type, text] of [
    ["Class", "Bicycle"], ["State", "Holding"], ["Activity", "Boil"], ["Component", "Logger"],
    ["Use case", "Member"], ["Entity relation", "Recipe"], ["Mind map", "Tomatoes"],
  ] as const) {
    await page.getByRole("button", { name: "New", exact: true }).click();
    await page.getByRole("menuitem", { name: type }).click();
    await expect(drawing(page)).toContainText(text);
    await expect(page.locator(".cell-check")).toContainText("No problems");
  }
});

test("exports all three formats", async ({ page }) => {
  for (const [format, file] of [["SVG", "svg"], ["PNG", "png"], ["PUML", "puml"]] as const) {
    await page.getByRole("button", { name: "Export" }).click();
    const download = page.waitForEvent("download");
    await page.getByRole("menuitem", { name: format }).click();
    expect((await download).suggestedFilename()).toBe(`library-book-loan.${file}`);
  }
});

test("scripts in a diagram never reach the page", async ({ page }) => {
  await write(page, "@startuml\nCat -> Dog : [[javascript:alert(1) click]] <img src=x onerror=alert(1)>\n@enduml");
  await expect(drawing(page)).toContainText("click");
  const unsafe = await drawing(page).evaluate((svg) =>
    [svg, ...svg.querySelectorAll("*")].some(
      (node) => node.tagName.toLowerCase() === "script" ||
        [...node.attributes].some((a) => a.name.startsWith("on") || /^\s*javascript:/i.test(a.value)),
    ),
  );
  expect(unsafe).toBe(false);
});

test("the keyboard can zoom and fit", async ({ page }) => {
  const scale = page.locator(".scale output");
  const before = await scale.textContent();
  await page.getByRole("application").focus();
  await page.keyboard.press("+");
  await expect(scale).not.toHaveText(before!);
  await page.keyboard.press("0");
  await expect(scale).toHaveText(before!);
});
