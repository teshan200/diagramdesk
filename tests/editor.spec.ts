import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { openSheet } from "./people.ts";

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
    ["Use case", "Member"], ["ER (crow's foot)", "Recipe"], ["ER (Chen)", "Adopts"], ["Mind map", "Tomatoes"],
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

test("opens a PlantUML link without contacting its site, and explains a bad one", async ({ page }) => {
  const outside: string[] = [];
  page.on("request", (request) => {
    if (/^https?:/.test(request.url()) && new URL(request.url()).host !== new URL(page.url()).host) outside.push(request.url());
  });
  await page.getByRole("button", { name: "Open", exact: true }).click();
  await page.getByRole("menuitem", { name: "A PlantUML link" }).click();
  const link = page.getByLabel("Link", { exact: true });
  await expect(link).toBeFocused();
  await link.fill("https://example.com/");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("alert").filter({ hasText: "no diagram in this link" })).toBeVisible();
  await link.fill("https://www.plantuml.com/plantuml/png/SyfFKj2rKt3CoKnELR1Io4ZDoSa70000");
  await page.keyboard.press("Enter");
  await expect(drawing(page)).toContainText("hello");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(code(page)).toContainText("Bob -> Alice : hello");
  await page.waitForTimeout(400);
  expect(outside).toEqual([]);
  await code(page).click();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(code(page)).toContainText("Borrow");
});

test("exports a link that opens as the same diagram", async ({ page }) => {
  await page.getByRole("button", { name: "Export" }).click();
  await page.getByRole("menuitem", { name: "PlantUML link" }).click();
  const link = await page.getByLabel("Page link", { exact: true }).inputValue();
  expect(link).toMatch(/^https:\/\/www\.plantuml\.com\/plantuml\/uml\/[\w-]+$/);
  await expect(page.getByLabel("Picture link", { exact: true })).toHaveValue(link.replace("/uml/", "/svg/"));
  await page.keyboard.press("Escape");
  await write(page, "@startuml\nCat -> Dog : meow\n@enduml");
  await page.getByRole("button", { name: "Open", exact: true }).click();
  await page.getByRole("menuitem", { name: "A PlantUML link" }).click();
  await page.getByLabel("Link", { exact: true }).fill(link);
  await page.getByRole("dialog").getByRole("button", { name: "Open" }).click();
  await expect(drawing(page)).toContainText("Find a free copy");
});

test("suggests names, arrows and words, and gets out of the way", async ({ page }) => {
  const list = page.getByRole("listbox");
  const text = () => page.evaluate(() => JSON.parse(localStorage.getItem("diagramdesk:sheet")!).source as string);
  await write(page, "@startuml\nactor Ann\nparticipant \"Front desk\" as Desk\n");
  await page.keyboard.type("An");
  await expect(list.getByRole("option")).toHaveText(["Ann"]);
  // The list ignores keys for a moment, so that nobody picks by accident.
  await page.waitForTimeout(100);
  await page.keyboard.press("Tab");
  await page.keyboard.type(" ");
  await expect(list.getByRole("option").first()).toContainText("Message");
  await page.waitForTimeout(100);
  await page.keyboard.press("Enter");
  await expect(list.getByRole("option")).toHaveText(["Ann", /^Desk\s*Front desk$/]);
  await page.keyboard.type("fro");
  await expect(list.getByRole("option")).toHaveCount(1);
  await page.waitForTimeout(100);
  await page.keyboard.press("Enter");
  await page.keyboard.type(" : Ann");
  await expect(list).toHaveCount(0);
  await page.keyboard.press("Enter");
  await page.keyboard.type("al");
  await expect(list.getByRole("option")).toHaveText([/^alt/]);
  await page.waitForTimeout(100);
  await page.keyboard.press("Enter");
  await page.keyboard.type("late");
  await expect.poll(text).toBe('@startuml\nactor Ann\nparticipant "Front desk" as Desk\nAnn -> Desk : Ann\nalt late\nend');
  await page.keyboard.press("ControlOrMeta+z");
  await page.keyboard.press("Control+Space");
  await expect(list).toHaveCount(0);
});

test("Enter after a finished name starts a new line", async ({ page }) => {
  await write(page, "@startuml\nactor Ann\nactor Bob\n");
  await page.keyboard.type("Ann -> Bob", { delay: 60 });
  await page.waitForTimeout(300);
  await page.keyboard.press("Enter");
  await page.keyboard.type("Bob -> Ann", { delay: 60 });
  await page.waitForTimeout(300);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Enter");
  await expect
    .poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("diagramdesk:sheet")!).source))
    .toBe("@startuml\nactor Ann\nactor Bob\nAnn -> Bob\nBob -> Ann\n");
});

test("a drawing with a web link can be saved as a picture", async ({ page }) => {
  await openSheet(page);
  await page.getByLabel("PlantUML code").click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText("@startuml\nclass Shop [[https://example.com]]\n@enduml");
  await expect(page.locator(".drawing svg a")).toHaveCount(1);
  await page.getByRole("button", { name: "Export", exact: true }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: /^PNG/ }).click();
  expect((await readFile((await (await download).path())!)).length).toBeGreaterThan(500);
});
