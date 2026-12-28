import { expect, test } from "@playwright/test";
import { check } from "./axe.ts";
import { newEmail, person, SITE } from "./people.ts";

test("a visitor finds the About page and sends a private message", async ({ browser }) => {
  const failures: string[] = [];
  const page = await person(browser, failures, { account: false });
  await page.goto("/");
  await page.getByRole("link", { name: "About and contact" }).click();
  await expect(page.getByRole("heading", { name: "About and contact" })).toBeVisible();
  await expect(page.getByText("made by Teshan Pamodya")).toBeVisible();
  await expect(page.getByRole("link", { name: "open an issue on GitHub" })).toHaveAttribute("href", /diagramdesk\/issues$/);
  await check(page, "about page");

  const email = newEmail();
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Message").fill("The arrows are lovely.");
  await page.route("**/api/messages", (route) => route.fulfill({ status: 502, json: { error: "Your message could not be sent." } }), { times: 1 });
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(page.getByRole("alert")).toHaveText("Your message could not be sent.");
  await expect(page.getByLabel("Message")).toHaveValue("The arrows are lovely.");
  await check(page, "about page with a problem");

  await page.getByRole("button", { name: "Send message" }).click();
  await expect(page.getByText("Your message was sent.")).toBeFocused();
  const mails: { replyTo?: string; text: string }[] = await (await page.request.get(`${SITE}/api/outbox`)).json();
  expect(mails.find((mail) => mail.replyTo === email)?.text).toContain("The arrows are lovely.");
  expect(await page.context().cookies()).toEqual([]);
  expect(failures).toEqual([]);
});
