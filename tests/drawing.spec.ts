import { expect, test, type Locator, type Page } from "@playwright/test";

const saved = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem("diagramdesk:sheet")!).source as string);
const part = (page: Page, name: string) => page.locator(`.drawing :is(.entity, .participant-head)[data-qualified-name="${name}"]`);
const message = (page: Page, text: string) => page.locator(".drawing .message", { hasText: text }).locator("text").first();

async function open(page: Page, source: string) {
  await page.addInitScript((text) => {
    if (!localStorage.getItem("diagramdesk:sheet")) {
      localStorage.setItem("diagramdesk:sheet", JSON.stringify({ name: "Test", source: text }));
    }
  }, source);
  await page.goto("/edit/");
  await expect(page.locator(".drawing svg")).toBeVisible({ timeout: 15_000 });
}
async function middle(target: Locator) {
  const box = (await target.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}
async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 4 });
  await page.mouse.move(to.x, to.y, { steps: 4 });
  await page.mouse.up();
}

const talk = '@startuml\nactor Ann\nparticipant Bob\nparticipant Cy\nAnn -> Bob : first\nBob -> Cy : second\nCy -> Ann : third\n@enduml';
const shapes = "@startuml\nclass Cat\nclass Dog\nCat --> Dog : chases\n@enduml";

test("double-click renames a part everywhere, and one undo brings it back", async ({ page }) => {
  await open(page, shapes);
  await part(page, "Cat").dblclick();
  await page.getByLabel("Name", { exact: true }).fill("Tiger");
  await page.keyboard.press("Enter");
  await expect(part(page, "Tiger")).toBeVisible();
  await expect.poll(() => saved(page)).toBe(shapes.replaceAll("Cat", "Tiger"));
  await page.keyboard.press("ControlOrMeta+z");
  await expect(part(page, "Cat")).toBeVisible();
  await expect.poll(() => saved(page)).toBe(shapes);
});

test("Escape and an unchanged name leave the code alone", async ({ page }) => {
  await open(page, shapes);
  await part(page, "Cat").dblclick();
  await page.getByLabel("Name", { exact: true }).fill("Tiger");
  await page.keyboard.press("Escape");
  await expect(page.getByLabel("Name", { exact: true })).toHaveCount(0);
  await part(page, "Cat").dblclick();
  await page.keyboard.press("Enter");
  await page.waitForTimeout(500);
  expect(await saved(page)).toBe(shapes);
});

test("a clashing name is refused with a reason", async ({ page }) => {
  await open(page, shapes);
  await part(page, "Cat").dblclick();
  await page.getByLabel("Name", { exact: true }).fill("Dog");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("alert")).toHaveText('There is already something called "Dog".');
  await expect(page.getByLabel("Name", { exact: true })).toBeVisible();
});

test("double-click changes the words on an arrow", async ({ page }) => {
  await open(page, talk);
  await message(page, "second").dblclick();
  await page.getByLabel("Arrow label").fill("pass it on");
  await page.keyboard.press("Enter");
  await expect.poll(() => saved(page)).toContain("Bob -> Cy : pass it on");
});

test("dragging the handle connects two classes and asks for the arrow and label", async ({ page }) => {
  await open(page, shapes);
  await part(page, "Dog").hover();
  await drag(page, await middle(page.locator(".connect-handle")), await middle(part(page, "Cat")));
  await page.getByRole("menuitem", { name: "Is a kind of" }).click();
  await page.getByLabel("Arrow label").fill("friend");
  await page.keyboard.press("Enter");
  await expect.poll(() => saved(page)).toBe(shapes.replace("\n@enduml", "\nDog --|> Cat : friend\n@enduml"));
});

test("a drag that ends on empty paper changes nothing", async ({ page }) => {
  await open(page, shapes);
  await part(page, "Dog").hover();
  const start = await middle(page.locator(".connect-handle"));
  await drag(page, start, { x: start.x + 250, y: start.y });
  await page.waitForTimeout(500);
  expect(await saved(page)).toBe(shapes);
});

test("a dropped sequence arrow finds the nearest lifeline", async ({ page }) => {
  await open(page, talk);
  await part(page, "Ann").hover();
  const target = await middle(part(page, "Cy"));
  await drag(page, await middle(page.locator(".connect-handle")), { x: target.x + 8, y: target.y + 90 });
  await page.getByRole("menuitem", { name: "Reply" }).click();
  await page.keyboard.press("Enter");
  await expect.poll(() => saved(page)).toContain("Cy -> Ann : third\nAnn --> Cy\n@enduml");
});

test("messages can be dragged into a new order", async ({ page }) => {
  await open(page, talk);
  const third = await middle(message(page, "third"));
  const first = await middle(message(page, "first"));
  await drag(page, third, { x: third.x, y: first.y - 12 });
  await expect.poll(() => saved(page)).toContain("Cy -> Ann : third\nAnn -> Bob : first\nBob -> Cy : second");
});

test("participants can be dragged into a new order", async ({ page }) => {
  await open(page, talk);
  const cy = await middle(part(page, "Cy"));
  const ann = await middle(part(page, "Ann"));
  await drag(page, cy, { x: ann.x - 20, y: cy.y });
  await expect.poll(() => saved(page)).toContain("participant Cy\nactor Ann\nparticipant Bob\n");
});

