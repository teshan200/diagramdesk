import { expect, type Browser, type Page } from "@playwright/test";

export const SITE = "http://localhost:4173";
export const PASSWORD = "a long enough password";
let count = 0;
export const newEmail = () => `person${process.pid}-${Date.now()}-${count++}@example.org`;

/** The link in the newest message to this address. */
export async function mailedLink(page: Page, email: string, about = /./): Promise<string> {
  let found = "";
  await expect
    .poll(async () => {
      const mails: { to: string; subject: string; text: string }[] = await (await page.request.get(`${SITE}/api/outbox`)).json();
      found = /https?:\S+\/api\/auth\/\S+/.exec(mails.findLast((mail) => mail.to === email && about.test(mail.subject))?.text ?? "")?.[0] ?? "";
      return found;
    })
    .not.toBe("");
  return found;
}

/** Signs up without going through the forms, for tests about something else. */
export async function signUp(page: Page, email = newEmail()) {
  const answer = await page.request.post(`${SITE}/api/auth/sign-up/email`, {
    headers: { Origin: SITE },
    data: { name: "Someone", email, password: PASSWORD, callbackURL: "/account/" },
  });
  expect(answer.ok()).toBe(true);
  await page.request.get(await mailedLink(page, email));
  return email;
}

export const petShop = "@startuml\nclass Cat\nclass Dog\nCat --> Dog : chases\n@enduml";

/** One person with their own browser, holding a small drawing. */
export async function person(browser: Browser, failures: string[], { account = true, width = 1200 } = {}) {
  const context = await browser.newContext({ baseURL: SITE, viewport: { width, height: 800 } });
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
  }, petShop);
  if (account) await signUp(page);
  return page;
}

/** Saves a diagram to the account without opening the editor. */
export async function saveSheet(page: Page, name: string, source: string): Promise<string> {
  const answer = await page.request.post(`${SITE}/api/sheets`, { headers: { Origin: SITE }, data: { name, source } });
  expect(answer.ok()).toBe(true);
  return (await answer.json()).sheet.id;
}

export const openSheet = async (page: Page, url = "/edit/") => {
  await page.goto(url);
  await expect(page.locator(".drawing svg")).toBeVisible({ timeout: 15_000 });
  return page;
};
