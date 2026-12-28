import { describe, expect, test } from "vitest";
import { allow, APP, ask, BACK, chatApp, queryOf, start, use } from "./chat-app.ts";

describe("signing in", () => {
  test("without permission there is nothing to use, only directions to sign in", async () => {
    const world = await start();
    const answer = await fetch(`${world.root}/mcp`, { method: "POST", body: "{}" });
    expect(answer.status).toBe(401);
    const where = /resource_metadata="([^"]+)"/.exec(answer.headers.get("www-authenticate")!)![1]!;
    const resource = await (await fetch(where)).json();
    expect(resource).toMatchObject({ resource: `${world.root}/mcp`, scopes_supported: ["diagrams"] });
    const issuer = new URL(resource.authorization_servers[0]);
    const about = await (await fetch(`${issuer.origin}/.well-known/oauth-authorization-server${issuer.pathname}`)).json();
    expect(about).toMatchObject({
      client_id_metadata_document_supported: true,
      authorization_response_iss_parameter_supported: true,
      code_challenge_methods_supported: ["S256"],
    });
    expect(about.token_endpoint_auth_methods_supported).toContain("none");
    expect(about.registration_endpoint).toBeUndefined();
  });

  test("a cookie from the website does not open the connector", async () => {
    const world = await start();
    const ann = await world.member("ann@example.org");
    const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    expect((await ann.send("/mcp", { method: "POST", body })).status).toBe(401);
    expect((await ann.send("/mcp", { method: "POST", body, headers: { Authorization: "Bearer made-up" } })).status).toBe(401);
  });

  test("someone signed out is asked to sign in first", async () => {
    const world = await start();
    const { location } = await ask(world, world.person());
    expect(location).toContain("/account/?");
  });

  test("a person can say no", async () => {
    const world = await start();
    const ann = await world.member("ann@example.org");
    const { location } = await ask(world, ann);
    const answer = await ann.call("POST", "/auth/oauth2/consent", { accept: false, oauth_query: queryOf(location, world.root) });
    expect(new URL(answer.json.url).searchParams.get("error")).toBe("access_denied");
    expect((await ann.call("GET", "/apps")).json.apps).toEqual([]);
  });

  test("a changed permission request is refused", async () => {
    const world = await start();
    const ann = await world.member("ann@example.org");
    const { location } = await ask(world, ann);
    const query = queryOf(location, world.root).replace(encodeURIComponent(BACK), encodeURIComponent("https://evil.example/"));
    const answer = await ann.call("POST", "/auth/oauth2/consent", { accept: true, oauth_query: query });
    expect(answer.status).toBe(400);
  });

  test("an app cannot send people to an address it did not list", async () => {
    const world = await start();
    const ann = await world.member("ann@example.org");
    const app = chatApp(world);
    await app.connect().catch(() => {});
    app.kept.asked!.searchParams.set("redirect_uri", "https://evil.example/");
    const response = await ann.send(app.kept.asked!.href);
    expect((response.headers.get("location") ?? "") + (await response.text())).not.toContain("evil.example/?");
  });

  test("disconnecting works at once, also for a token that is still valid", async () => {
    const world = await start();
    const ann = await world.member("ann@example.org");
    const { app, client } = await allow(world, ann);
    expect((await use(client, "list_diagrams")).text).toContain("no diagrams yet");
    expect((await ann.call("GET", "/apps")).json.apps).toMatchObject([{ id: APP, name: "Test Assistant" }]);
    await ann.call("POST", "/apps/disconnect", { id: APP });
    expect((await ann.call("GET", "/apps")).json.apps).toEqual([]);
    const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    const headers = { Authorization: `Bearer ${app.kept.tokens.access_token}`, "Content-Type": "application/json" };
    expect((await fetch(`${world.root}/mcp`, { method: "POST", body, headers })).status).toBe(401);
    const refresh = await fetch(`${world.root}/api/auth/oauth2/token`, {
      method: "POST",
      body: new URLSearchParams({ grant_type: "refresh_token", client_id: APP, refresh_token: app.kept.tokens.refresh_token }),
    });
    expect(refresh.status).toBe(400);
  });

  test("a refreshed token keeps working", async () => {
    const world = await start();
    const ann = await world.member("ann@example.org");
    const { app } = await allow(world, ann);
    // Leaving the website does not end what an app was allowed.
    await ann.call("POST", "/auth/sign-out", {});
    const old = app.kept.tokens.access_token;
    app.kept.tokens = { ...app.kept.tokens, access_token: "worn-out" };
    expect((await use(await app.connect(), "list_diagrams")).failed).toBe(false);
    expect(app.kept.tokens.access_token).not.toBe(old);
  });

  test("a new password disconnects every app", async () => {
    const world = await start();
    const ann = await world.member("ann@example.org");
    await allow(world, ann);
    await ann.call("POST", "/auth/request-password-reset", { email: "ann@example.org", redirectTo: "/account/" });
    const token = /reset-password\/([^?]+)/.exec(world.outbox.at(-1)!.text)![1];
    expect((await ann.call("POST", "/auth/reset-password", { newPassword: "another long password", token })).status).toBe(200);
    await ann.call("POST", "/auth/sign-in/email", { email: "ann@example.org", password: "another long password" });
    expect((await ann.call("GET", "/apps")).json.apps).toEqual([]);
  });

  test("a deleted account takes its connections with it", async () => {
    const world = await start();
    const ann = await world.member("ann@example.org");
    const { client } = await allow(world, ann);
    expect((await ann.call("POST", "/auth/delete-user", { password: world.PASSWORD })).status).toBe(200);
    await expect(use(client, "list_diagrams")).rejects.toThrow();
  });
});
