import { expect, test, type Browser, type Page } from "@playwright/test";

const code = (page: Page) => page.getByLabel("PlantUML code");
const linkCell = (page: Page) => page.locator(".cell-link");
const drawing = (page: Page) => page.locator(".drawing svg");
const base = "@startuml\nclass Cat\nclass Dog\nCat --> Dog : chases\n@enduml";

const failures: string[] = [];
test.beforeEach(() => void failures.splice(0));
test.afterEach(() => expect(failures).toEqual([]));

async function person(browser: Browser, url = "/edit/", ready = true) {
  const context = await browser.newContext({ baseURL: "http://localhost:4173", viewport: { width: 1200, height: 800 } });
  const page = await context.newPage();
  // Anything the content policy blocks shows up as a console error.
  page.on("console", (message) => {
    if (/content security policy/i.test(message.text())) failures.push(message.text());
  });
  page.on("pageerror", (error) => failures.push(error.message));
  await page.addInitScript((source) => {
    if (!localStorage.getItem("diagramdesk:sheet")) {
      localStorage.setItem("diagramdesk:sheet", JSON.stringify({ name: "Pets", source }));
    }
  }, base);
  await page.goto(url);
  if (ready) await expect(drawing(page)).toBeVisible({ timeout: 15_000 });
  return page;
}
async function share(browser: Browser) {
  const owner = await person(browser);
  await owner.getByRole("button", { name: "Share" }).click();
  await owner.getByRole("button", { name: "Make the links" }).click();
  const view = await owner.getByLabel("View link", { exact: true }).inputValue();
  const edit = await owner.getByLabel("Edit link", { exact: true }).inputValue();
  await owner.keyboard.press("Escape");
  return { owner, view, edit };
}
async function editLine(page: Page, line: string, text: string) {
  await page.locator(".cm-line", { hasText: line }).first().click();
  await page.keyboard.press("Home");
  await page.keyboard.press("Shift+End");
  await page.keyboard.insertText(text);
}
const text = (page: Page) => page.locator(".cm-line").allTextContents().then((lines) => lines.join("\n"));

test("sharing gives two links, and both sides see each other's edits", async ({ browser }) => {
  const { owner, view, edit } = await share(browser);
  expect(view).toMatch(/\/s\/[\w-]{16}$/);
  expect(edit).toBe(`${view}#${edit.split("#")[1]}`);
  expect(owner.url()).toBe(edit);
  const [friend, viewer] = await Promise.all([person(browser, edit), person(browser, view)]);
  await expect(linkCell(owner)).toContainText("3 here");

  await editLine(friend, "class Dog", "class Hamster");
  await expect(code(owner)).toContainText("class Hamster");
  await expect(drawing(owner)).toContainText("Hamster");
  await expect(owner.locator(".cm-changed")).toHaveText("class Hamster");
  await expect(owner.locator(".drawing .is-changed", { hasText: "Hamster" })).toBeVisible();
  await expect(drawing(viewer)).toContainText("Hamster");
  await expect(owner.locator(".cm-changed")).toHaveCount(0, { timeout: 6000 });

  await owner.locator('.drawing .entity[data-qualified-name="Cat"]').dblclick();
  await owner.getByLabel("Name", { exact: true }).fill("Tiger");
  await owner.keyboard.press("Enter");
  await expect(code(friend)).toContainText("Tiger --> Dog");
  await owner.getByRole("textbox", { name: "Drawing" }).fill("Zoo");
  await expect(friend.getByRole("textbox", { name: "Drawing" })).toHaveValue("Zoo");
  await expect(viewer).toHaveTitle("Zoo - Diagram Desk");
});

test("undo takes back only your own change", async ({ browser }) => {
  const { owner, edit } = await share(browser);
  const friend = await person(browser, edit);
  await editLine(owner, "class Cat", "class Lion");
  await expect(code(friend)).toContainText("class Lion");
  await editLine(friend, "class Dog", "class Wolf");
  await expect(code(owner)).toContainText("class Wolf");
  await code(owner).focus();
  await owner.keyboard.press("ControlOrMeta+z");
  await expect(code(friend)).toContainText("class Cat");
  await expect(code(friend)).toContainText("class Wolf");
});

test("a view link cannot change anything, and can make a copy", async ({ browser }) => {
  const { view } = await share(browser);
  const viewer = await person(browser, view);
  await expect(linkCell(viewer)).toContainText("View only");
  await expect(code(viewer)).toHaveAttribute("contenteditable", "false");
  await expect(viewer.locator(".tools button").first()).toBeDisabled();
  await viewer.locator('.drawing .entity[data-qualified-name="Cat"]').dblclick();
  await expect(viewer.getByLabel("Name", { exact: true })).toHaveCount(0);
  await viewer.getByRole("button", { name: "Share" }).click();
  await expect(viewer.getByLabel("View link", { exact: true })).toHaveValue(view);
  await expect(viewer.getByLabel("Edit link", { exact: true })).toHaveCount(0);
  await viewer.keyboard.press("Escape");
  await viewer.setViewportSize({ width: 375, height: 700 });
  expect(await viewer.locator(".bar").evaluate((bar) => bar.scrollWidth <= bar.clientWidth)).toBe(true);
  await viewer.setViewportSize({ width: 1200, height: 800 });
  await viewer.getByRole("button", { name: "Make a copy" }).click();
  await expect(viewer).toHaveURL(/\/edit\/$/);
  await expect(linkCell(viewer)).toHaveCount(0);
  await expect(code(viewer)).toHaveAttribute("contenteditable", "true");
  await expect(code(viewer)).toContainText("Cat --> Dog : chases");
});

