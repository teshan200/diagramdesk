import { Client, StreamableHTTPClientTransport, type OAuthClientProvider } from "@modelcontextprotocol/client";
import { expect, test, type Page } from "@playwright/test";
import { check } from "./axe.ts";
import { newEmail, openSheet, PASSWORD, person, petShop, signUp, SITE } from "./people.ts";

const failures: string[] = [];
test.beforeEach(() => void failures.splice(0));
test.afterEach(() => expect(failures).toEqual([]));

const APP = "https://assistant.example/client.json";
const BACK = "https://assistant.example/callback";

/** A chat app using the official client. Where it sends people is up to the test. */
function assistant() {
  let verifier = "";
  let tokens: any;
  let asked: URL | undefined;
  const authProvider: OAuthClientProvider = {
    redirectUrl: BACK,
    clientMetadataUrl: APP,
    clientMetadata: { client_name: "Test Assistant", redirect_uris: [BACK], grant_types: ["authorization_code", "refresh_token"] },
    state: () => "state",
    clientInformation: () => ({ client_id: APP }),
    tokens: () => tokens,
    saveTokens: (next) => void (tokens = next),
    redirectToAuthorization: (url) => void (asked = url),
    saveCodeVerifier: (value) => void (verifier = value),
    codeVerifier: () => verifier,
  };
  const transport = () => new StreamableHTTPClientTransport(new URL(`${SITE}/mcp`), { authProvider });
  const connect = async () => {
    const client = new Client({ name: "test", version: "1" });
    await client.connect(transport());
    return client;
  };
  return {
    async signInAddress() {
      await connect().catch(() => {});
      return asked!.href;
    },
    async finish(address: string) {
      await transport().finishAuth(new URL(address).searchParams);
      return connect();
    },
  };
}

/** Stops at the app's own address, as if the app had received its answer. */
async function answerFrom(page: Page) {
  await page.route("https://assistant.example/**", (route) => route.fulfill({ body: "Back in the app" }));
  return () => page.waitForURL(/assistant\.example\/callback/).then(() => page.url());
}

test("connecting, from signed out to a change that shows up live, to disconnecting", async ({ browser }) => {
  const page = await person(browser, failures, { account: false });
  const email = await signUp(page, newEmail());
  await page.context().clearCookies();
  const app = assistant();
  const answer = await answerFrom(page);

  await page.goto(await app.signInAddress());
  await expect(page.getByText("An app wants to use your Diagram Desk account.")).toBeVisible();
  expect(page.url()).not.toContain("sig=");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Connect an app" })).toBeVisible();
  await expect(page.locator("dl")).toContainText("Test Assistant");
  await expect(page.locator("dl")).toContainText("assistant.example");
  await expect(page.locator("dl")).toContainText(email);
  await check(page, "allow an app");
  await page.getByRole("button", { name: "Allow", exact: true }).click();
  const client = await app.finish(await answer());

  const made: any = await client.callTool({ name: "create_diagram", arguments: { name: "Pets", code: petShop } });
  const { id, url } = made.structuredContent;
  await openSheet(page, url);
  await client.callTool({
    name: "update_diagram",
    arguments: { diagram: id, revision: 1, edits: [{ find: "chases", replace: "likes" }] },
  });
  await expect(page.locator(".drawing svg")).toContainText("likes");
  await expect(page.locator(".drawing .is-changed").first()).toBeVisible();

  await page.goto("/account/");
  await page.getByRole("button", { name: "Disconnect Test Assistant" }).click();
  await expect(page.getByRole("link", { name: "How to connect them" })).toBeVisible();
  await expect(client.callTool({ name: "list_diagrams", arguments: {} })).rejects.toThrow();
});

test("saying no connects nothing", async ({ browser }) => {
  const page = await person(browser, failures);
  const answer = await answerFrom(page);
  await page.goto(await assistant().signInAddress());
  await page.getByRole("button", { name: "Do not allow" }).click();
  expect(await answer()).toContain("error=access_denied");
  await page.goto("/account/");
  await expect(page.getByRole("link", { name: "How to connect them" })).toBeVisible();
});

