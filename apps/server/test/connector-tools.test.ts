import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { asked } from "../../../scripts/asked.ts";
import { allow, PETS, start, use } from "./chat-app.ts";

const fromWeb = (path: string) => readFileSync(new URL(`../../web/${path}`, import.meta.url), "utf8");
/** The words in a piece of a page, as people read them. */
const words = (html = "") => html.replace(/<[^>]+>/g, " ").replaceAll("&gt;", ">").replaceAll("&nbsp;", " ").replace(/\s+/g, " ").trim();

describe("tools", () => {
  async function connected(limits = {}, options: Parameters<typeof start>[1] = {}) {
    const world = await start(limits, options);
    const ann = await world.member("ann@example.org");
    const { client } = await allow(world, ann);
    return { world, ann, client };
  }

  test("each says what it does to the user's diagrams", async () => {
    const { client } = await connected();
    const { tools } = await client.listTools();
    const hints = Object.fromEntries(tools.map((tool) => [tool.name, tool.annotations]));
    expect(Object.keys(hints).sort()).toEqual([
      "check_diagram", "create_diagram", "get_diagram", "get_syntax_guide", "list_diagrams", "update_diagram",
    ]);
    expect(hints.get_diagram).toMatchObject({ readOnlyHint: true });
    expect(hints.create_diagram).toMatchObject({ readOnlyHint: false, destructiveHint: false });
    expect(hints.update_diagram).toMatchObject({ readOnlyHint: false, destructiveHint: true });
  });

  test("checking names the wrong line and saves nothing", async () => {
    const { client } = await connected();
    const bad = await use(client, "check_diagram", { code: "@startuml\nA -> B\n!!bad\n@enduml" });
    expect(bad).toMatchObject({ failed: true });
    expect(bad.text).toContain("Line 3");
    expect(bad.text).toContain("> !!bad");
    expect((await use(client, "check_diagram", { code: "```plantuml\nA -> B : hi\n```" })).failed).toBe(false);
    expect((await use(client, "create_diagram", { name: "Bad", code: "@startuml\n!!bad\n@enduml" })).failed).toBe(true);
    expect((await use(client, "list_diagrams")).text).toContain("no diagrams yet");
  });

  test("the guide's examples all draw", async () => {
    const { client } = await connected();
    for (const type of ["sequence", "class", "state", "activity", "component", "usecase", "er", "chen", "c4", "azure", "mindmap"]) {
      const { text } = await use(client, "get_syntax_guide", { type });
      const code = /@start\w+\n[\s\S]*?@end\w+/.exec(text)![0];
      const { failed, text: answer } = await use(client, "check_diagram", { code });
      expect(failed, `${type}: ${answer}`).toBe(false);
    }
  });

  test("the landing page shows what the tools really answer, and draws what they really draw", async () => {
    const { client } = await connected();
    const section = /<section class="asked"[^]*?<\/section>/.exec(fromWeb("index.html"))![0];
    const requests = [...section.matchAll(/<li>([^]*?)<\/li>/g)].map(([, html]) => words(html));
    const captions = [...section.matchAll(/<figcaption>([^]*?)<\/figcaption>/g)].map(([, html]) => words(html));
    let sheet: { id: string; name: string; type: string; revision: number } | undefined;
    for (const [index, { request, calls }] of asked.entries()) {
      const said = [request];
      let view: { svg: string; changedLines: number[] } | undefined;
      for (const { tool, ...input } of calls) {
        const on = tool === "update_diagram" ? { diagram: sheet!.id, revision: sheet!.revision } : {};
        const answer = await use(client, tool, { ...on, ...input });
        if (!answer.failed) ({ data: sheet, view } = answer);
        // The link leads to the test's own diagram.
        said.push(tool, ...answer.text.split("\n").filter((line) => !line.startsWith("http")));
      }
      expect(requests[index]).toBe(said.join(" "));
      expect(captions[index]).toBe(`Drawing ${sheet!.name} Type ${sheet!.type} Revision ${sheet!.revision}`);
      // If only this fails, run "npm run samples".
      const drawn = fromWeb(`public/samples/asked-${index + 1}.svg`);
      const red = /<style>:is\(\[data-source-line.*?<\/style>/.exec(drawn)?.[0] ?? "";
      expect(drawn.replace(red, "")).toBe(view!.svg);
      const marked = [...red.matchAll(/="(\d+)"/g)].map(([, line]) => Number(line));
      expect([...new Set(marked)]).toEqual(view!.changedLines);
    }
    expect([requests.length, captions.length]).toEqual([asked.length, asked.length]);
    const { tools } = await client.listTools();
    const named = words(/<dt>Tools<\/dt>([^]*?)<\/dd>/.exec(section)![1]).split(" ");
    expect(named.toSorted()).toEqual(tools.map(({ name }) => name).toSorted());
  });

  test("says so when there is no room, and when a drawing was stopped", async () => {
    const { client } = await connected({}, { accountBytes: 1000 });
    const full = await use(client, "create_diagram", { name: "Long", code: `@startuml\n' ${"x".repeat(900)}\nA -> B\n@enduml` });
    expect(full).toMatchObject({ failed: true });
    expect(full.text).toBe("Not saved. Account full. Delete some diagrams.");
    const bomb = '!$a="xxxxxxxxxx"\n!while 1==1\n!$a=$a+$a\n!endwhile\nA -> B';
    const stopped = await use(client, "create_diagram", { name: "Bomb", code: bomb });
    expect(stopped.text).toMatch(/^Not saved, because it could not be drawn\.\nThis diagram (needs too much memory|took too long)/);
    expect((await use(client, "check_diagram", { code: "A -> B" })).text).toMatch(/Wait \d+ seconds/);
  });

  test("a diagram is made private, listed, read and changed", async () => {
    const { client, ann, world } = await connected();
    const made = await use(client, "create_diagram", { name: "Pets", code: PETS });
    const { id, url } = made.data;
    expect(made.text).toContain(url);
    expect(made.view.svg).toContain("<svg");
    expect((await fetch(`${world.root}/api/sheets/${id}`)).status).toBe(401);
    expect((await ann.call("GET", `/sheets/${id}`)).json.access).toMatchObject({ role: "owner", public: false });
    expect((await use(client, "list_diagrams", { search: "pet" })).text).toContain(url);
    expect((await use(client, "list_diagrams", { search: "car" })).text).toContain("No diagram");

    const read = await use(client, "get_diagram", { diagram: url });
    expect(read.text).toContain("Cat --> Dog : chases");
    expect(read.data.revision).toBe(1);
    const edits = [{ find: "chases", replace: "likes" }, { find: "class Dog", replace: "class Dog\nclass Bird" }];
    const changed = await use(client, "update_diagram", { diagram: id, revision: 1, edits });
    expect(changed.data.revision).toBe(2);
    expect(changed.view.changedLines).toEqual([3, 4]);
    expect((await ann.call("GET", `/sheets/${id}`)).json.sheet.source).toContain("Cat --> Dog : likes");
    const { versions } = (await ann.call("GET", `/sheets/${id}/versions`)).json;
    expect(versions).toMatchObject([{ number: 2, by: "you" }, { number: 1, by: "you" }]);
    expect(versions[0].app).toBeTruthy();
  });

  test("a change never overwrites one it has not seen", async () => {
    const { client, ann } = await connected();
    const { id } = (await use(client, "create_diagram", { name: "Pets", code: PETS })).data;
    const typed = PETS.replace("chases", "ignores");
    await ann.call("PUT", `/sheets/${id}`, { name: "Pets", source: typed, revision: 1 });
    const late = await use(client, "update_diagram", { diagram: id, revision: 1, code: PETS.replace("chases", "likes") });
    expect(late.failed).toBe(true);
    expect(late.text).toContain("revision 2");
    expect(late.text).toContain("ignores");
    expect((await ann.call("GET", `/sheets/${id}`)).json.sheet.source).toBe(typed);
  });

  test("unclear or broken changes are refused and explained", async () => {
    const { client } = await connected();
    const { id } = (await use(client, "create_diagram", { name: "Pets", code: PETS })).data;
    const change = (args: object) => use(client, "update_diagram", { diagram: id, revision: 1, ...args });
    expect((await change({ edits: [{ find: "Cat", replace: "Cow" }] })).text).toContain("appears 2 times");
    expect((await change({ edits: [{ find: "Horse", replace: "Cow" }] })).text).toContain("not in the code");
    expect((await change({ edits: [{ find: "class Dog", replace: "!!bad" }] })).text).toContain("Line 3");
    expect((await change({})).failed).toBe(true);
    expect((await change({ name: "House pets" })).data).toMatchObject({ name: "House pets", revision: 2 });
  });

  test("someone else's diagram follows the same rules as on the site", async () => {
    const { client, ann, world } = await connected();
    const bob = await world.member("bob@example.org");
    const { id } = (await bob.call("POST", "/sheets", { name: "Bob's", source: PETS })).json.sheet;
    const edit = { diagram: id, revision: 1, edits: [{ find: "chases", replace: "likes" }] };
    expect((await use(client, "get_diagram", { diagram: id })).text).toContain("cannot open it");
    expect((await use(client, "update_diagram", edit)).failed).toBe(true);
    const { editKey } = (await bob.call("POST", `/sheets/${id}/links`, { public: true, edit: true })).json.access;
    expect((await use(client, "get_diagram", { diagram: id })).text).toContain("only view");
    expect((await use(client, "update_diagram", edit)).text).toContain("not change it");
    await ann.call("POST", `/sheets/${id}/join`, { key: editKey });
    expect((await use(client, "update_diagram", edit)).failed).toBe(false);
    expect((await use(client, "get_diagram", { diagram: `https://evil.example/s/${id}` })).failed).toBe(true);
  });

  test("a change shows up in an open browser", async () => {
    const { client, ann, world } = await connected();
    const { id } = (await use(client, "create_diagram", { name: "Pets", code: PETS })).data;
    const stop = new AbortController();
    const watching = await ann.send(`${world.root}/api/sheets/${id}/events`, { signal: stop.signal });
    const reader = watching.body!.pipeThrough(new TextDecoderStream()).getReader();
    await reader.read();
    await use(client, "update_diagram", { diagram: id, revision: 1, edits: [{ find: "chases", replace: "likes" }] });
    let heard = "";
    while (!heard.includes("likes")) heard += (await reader.read()).value ?? "";
    stop.abort();
    expect(heard).toContain('"revision":2');
  });

  test("calls are limited per account", async () => {
    const { client } = await connected({ connector: 2 });
    const calls = [];
    for (let i = 0; i < 3; i++) calls.push((await use(client, "list_diagrams")).failed);
    expect(calls).toEqual([false, false, true]);
  });

  test("the drawing view arrives as one page that needs nothing else", async () => {
    const { client } = await connected();
    const { tools } = await client.listTools();
    const uri = (tools.find((tool) => tool.name === "create_diagram")!._meta as any).ui.resourceUri;
    const { contents } = await client.readResource({ uri });
    const page = contents[0] as any;
    expect(page.mimeType).toBe("text/html;profile=mcp-app");
    expect(page.text.match(/<\/script>/g)).toHaveLength(1);
    expect(page._meta.ui.csp).toEqual({ connectDomains: [], resourceDomains: [] });
  });
});
