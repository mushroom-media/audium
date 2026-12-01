// Measuring inside the browser tests. Each check writes one JSON file to e2e/.results/metrics/;
// e2e/gate.mjs compares them with e2e/baseline.json afterwards.
import { mkdirSync, writeFileSync } from "node:fs";
import type { Page, Request } from "@playwright/test";

const DIR = "e2e/.results/metrics";

export interface PerfMetric {
  kind: "perf";
  /** Time from the start of the step until the content is on screen (median of the runs). */
  ms: number;
  /** What the gate allows at most, whatever the baseline says. */
  budget_ms: number;
  /** API requests the step made. */
  requests: number;
  /** Cover images it loaded. */
  covers: number;
  /** Elements in the page afterwards (long lists must stay virtual). */
  dom_nodes: number;
}

export interface A11yMetric {
  kind: "a11y";
  /** axe rule id -> number of elements that break it. */
  violations: Record<string, number>;
  /** rule id -> impact, for the report. */
  impact: Record<string, string>;
}

export function save(name: string, metric: PerfMetric | A11yMetric) {
  mkdirSync(DIR, { recursive: true });
  writeFileSync(`${DIR}/${name.replace(/[^a-z0-9-]+/gi, "_")}.json`, JSON.stringify({ name, ...metric }, null, 1));
}

/** Counts the API requests of a page and the bytes of their answers while `step` runs. */
export async function watchApi<T>(page: Page, step: () => Promise<T>): Promise<{ value: T; requests: number; covers: number; bytes: number }> {
  const seen: Request[] = [];
  const pending = new Set<Request>();
  const api = (r: Request) => {
    const path = new URL(r.url()).pathname;
    // The event stream stays open for good: not a request a page waits for. Once it is open, the
    // player signs in as a device (GET /devices, PUT /devices/…/state), half a second after
    // the page loaded or later on a slow machine; that falls into a step or not by timing, and
    // no page waits for it either.
    return path.includes("/api/v1/") && !path.endsWith("/events") && !path.includes("/api/v1/devices");
  };
  const onRequest = (r: Request) => {
    if (!api(r)) return;
    seen.push(r);
    pending.add(r);
  };
  const onDone = (r: Request) => pending.delete(r);
  page.on("request", onRequest);
  page.on("requestfinished", onDone);
  page.on("requestfailed", onDone);
  try {
    const value = await step();
    // what the page still loads right after the content showed up counts too
    for (let quiet = 0, waited = 0; quiet < 3 && waited < 100; waited++) {
      await page.waitForTimeout(100);
      quiet = pending.size ? 0 : quiet + 1;
    }
    let bytes = 0;
    for (const r of seen) {
      const sizes = pending.has(r) ? null : await r.sizes().catch(() => null);
      bytes += Math.max(0, sizes?.responseBodySize ?? 0);
    }
    const covers = seen.filter((r) => new URL(r.url()).pathname.includes("/covers/")).length;
    return { value, requests: seen.length - covers, covers, bytes };
  } finally {
    page.off("request", onRequest);
    page.off("requestfinished", onDone);
    page.off("requestfailed", onDone);
  }
}

/** Elements of the page's content. Not <head>: the <link>s Vite adds there when a page loads
 * lazily (and when the others preload a few seconds after the start) are loading, not page size,
 * and how many are there depends on timing. */
export function domNodes(page: Pick<Page, "evaluate">): Promise<number> {
  return page.evaluate(() => document.body.getElementsByTagName("*").length);
}

export function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}