test("the keyboard alone can rename, connect and reorder", async ({ page }) => {
  await open(page, talk);
  const sheet = page.getByRole("application");
  await message(page, "first").click();
  await sheet.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Label" })).toBeFocused();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect.poll(() => saved(page)).toContain("Bob -> Cy : second\nAnn -> Bob : first\n");

  await part(page, "Bob").click();
  await sheet.focus();
  await page.keyboard.press("F2");
  await page.getByLabel("Name", { exact: true }).fill("Bo Smith");
  await page.keyboard.press("Enter");
  await expect.poll(() => saved(page)).toContain('participant "Bo Smith" as Bob');

  await part(page, "Ann").click();
  await sheet.focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitem", { name: "Message ->", exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Arrow label")).toBeVisible();
  await expect.poll(() => saved(page)).toContain("Ann -> Bob\n@enduml");
});

test("a shape takes a colour from the menu and stays selected", async ({ page }) => {
  await open(page, shapes);
  await part(page, "Cat").click();
  await page.getByRole("button", { name: "Colour" }).click();
  await expect(page.getByRole("menuitemradio", { name: "No colour" })).toBeFocused();
  await page.getByRole("menuitemradio", { name: "Green" }).click();
  await expect.poll(() => saved(page)).toBe(shapes.replace("class Cat", "class Cat #CFE3C4"));
  await page.getByRole("button", { name: "Colour" }).click();
  await expect(page.getByRole("menuitemradio", { name: "Green" })).toHaveAttribute("aria-checked", "true");
  await page.getByRole("menuitemradio", { name: "No colour" }).click();
  await expect.poll(() => saved(page)).toBe(shapes);
});

test("an arrow takes a colour and a note", async ({ page }) => {
  await open(page, talk);
  await message(page, "second").click();
  await page.getByRole("button", { name: "Colour" }).click();
  await page.getByRole("menuitemradio", { name: "Blue" }).click();
  await expect.poll(() => saved(page)).toContain("Bob -[#2F7199]> Cy : second");
  await page.getByRole("button", { name: "Add note" }).click();
  await page.getByLabel("Note", { exact: true }).fill("quietly");
  await page.keyboard.press("Enter");
  await expect.poll(() => saved(page)).toContain("Cy : second\nnote right : quietly\n");
  await expect(page.locator(".drawing text", { hasText: "quietly" })).toBeVisible();
});

test("a note can be added to a shape and deleted again", async ({ page }) => {
  await open(page, shapes);
  await part(page, "Dog").click();
  await page.getByRole("button", { name: "Add note" }).click();
  await page.getByLabel("Note", { exact: true }).fill("Barks");
  await page.keyboard.press("Enter");
  await expect.poll(() => saved(page)).toContain("note right of Dog : Barks\n@enduml");
  await page.keyboard.press("Escape");
  await page.locator(".drawing text", { hasText: "Barks" }).click();
  await expect(page.getByRole("toolbar", { name: "Edit selection" }).getByRole("button")).toHaveText(["Delete"]);
  await page.getByRole("button", { name: "Delete" }).click();
  await expect.poll(() => saved(page)).toBe(shapes);
});

test("the Delete key removes a shape with its arrows, and one undo brings them back", async ({ page }) => {
  await open(page, talk);
  await part(page, "Bob").click();
  await page.keyboard.press("Delete");
  await expect.poll(() => saved(page)).toBe("@startuml\nactor Ann\nparticipant Cy\nCy -> Ann : third\n@enduml");
  await expect(page.getByRole("status").filter({ hasText: "Deleted Bob" })).toHaveText("Deleted Bob with 2 arrows. Undo brings it all back.");
  await expect(page.getByRole("toolbar", { name: "Edit selection" })).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => saved(page)).toBe(talk);
});

test("the last shape cannot be deleted", async ({ page }) => {
  await open(page, "@startuml\nclass Cat\n@enduml");
  await part(page, "Cat").click();
  await page.keyboard.press("Delete");
  await expect(page.getByRole("alert")).toHaveText("This is the last part, and a drawing cannot be empty.");
});

test("dragging empty paper still pans", async ({ page }) => {
  await open(page, talk);
  const before = await middle(part(page, "Ann"));
  const sheet = (await page.locator(".viewport").boundingBox())!;
  await drag(page, { x: sheet.x + 60, y: sheet.y + 300 }, { x: sheet.x + 120, y: sheet.y + 340 });
  const after = await middle(part(page, "Ann"));
  expect(Math.round(after.x - before.x)).toBe(60);
  expect(await saved(page)).toBe(talk);
});

test("the tools stay on the sheet on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 760 });
  await open(page, talk);
  for (const name of ["Ann", "Bob", "Cy"]) {
    await part(page, name).click();
    const tools = (await page.getByRole("toolbar", { name: "Edit selection" }).boundingBox())!;
    const sheet = (await page.locator(".viewport").boundingBox())!;
    expect(tools.x).toBeGreaterThanOrEqual(sheet.x);
    expect(tools.y).toBeGreaterThanOrEqual(sheet.y);
    expect(tools.x + tools.width).toBeLessThanOrEqual(sheet.x + sheet.width);
    await page.keyboard.press("Escape");
  }
});
