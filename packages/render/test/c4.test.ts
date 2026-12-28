import { afterAll, expect, test } from "vitest";
import { findProblem } from "../../puml/src/index.ts";
import { ServerRenderer } from "../src/server.ts";
import { draw, uml } from "./shapes.ts";

const renderer = new ServerRenderer();
afterAll(() => renderer.close());
const include = "!include <C4/C4_Container>\n";
/** Which line each shape and arrow says it comes from. */
async function lines(source: string) {
  const { svg } = await draw(renderer, source);
  const found: Record<string, number | null> = {};
  for (const [tag] of svg.matchAll(/<g\s[^>]*(?:data-qualified-name|data-entity-1)="[^>]*>/g)) {
    const line = /data-source-line="(\d+)"/.exec(tag)?.[1];
    found[(/data-qualified-name="([^"]*)"/.exec(tag) ?? /\sid="([^"]*)"/.exec(tag))![1]!] = line ? Number(line) : null;
  }
  return found;
}

test("shapes and arrows point to the sheet's own lines", async () => {
  const source = uml(`${include}' Rel(a, b, "not this")
Person(a, "A")
System_Boundary(s, "S") {
  Container(b, "B", "x")
}
Lay_R(a, b)
Rel(a, b, "one")
Rel_Back(a, b, "two")
a --> b : plain
note right of a : hi`);
  const found = await lines(source);
  expect(found).toMatchObject({ a: 3, s: 4, "s.b": 5 });
  const arrows = Object.entries(found).filter(([id]) => id.startsWith("lnk")).map(([, line]) => line);
  expect(arrows).toEqual([7, 8, 9, 10]);
  expect(Object.entries(found).find(([id]) => id.includes("GMN"))![1]).toBe(11);
});

test("what a loop, a condition or a procedure makes never points to the wrong line", async () => {
  const looped = await lines(uml(`${include}Person(a, "A")\nSystem(b, "B")\n!$i = 0\n!while $i < 2\nRel(a, b, "x")\n!$i = $i + 1\n!endwhile`));
  expect([looped.lnk3, looped.lnk4]).toEqual([6, 6]);
  const skipped = await lines(uml(`${include}Person(a, "A")\nSystem(b, "B")\n!if (1==2)\nRel(a, b, "x")\n!endif\nRel(a, b, "y")`));
  expect(skipped.lnk3).toBeNull();
  const made = await lines(uml(`${include}!procedure Pair($n)\nPerson($n, "x")\n!endprocedure\nPair("zed")`));
  expect(made.zed).toBeNull();
});

test("deployment, dynamic and sequence sheets are linked too", async () => {
  expect(await lines(uml('!include <C4/C4_Deployment>\nDeployment_Node(n, "N", "x") {\nContainer(c, "C", "x")\n}'))).toMatchObject({ n: 2, "n.c": 3 });
  const steps = 'Person(a, "A")\nContainer(b, "B", "x")\nRel(a, b, "asks")\nRel(b, a, "answers")';
  expect(await lines(uml(`!include <C4/C4_Dynamic>\n${steps}`))).toMatchObject({ a: 2, b: 3, lnk3: 4, lnk4: 5 });
  expect(await lines(uml(`!include <C4/C4_Sequence>\n${steps}`))).toMatchObject({ a: 2, b: 3, msg1: 4, msg2: 5 });
});

test("the library's web address works without the web, and icons are real pictures", async () => {
  const { svg } = await draw(renderer, uml('!include https://raw.githubusercontent.com/plantuml-stdlib/C4-PlantUML/master/C4_Context.puml\nPerson(a, "A")'));
  const icon = Buffer.from(/href="data:image\/png;base64,([^"]+)"/.exec(svg)![1]!, "base64");
  expect(icon.subarray(1, 4).toString()).toBe("PNG");
  expect(icon.length).toBeLessThan(3000);
  expect(svg).toMatch(/^[^>]*<svg[^>]*xmlns:xlink=/);
});

test("mistakes name the line on the sheet", async () => {
  const wrong = async (code: string) => findProblem(await renderer.render(uml(include + code)));
  expect(await wrong('Person(a, "A")\nPersn(b, "B")')).toEqual({ line: 4, message: "not valid PlantUML" });
  const short = await wrong("Person(a)");
  expect(short!.line).toBe(3);
  expect(short!.message.length, short!.message).toBeLessThan(120);
});

test("other libraries and addresses stay out", async () => {
  for (const other of ["<awslib/AWSCommon>", "https://example.com/x.puml", "/etc/passwd"]) {
    const problem = findProblem(await renderer.render(uml(`!include ${other}\nclass A`)));
    expect(problem?.line, other).toBe(2);
  }
});