test("the connect page gives the address to copy", async ({ page }) => {
  await page.goto("/connect/");
  await expect(page.getByLabel("Connector address", { exact: true })).toHaveValue(`${SITE}/mcp`);
  await expect(page.getByLabel("Command", { exact: true })).toHaveValue(`claude mcp add --transport http diagramdesk ${SITE}/mcp`);
  await page.setViewportSize({ width: 375, height: 700 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("the drawing works inside a chat that blocks everything outside", async ({ browser }) => {
  const page = await person(browser, failures);
  const answer = await answerFrom(page);
  const app = assistant();
  await page.goto(await app.signInAddress());
  await page.getByRole("button", { name: "Allow", exact: true }).click();
  const client = await app.finish(await answer());
  const code = petShop.replace("chases", "<img src=x onerror=alert(1)> [[https://evil.example chases]]");
  const made: any = await client.callTool({ name: "create_diagram", arguments: { name: "Pets", code } });
  const changed = await client.callTool({
    name: "update_diagram",
    arguments: { diagram: made.structuredContent.id, revision: 1, edits: [{ find: "class Dog", replace: "class Hound" }, { find: "> Dog", replace: "> Hound" }] },
  });
  const { contents } = await client.readResource({ uri: "ui://diagramdesk/drawing.html" });
  const policy = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:">`;
  const html = (contents[0] as { text: string }).text.replace("<head>", `<head>${policy}`);

  // The smallest chat there can be: it answers the drawing's hello, then hands over the result.
  const chat = await browser.newPage({ viewport: { width: 700, height: 600 } });
  chat.on("pageerror", (error) => failures.push(error.message));
  await chat.route("https://chat.example/", (route) => route.fulfill({ contentType: "text/html", body: "<!doctype html>" }));
  await chat.goto("https://chat.example/");
  await chat.evaluate(
    ([html, result]) => {
      const heard: any[] = ((window as any).heard = []);
      const frame = document.createElement("iframe");
      frame.sandbox.add("allow-scripts");
      frame.style.cssText = "width:640px;height:560px;border:0";
      const reply = (message: object) => frame.contentWindow!.postMessage({ jsonrpc: "2.0", ...message }, "*");
      addEventListener("message", ({ data }) => {
        heard.push(data);
        if (data.method === "ui/initialize") {
          reply({
            id: data.id,
            result: {
              protocolVersion: data.params.protocolVersion,
              hostInfo: { name: "chat", version: "1" },
              hostCapabilities: { openLinks: {}, updateModelContext: { text: {} } },
              hostContext: { theme: "dark" },
            },
          });
        } else if (data.method === "ui/notifications/initialized") {
          reply({ method: "ui/notifications/tool-result", params: result });
        } else if (data.id !== undefined && data.method) reply({ id: data.id, result: {} });
      });
      frame.srcdoc = html as string;
      document.body.append(frame);
    },
    [html, changed] as const,
  );
  const view = chat.frameLocator("iframe");
  await expect(view.locator(".paper svg")).toContainText("Hound");
  await expect(view.locator(".title-block")).toContainText("Pets");
  await expect(view.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(view.locator(".is-changed").first()).toBeVisible();
  await expect(view.locator("svg :is(a, image, script)")).toHaveCount(0);
  const heard = (method: string) => chat.evaluate((name) => (window as any).heard.filter((item: any) => item.method === name), method);
  await view.getByText("Hound").click();
  await expect(view.getByRole("status")).toContainText("Selected line 3: class Hound");
  await expect.poll(async () => JSON.stringify(await heard("ui/update-model-context"))).toContain("class Hound");
  await view.getByRole("button", { name: "Open in Diagram Desk" }).click();
  await expect.poll(async () => (await heard("ui/open-link"))[0]?.params.url).toBe(made.structuredContent.url);
  // Icons that the drawing holds are shown. A picture from elsewhere is not.
  const c4 = '@startuml\n!include <C4/C4_Context>\nPerson(ann, "Ann")\nSystem(shop, "<img:https://evil.example/x.png> Shop")\nRel(ann, shop, "Buys")\n@enduml';
  const shop = await client.callTool({ name: "create_diagram", arguments: { name: "Shop", code: c4 } });
  expect(shop.isError, JSON.stringify(shop.content)).toBeFalsy();
  await chat.evaluate((params) => {
    document.querySelector("iframe")!.contentWindow!.postMessage({ jsonrpc: "2.0", method: "ui/notifications/tool-result", params }, "*");
  }, shop);
  await expect(view.locator(".paper svg")).toContainText("Buys");
  await expect(view.locator("svg image")).toHaveCount(1);
  await expect(view.locator("svg image")).toHaveAttribute("href", /^data:image\/png/);
  await view.getByText("Buys").click();
  await expect(view.getByRole("status")).toContainText('Selected line 5: Rel(ann, shop, "Buys")');
  await check(chat, "drawing in a chat", chat.frames()[1]!);
  await chat.screenshot({ path: "test-results/chat-view.png" });
});
