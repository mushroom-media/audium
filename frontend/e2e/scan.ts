// The library scan as the Settings > Library folders page shows it. Whether a scan is running (the
// server starts one when it starts) changes the page: a progress bar and a cancel button come and go.
// Checks that measure or scan that page therefore pin the state with a fixed answer of the jobs
// list instead of taking whatever the server happens to be doing.
import type { Page } from "@playwright/test";

export type ScanState = "idle" | "queued" | "running" | "running-unknown-total";

const FIXED_TIME = Date.UTC(2026, 0, 15, 12, 0);

function job(state: ScanState) {
  const base = {
    id: 1,
    queue: "scan",
    type: "scan",
    message: null,
    error: null,
    attempts: 1,
    cancel_requested: false,
    created_at: FIXED_TIME,
  };
  switch (state) {
    case "idle":
      return {
        ...base,
        status: "done",
        progress: 120,
        total: 120,
        result: { added: 0, updated: 0, missing: 0, errors: 0 },
        started_at: FIXED_TIME,
        finished_at: FIXED_TIME + 1000,
      };
    case "queued":
      return { ...base, status: "queued", progress: 0, total: 0, result: null, started_at: null, finished_at: null };
    case "running":
      return { ...base, status: "running", progress: 40, total: 120, message: "/music/main/Album", result: null, started_at: FIXED_TIME, finished_at: null };
    case "running-unknown-total":
      return { ...base, status: "running", progress: 40, total: 0, result: null, started_at: FIXED_TIME, finished_at: null };
  }
}

/** Fixes what the scan job list answers on this page, before the page is opened. */
export function scanState(page: Page, state: ScanState) {
  return page.route(
    (url) => url.pathname.endsWith("/api/v1/admin/jobs") && url.searchParams.get("queue") === "scan",
    (route) => route.fulfill({ json: { items: [job(state)], next_cursor: null, total: 1 } }),
  );
}