test("two edits to one line are shown side by side", async ({ browser }) => {
  const { owner, edit } = await share(browser);
  const friend = await person(browser, edit);
  // Hold the owner's save back, so both edits start from the same sheet.
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await owner.route("**/api/sheets/*", async (route) => {
    await held;
    await route.continue();
  });
  await editLine(owner, "chases", "Cat --> Dog : ignores");
  await owner.waitForTimeout(700);
  await editLine(friend, "chases", "Cat --> Dog : likes");
  await expect(linkCell(friend)).toContainText("Saved");
  release();
  const dialog = owner.getByRole("dialog", { name: /changed the same place/ });
  await expect(dialog.locator("pre")).toHaveText(["Cat --> Dog : ignores", "Cat --> Dog : likes"]);
  await expect(dialog.getByRole("button", { name: "Keep these" })).toBeDisabled();
  await owner.keyboard.press("Escape");
  await owner.keyboard.press("Escape");
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("Theirs").check();
  await dialog.getByRole("button", { name: "Keep these" }).click();
  await expect(code(owner)).toContainText("Cat --> Dog : likes");
  await expect(linkCell(owner)).toContainText("Saved");
  expect(await text(owner)).toBe(await text(friend));
});

test("someone else's edit does not interrupt a rename", async ({ browser }) => {
  const { owner, edit } = await share(browser);
  const friend = await person(browser, edit);
  await owner.locator('.drawing .entity[data-qualified-name="Cat"]').dblclick();
  const field = owner.getByLabel("Name", { exact: true });
  await field.fill("Lynx");
  await editLine(friend, "@startuml", "@startuml\nclass Bird");
  await expect(linkCell(friend)).toContainText("Saved");
  await owner.waitForTimeout(400);
  await expect(field).toHaveValue("Lynx");
  await field.press("Enter");
  for (const page of [owner, friend]) {
    await expect(code(page)).toContainText("Lynx --> Dog");
    await expect(code(page)).toContainText("class Bird");
  }
});

test("replacing the edit link and stopping both end the old access", async ({ browser }) => {
  const { owner, view, edit } = await share(browser);
  const friend = await person(browser, edit);
  const panel = owner.getByRole("dialog", { name: "Share" });
  await owner.getByRole("button", { name: "Share" }).click();
  await panel.getByRole("button", { name: "Replace edit link" }).click();
  await panel.getByRole("button", { name: "Make a new link" }).click();
  await expect(panel.getByLabel("Edit link", { exact: true })).not.toHaveValue(edit);
  await editLine(friend, "chases", "Cat --> Dog : too late");
  await expect(linkCell(friend)).toContainText("This edit link no longer works.");
  await expect(code(friend)).toContainText("too late");
  await expect(friend.getByRole("button", { name: "Make a copy" })).toBeVisible();

  const viewer = await person(browser, view);
  await panel.getByRole("button", { name: "Stop sharing" }).click();
  await panel.getByRole("button", { name: "Delete it" }).click();
  await expect(linkCell(viewer)).toContainText("no longer shared");
  await expect(linkCell(owner)).toContainText("no longer shared");
  await expect(code(owner)).toContainText("chases");
  const late = await person(browser, view, false);
  await expect(late.getByRole("heading", { name: "No sheet here" })).toBeVisible();
});

test("a shared sheet can be found again under Open", async ({ browser }) => {
  const { owner, edit } = await share(browser);
  await owner.goto("/edit/");
  await owner.getByRole("button", { name: "Open" }).click();
  await owner.getByRole("menuitem", { name: "Pets Shared" }).click();
  await expect(owner).toHaveURL(edit);
  await expect(linkCell(owner)).toContainText("Saved");
});

test("a shared sheet cannot run scripts or load from other sites", async ({ browser }) => {
  const { owner, edit } = await share(browser);
  const outside: string[] = [];
  owner.on("request", (request) => {
    if (!/^(http:\/\/localhost:4173|blob:|data:)/.test(request.url())) outside.push(request.url());
  });
  const nasty = [
    "@startuml", "!include https://example.com/x.puml", "class A [[javascript:alert(1)]]",
    'class B [[https://example.com]]', "note right of A : <img:https://example.com/a.png> <script>alert(1)</script>", "@enduml",
  ].join("\n");
  let alerted = false;
  owner.on("dialog", (dialog) => {
    alerted = true;
    void dialog.dismiss();
  });
  for (const source of [nasty, nasty.replace(/!include.*\n/, "")]) {
    await code(owner).click();
    await owner.keyboard.press("ControlOrMeta+a");
    await owner.keyboard.insertText(source);
    await owner.waitForTimeout(1500);
  }
  expect(outside).toEqual([]);
  expect(alerted).toBe(false);
  const links = await owner.locator(".drawing a").evaluateAll((all) =>
    all.map((a) => [a.getAttribute("href") ?? a.getAttribute("xlink:href"), a.getAttribute("rel")]),
  );
  expect(links.every(([href, rel]) => !/javascript/i.test(href ?? "") && rel === "noopener noreferrer")).toBe(true);
  failures.splice(0); // Blocked requests are the point of this test.
  expect(edit).toContain("#");
});
