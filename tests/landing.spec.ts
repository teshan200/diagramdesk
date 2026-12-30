import { expect, test, type Page } from "@playwright/test";
import { starters, typeNames } from "../packages/puml/src/index.ts";
import { check } from "./axe.ts";
import { SITE, signUp } from "./people.ts";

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

test("shows every kind of diagram and a live sheet before any scrolling", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 650 });
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Draw UML, ER and C4 diagrams");
  const kinds = page.getByRole("region", { name: "What you can draw" }).getByRole("link");
  await expect(kinds).toHaveText(starters.map(({ type }) => typeNames[type]));
  expect(await kinds.evaluateAll((links) => links.map((link) => (link as HTMLElement).dataset.sample))).toEqual(starters.map(({ type }) => type));
  for (const kind of await kinds.all()) await expect(kind).toBeInViewport({ ratio: 1 });
  await expect(page.getByText("This sheet is live.")).toBeInViewport();
  // Claude, ChatGPT and MCP are there too, as one more way to draw.
  await expect(page.getByText("By hand, in code, or by asking Claude or ChatGPT")).toBeInViewport({ ratio: 1 });
  await expect(page.getByText("connect over MCP")).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole("link", { name: "Ask Claude or ChatGPT", exact: true })).toBeInViewport({ ratio: 1 });
});

test("no picture on the page is missing or stretched", async ({ page }) => {
  await page.goto("/");
  const pictures = await page.locator("main img").evaluateAll((images) =>
    Promise.all(
      (images as HTMLImageElement[]).map(async (image) => {
        image.loading = "eager";
        await image.decode();
        const { width, height } = image.getBoundingClientRect();
        return { src: image.getAttribute("src"), off: Math.abs((width / height) * (image.naturalHeight / image.naturalWidth) - 1) };
      }),
    ),
  );
  expect(pictures).toHaveLength(starters.length + 5);
  expect(pictures.filter(({ off }) => off > 0.02)).toEqual([]);
});

test("picking a kind puts it on the live sheet", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await expect(drawing(page)).toContainText("Dune");
  const picked = page.locator("[data-sample][aria-current]");
  await expect(picked).toHaveText("Sequence");
  const state = page.getByRole("link", { name: "State" });
  await state.click();
  await expect(picked).toHaveText("State");
  await expect(drawing(page)).toContainText("Holding");
  // The whole sheet is on screen, and so are the kinds, to pick the next one.
  await expect(page.locator(".cell-type")).toBeInViewport({ ratio: 1 });
  await expect(state).toBeInViewport({ ratio: 1 });
  await expect(page.getByLabel("PlantUML code")).toContainText("courier drops parcel");
  await expect(page.locator(".cell-type")).toContainText("State");
});

test("the C4 sample shows at once and can be edited", async ({ page }) => {
  const requests = engineRequests(page);
  await page.goto("/");
  await page.getByRole("link", { name: "C4" }).click();
  await expect(drawing(page)).toContainText("Bike owner");
  expect(requests).toEqual([]);
  await page.locator(".cm-line", { hasText: "Marks jobs done" }).click();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.insertText('Rel(mechanic, parts, "Complains")');
  await expect(drawing(page)).toContainText("Complains", { timeout: 15_000 });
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
  await expect(section.getByRole("term")).toHaveText(["Keep your diagrams", "Let people watch", "Edit together", "Go back"]);
  const revision = section.getByRole("img");
  await revision.scrollIntoViewIfNeeded();
  await expect.poll(() => revision.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(200);
  await page.getByRole("link", { name: "Connect Claude or ChatGPT" }).click();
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

test("picking a request to Claude or ChatGPT shows what was drawn", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Ask Claude or ChatGPT", exact: true }).click();
  const section = page.getByRole("region", { name: "Ask Claude or ChatGPT to draw it" });
  await expect(section.getByRole("heading")).toBeInViewport();
  // The other drawings are there, but hidden.
  const sheet = section.getByRole("figure");
  const showing = async (caption: string, drawing: RegExp) => {
    await expect(sheet).toHaveCount(1);
    await expect(sheet).toHaveText(caption);
    const image = sheet.getByRole("img", { name: drawing });
    await expect.poll(() => image.evaluate((each: HTMLImageElement) => each.naturalWidth)).toBeGreaterThan(200);
  };
  await expect(section.getByRole("radio", { name: "Hold the seat for ten minutes while they pay." })).toBeChecked();
  await showing("DrawingCinema seatTypeSequenceRevision2", /in red: Hold F7/);

  await section.getByText("And if they do not pay in time?").click();
  await showing("DrawingCinema seatTypeSequenceRevision3", /Release F7/);
  await expect(section.getByRole("radio", { checked: true })).toHaveAccessibleDescription(/Not saved, because the code has a mistake\..*as revision 3\./);
  await check(page, "landing page with the refused try picked");
  // The whole row can be clicked, also its answer.
  await section.getByText('Saved "Cinema tables"').click({ force: true });
  await showing("DrawingCinema tablesTypeER (crow's foot)Revision1", /Three tables/);
  await page.keyboard.press("ArrowDown");
  await showing("DrawingCinema seatTypeSequenceRevision1", /picks seat F7/);

  await expect(section.getByLabel("Connector address", { exact: true })).toHaveValue(`${SITE}/mcp`);
  await section.getByRole("button", { name: "Copy connector address" }).click();
  await expect(section.getByRole("status")).toHaveText("Copied");
});

test("someone's own diagram opens in the editor, from code, a link or a file", async ({ page }) => {
  const outside: string[] = [];
  page.on("request", (request) => {
    if (/^https?:/.test(request.url()) && new URL(request.url()).hostname !== "localhost") outside.push(request.url());
  });
  await page.goto("/");
  const box = page.getByLabel("Your code or link");
  const open = page.getByRole("button", { name: "Open in the editor" });
  await expect(open).toBeDisabled();

  await box.fill("sequenceDiagram\n  A->>B: hi");
  await open.click();
  await expect(page.getByRole("alert").filter({ hasText: "Mermaid" })).toBeVisible();
  await check(page, "landing page with a refused diagram");

  await box.fill("Baker -> Oven : Preheat to 220");
  await open.click();
  await expect(page).toHaveURL(/\/edit\/$/);
  await expect(drawing(page)).toContainText("Preheat to 220", { timeout: 15_000 });

  await page.goto("/");
  let question = "";
  page.once("dialog", (dialog) => {
    question = dialog.message();
    void dialog.accept();
  });
  await box.fill("https://www.plantuml.com/plantuml/uml/SyfFKj2rKt3CoKnELR1Io4ZDoSa70000");
  await open.click();
  await expect(drawing(page)).toContainText("hello", { timeout: 15_000 });
  expect(question).toContain('"Pasted diagram"');

  await page.goto("/");
  page.once("dialog", (dialog) => void dialog.accept());
  await page.locator("#own input[type=file]").setInputFiles({
    name: "bread.puml", mimeType: "text/plain", buffer: Buffer.from("@startuml\nFlour -> Dough : Mix\n@enduml"),
  });
  await expect(drawing(page)).toContainText("Mix", { timeout: 15_000 });
  await expect(page.getByLabel("Drawing", { exact: true })).toHaveValue("bread");
  expect(outside).toEqual([]);
});
