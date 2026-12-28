import { expect, test, type Page } from "@playwright/test";
import { signUp } from "./people.ts";

const drawing = (page: Page) => page.locator(".drawing svg");
const engineRequests = (page: Page) => {
  const urls: string[] = [];
  page.on("request", (request) => {
    if (/plantuml|viz-global/.test(request.url())) urls.push(request.url());
  });
  return urls;
};

test("shows a drawing at once and loads the engine only for an edit", async ({ page }) => {
  const requests = engineRequests(page);
  await page.goto("/");
  await expect(drawing(page)).toContainText("Dune");
  await expect(page.locator(".drawing .is-active", { hasText: "Dune" })).toBeVisible();
  expect(requests).toEqual([]);

  await page.getByText('Borrow "Dune"').first().dblclick();
  await page.keyboard.press("End");
  await page.keyboard.type(" and Emma");
  await expect(drawing(page)).toContainText("and Emma", { timeout: 15_000 });
});

test("picking a sample puts it on the live sheet", async ({ page }) => {
  await page.goto("/");
  await expect(drawing(page)).toContainText("Dune");
  await page.getByRole("link", { name: "State" }).click();
  await expect(drawing(page)).toContainText("Holding");
  await expect(page.getByLabel("PlantUML code")).toContainText("courier drops parcel");
  await expect(page.locator(".cell-type")).toContainText("State");
});

test("an edited sheet carries on in the editor", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Class" }).click();
  await expect(drawing(page)).toContainText("Bicycle");
  await page.getByRole("link", { name: "Continue in the editor" }).click();
  await expect(page).toHaveURL(/\/edit\/$/);
  await expect(drawing(page)).toContainText("Bicycle", { timeout: 15_000 });
});

test("saved work is not replaced without asking", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() =>
    localStorage.setItem("diagramdesk:sheet", JSON.stringify({ name: "Mine", source: "@startuml\nKeep -> This\n@enduml" })),
  );
  await page.getByRole("link", { name: "Class" }).click();
  await expect(drawing(page)).toContainText("Bicycle");
  let question = "";
  page.once("dialog", (dialog) => {
    question = dialog.message();
    void dialog.dismiss();
  });
  await page.getByRole("link", { name: "Continue in the editor" }).click();
  expect(question).toContain('"Mine"');
  await page.goto("/edit/");
  await expect(drawing(page)).toContainText("Keep", { timeout: 15_000 });
});

test("the page scrolls when the pointer is over the sheet", async ({ page }) => {
  await page.goto("/");
  await expect(drawing(page)).toBeVisible();
  await page.locator(".viewport").hover();
  await page.mouse.wheel(0, 300);
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(200);
});

test("tells people about accounts, sharing and the connector, and takes them there", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  const section = page.getByRole("region", { name: "One sheet, several hands" });
  await expect(section.getByRole("term")).toHaveText([
    "Keep your diagrams", "Let people watch", "Edit together", "Draw with Claude or ChatGPT",
  ]);
  const revision = section.getByRole("img");
  await revision.scrollIntoViewIfNeeded();
  await expect.poll(() => revision.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(200);
  await section.getByRole("link", { name: "How to connect" }).click();
  await expect(page.getByRole("heading", { name: "Use with Claude and ChatGPT" })).toBeVisible();
  await page.goBack();
  await page.getByRole("link", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await signUp(page);
  await page.goto("/");
  await expect(page.getByRole("link", { name: "My diagrams" })).toBeVisible();
  await page.setViewportSize({ width: 375, height: 700 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(errors).toEqual([]);
});
