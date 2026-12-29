import { afterEach, expect, test } from "vitest";
import { startWorld, type Person } from "../../server/test/people.ts";
import { SharedSheet, type LinkStatus, type SheetState } from "../src/shared-sheet.ts";
import type { SavedSheet } from "../src/storage.ts";
import type { Clash } from "@diagramdesk/puml";

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const undo of cleanup.splice(0).reverse()) await undo();
});

async function serve(port = 0, database = ":memory:", accountBytes?: number) {
  const world = await startWorld({ database, port, accountBytes });
  const { server } = world;
  cleanup.push(() => server.close().catch(() => {}));
  const api = `${world.root}/api/`;
  // Everyone here shares one account, so access is not what these tests are about.
  const owner = port ? world.person() : await world.member("ann@example.org");
  const create = async (source: string) =>
    (await owner.call("POST", "/sheets", { name: "Sheet", source })).json.sheet as SheetState;
  const current = async (id: string) => (await owner.call("GET", `/sheets/${id}`)).json.sheet as SheetState;
  return { server, api, create, current, owner, world };
}

function open(api: string, sheet: SheetState, who: Person, canEdit = true) {
  const person = {
    text: { name: sheet.name, source: sheet.source } as SavedSheet,
    status: { kind: "offline" } as LinkStatus,
    clashes: null as Clash[] | null,
    people: 0,
    type(change: (source: string) => string) {
      person.text = { ...person.text, source: change(person.text.source) };
      link.changed();
    },
    link: null as unknown as SharedSheet,
  };
  const link = new SharedSheet({
    api, canEdit, sheet,
    fetch: (input, init) => who.send(String(input), { ...init, redirect: "follow" }),
    read: () => person.text,
    write: (next) => {
      person.text = next;
    },
    onStatus: (status) => (person.status = status),
    onClash: (clashes) => (person.clashes = clashes),
    onPeople: (count) => (person.people = count),
  });
  person.link = link;
  cleanup.push(() => link.close());
  return person;
}
const lines = (...all: string[]) => all.join("\n");
const eventually = <T>(read: () => T) => expect.poll(read, { timeout: 10_000, interval: 20 });

test("two people edit different lines at once and both see everything", async () => {
  const { api, create, current, owner } = await serve();
  const sheet = await create(lines("a", "b", "c"));
  const [ann, bob, viewer] = [open(api, sheet, owner), open(api, sheet, owner), open(api, sheet, owner, false)];
  await eventually(() => viewer.people).toBe(3);
  ann.type((text) => text.replace("a", "ann"));
  bob.type((text) => text.replace("c", "bob"));
  for (const person of [ann, bob, viewer]) await eventually(() => person.text.source).toBe(lines("ann", "b", "bob"));
  await eventually(() => [ann.status.kind, bob.status.kind]).toEqual(["saved", "saved"]);
  expect((await current(sheet.id)).source).toBe(lines("ann", "b", "bob"));
});

test("edits to the same line ask, and the choice reaches everyone", async () => {
  const { api, create, owner } = await serve();
  const sheet = await create(lines("a", "b", "c"));
  const [ann, bob] = [open(api, sheet, owner), open(api, sheet, owner)];
  await eventually(() => ann.people).toBe(2);
  ann.type((text) => text.replace("b", "from ann"));
  bob.type((text) => text.replace("b", "from bob"));
  await eventually(() => Boolean(ann.clashes || bob.clashes)).toBe(true);
  const [asked, other] = ann.clashes ? [ann, bob] : [bob, ann];
  expect(asked.status.kind).toBe("clash");
  const mine = asked === ann ? "from ann" : "from bob";
  expect(asked.clashes![0]!.mine).toEqual([mine]);
  expect(asked.text.source).toContain(mine);
  other.type((text) => text.replace("a\n", "A\n"));
  asked.link.settle(["mine"]);
  for (const person of [ann, bob]) await eventually(() => person.text.source).toBe(lines("A", mine, "c"));
});

test("changes wait while someone is in the middle of a drag", async () => {
  const { api, create, owner } = await serve();
  const sheet = await create(lines("a", "b"));
  const [ann, bob] = [open(api, sheet, owner), open(api, sheet, owner)];
  await eventually(() => ann.people).toBe(2);
  ann.link.hold(true);
  bob.type((text) => `${text}\nnew`);
  await eventually(() => bob.status.kind).toBe("saved");
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(ann.text.source).toBe(lines("a", "b"));
  ann.type((text) => text.replace("a", "A"));
  ann.link.hold(false);
  for (const person of [ann, bob]) await eventually(() => person.text.source).toBe(lines("A", "b", "new"));
});

