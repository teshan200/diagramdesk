import { Client, StreamableHTTPClientTransport, type OAuthClientProvider } from "@modelcontextprotocol/client";
import { afterEach, expect } from "vitest";
import { startWorld, type Person, type World } from "./people.ts";

export const APP = "https://assistant.example/client.json";
export const BACK = "https://assistant.example/callback";
const details = (id: string) => ({
  client_id: id,
  client_name: "Test Assistant",
  redirect_uris: [BACK],
  grant_types: ["authorization_code", "refresh_token"],
  response_types: ["code"],
  token_endpoint_auth_method: "none",
});

const open: { close(): Promise<unknown> }[] = [];
afterEach(async () => {
  for (const item of open.splice(0).reverse()) await item.close();
});

export async function start(limits = {}, options: Parameters<typeof startWorld>[0] = {}) {
  const world = await startWorld({
    ...options,
    limits,
    view: new URL("./view-stub.js", import.meta.url).pathname.replace(/^\/(\w:)/, "$1"),
    fetchAppDetails: async (input) => {
      const id = input instanceof Request ? input.url : String(input);
      return Response.json(details(id), { headers: { "Cache-Control": "max-age=60" } });
    },
  });
  open.push(world.server);
  return world;
}

/** A chat app, with the official client doing its side of the sign-in. */
export function chatApp(world: World, appId = APP) {
  let verifier = "";
  const kept: { tokens?: any; asked?: URL } = {};
  const provider: OAuthClientProvider = {
    redirectUrl: BACK,
    clientMetadataUrl: appId,
    clientMetadata: details(appId),
    state: () => "some-state",
    clientInformation: () => ({ client_id: appId }),
    tokens: () => kept.tokens,
    saveTokens: (tokens) => void (kept.tokens = tokens),
    redirectToAuthorization: (url) => void (kept.asked = url),
    saveCodeVerifier: (value) => void (verifier = value),
    codeVerifier: () => verifier,
  };
  const transport = () => new StreamableHTTPClientTransport(new URL(`${world.root}/mcp`), { authProvider: provider });
  const connect = async () => {
    const client = new Client({ name: "test", version: "1" });
    await client.connect(transport());
    open.push(client);
    return client;
  };
  return { kept, transport, connect };
}

export const queryOf = (location: string, root: string) => new URL(location, root).search.slice(1);

/** Everything up to the permission page, as a signed-in person. */
export async function ask(world: World, who: Person, app = chatApp(world)) {
  await app.connect().catch(() => {});
  // Browsers are redirected. Scripts, such as this one, are told where to go instead.
  const response = await who.send(app.kept.asked!.href);
  return { app, location: (await response.json()).url as string };
}

export async function allow(world: World, who: Person, app = chatApp(world)) {
  const { location } = await ask(world, who, app);
  expect(location).toContain("/allow/?");
  const answer = await who.call("POST", "/auth/oauth2/consent", { accept: true, oauth_query: queryOf(location, world.root) });
  const back = new URL(answer.json.url);
  expect(back.origin + back.pathname).toBe(BACK);
  await app.transport().finishAuth(back.searchParams);
  return { app, client: await app.connect() };
}

const textOf = (result: any): string => result.content.map((part: any) => part.text).join("\n");
export const use = async (client: Client, name: string, args: Record<string, unknown> = {}) => {
  const result: any = await client.callTool({ name, arguments: args });
  return { text: textOf(result), failed: Boolean(result.isError), data: result.structuredContent, view: result._meta?.diagramdesk };
};
export const PETS = "@startuml\nclass Cat\nclass Dog\nCat --> Dog : chases\n@enduml";
