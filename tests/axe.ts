import axe from "axe-core";
import { expect, type Frame, type Page } from "@playwright/test";

/** Checks what is on screen now against the WCAG rules, in light and in dark. */
export async function check(page: Page, state: string, frame: Page | Frame = page) {
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    if (!(await frame.evaluate(() => "axe" in window))) await frame.evaluate(axe.source);
    // Advice about whole pages does not suit a drawing inside someone else's page.
    const rules = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", ...(frame === page ? ["best-practice"] : [])];
    const found = await frame.evaluate(async (runOnly) => {
      const { violations } = await (window as unknown as { axe: typeof axe }).axe.run(document, { runOnly });
      return violations.flatMap(({ id, nodes }) =>
        // An open menu covers what is behind it. That goes away with the menu.
        nodes.filter((node) => id !== "target-size" || !node.failureSummary?.includes("obscured")).map((node) => `${id}: ${node.target.join(" ")} | ${node.failureSummary?.split("\n").slice(1).join(" ").trim().slice(0, 220)}`),
      );
    }, rules);
    expect.soft(found, `${state}, ${colorScheme}`).toEqual([]);
  }
}