test("work done while the server is away is saved when it returns", async () => {
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const folder = mkdtempSync(join(tmpdir(), "diagramdesk-"));
  cleanup.push(() => rmSync(folder, { recursive: true, force: true }));
  const database = join(folder, "sheets.db");
  const first = await serve(0, database);
  const sheet = await first.create("a");
  const ann = open(first.api, sheet, first.owner);
  await eventually(() => ann.status.kind).toBe("saved");
  await first.server.close();
  ann.type(() => "written offline");
  await eventually(() => ann.status.kind).toBe("offline");
  await serve(first.server.port, database);
  await eventually(() => ann.status.kind).toBe("saved");
  expect((await first.owner.call("GET", `/sheets/${sheet.id}`)).json.sheet.source).toBe("written offline");
});

test("losing access keeps the text on screen", async () => {
  const { api, create, owner, world } = await serve();
  const sheet = await create("a");
  const bob = await world.member("bob@example.org");
  const { editKey } = (await owner.call("POST", `/sheets/${sheet.id}/links`, { edit: true })).json.access;
  await bob.call("POST", `/sheets/${sheet.id}/join`, { key: editKey });
  const [guest, mine] = [open(api, sheet, bob), open(api, sheet, owner)];
  await eventually(() => mine.people).toBe(2);
  guest.type(() => "not saved yet");
  await owner.call("POST", `/sheets/${sheet.id}/links`, { edit: false });
  await eventually(() => guest.status.kind).toBe("ended");
  expect(guest.text.source).toBe("not saved yet");
  await owner.call("DELETE", `/sheets/${sheet.id}`);
  await eventually(() => mine.status).toEqual({ kind: "ended", message: "This sheet was deleted." });
  expect(mine.text.source).toBe("a");
});

test("signing out elsewhere holds the text until you sign in again", async () => {
  const { api, create, current, owner, world } = await serve();
  const sheet = await create("a");
  const tab = world.person();
  const signIn = () => tab.call("POST", "/auth/sign-in/email", { email: "ann@example.org", password: world.PASSWORD });
  await signIn();
  const ann = open(api, sheet, tab);
  await eventually(() => ann.status.kind).toBe("saved");
  await tab.call("POST", "/auth/sign-out", {});
  ann.type(() => "typed while signed out");
  await eventually(() => ann.status.kind).toBe("refused");
  expect((await current(sheet.id)).source).toBe("a");
  await signIn();
  await eventually(() => ann.status.kind).toBe("saved");
  expect((await owner.call("GET", `/sheets/${sheet.id}`)).json.sheet.source).toBe("typed while signed out");
});

test("code over the limit is refused here, and saves again once shorter", async () => {
  const { api, create, current, owner } = await serve();
  const sheet = await create("a");
  const ann = open(api, sheet, owner);
  ann.type(() => "é".repeat(60_000));
  await eventually(() => ann.status.kind).toBe("refused");
  ann.type(() => "short");
  await eventually(() => ann.status.kind).toBe("saved");
  expect((await current(sheet.id)).source).toBe("short");
});

test("in a full account the text stays here, and saves once it fits", async () => {
  const { api, create, current, owner } = await serve(0, ":memory:", 2000);
  const sheet = await create("a");
  const ann = open(api, sheet, owner);
  await eventually(() => ann.people).toBe(1);
  ann.type(() => "x".repeat(1500));
  await eventually(() => ann.status).toEqual({ kind: "refused", message: "Account full. Delete some diagrams" });
  expect(ann.text.source).toHaveLength(1500);
  expect((await current(sheet.id)).source).toBe("a");
  ann.type(() => "b");
  await eventually(() => ann.status.kind).toBe("saved");
  expect((await current(sheet.id)).source).toBe("b");
});

test("four people typing at random end up with the same sheet and lose no line", async () => {
  const { api, create, current, owner } = await serve();
  const sheet = await create(lines("start", "middle", "end"));
  const people = Array.from({ length: 4 }, () => open(api, sheet, owner));
  await eventually(() => people[0]!.people).toBe(4);
  const written: string[] = [];
  for (let round = 0; round < 40; round++) {
    for (const [who, person] of people.entries()) {
      if (Math.random() < 0.4) continue;
      const line = `p${who}-${round}`;
      written.push(line);
      person.type((text) => {
        const all = text.split("\n");
        all.splice(Math.floor(Math.random() * (all.length + 1)), 0, line);
        return all.join("\n");
      });
    }
    await new Promise((resolve) => setTimeout(resolve, 60));
  }
  await eventually(() => people.every((p) => p.status.kind === "saved" && p.text.source === people[0]!.text.source)).toBe(true);
  const final = (await current(sheet.id)).source;
  expect(people[0]!.text.source).toBe(final);
  expect(final.split("\n").sort()).toEqual([...written, "start", "middle", "end"].sort());
});
