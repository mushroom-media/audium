// The axe scan and page loading shared by the accessibility checks (a11y.e2e.ts, contextmenu.e2e.ts,
// ui.e2e.ts).
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";
import { save } from "./metrics";

const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];

/** What axe finds on the page (or only in `include`), as one line per rule for a test's output. */
export async function axeFindings(page: Page, include?: string): Promise<string[]> {
  const builder = new AxeBuilder({ page }).withTags(TAGS);
  if (include) builder.include(include);
  const result = await builder.analyze();
  return result.violations.map(
    (v) =>
      `${v.impact} ${v.id} (${v.nodes.length}): ${v.nodes
        .map((n) => n.target.join(" "))
        .slice(0, 3)
        .join(", ")}`,
  );
}

/** `include`: only this part of the page, e.g. "main" for a state of the page's own controls. */
export async function scan(page: Page, name: string, include?: string) {
  // animations end before the scan, so colour contrast is measured on the final colours
  await page.waitForTimeout(400);
  const builder = new AxeBuilder({ page }).withTags(TAGS);
  if (include) builder.include(include);
  const result = await builder.analyze();
  const violations: Record<string, number> = {};
  const impact: Record<string, string> = {};
  for (const v of result.violations) {
    violations[v.id] = v.nodes.length;
    impact[v.id] = v.impact ?? "minor";
  }
  save(`a11y-${name}`, { kind: "a11y", violations, impact });
  const list = result.violations.map((v) => {
    const first = v.nodes[0];
    const why = (first?.failureSummary ?? "").split("\n").slice(1, 2).join("").trim();
    return `  ${v.impact} ${v.id} (${v.nodes.length}): ${first?.target.join(" ")}\n      ${first?.html.slice(0, 160)}\n      ${why}`;
  });
  console.log(`${name}: ${result.violations.length ? "\n" + list.join("\n") : "no violations"}`);
}

export async function ready(page: Page, path: string, locator: string) {
  await page.goto(path);
  await expect(page.locator(locator).first()).toBeVisible({ timeout: 30_000 });
}
