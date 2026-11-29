// Logs in the user of the synthetic library once; the tests reuse the session cookie.
import { mkdirSync } from "node:fs";
import { request, type FullConfig } from "@playwright/test";

export const PERF_USER = "perf";
export const PERF_PASSWORD = "perf-password-123"; // synthetic library only (backend/audium/devtools/gen_testlib.py)

export default async function login(config: FullConfig) {
  const baseURL = config.projects[0].use.baseURL!;
  const ctx = await request.newContext({ baseURL, extraHTTPHeaders: { "X-Requested-With": "audium" } });
  for (let i = 0; i < 60; i++) {
    const health = await ctx.get("/api/health").catch(() => null);
    if (health?.ok()) break;
    await new Promise((r) => setTimeout(r, 1000));
  }
  const res = await ctx.post("/api/v1/auth/login", { data: { username: PERF_USER, password: PERF_PASSWORD } });
  if (!res.ok()) throw new Error(`login as ${PERF_USER} failed (${res.status()}): is the synthetic library loaded?`);
  mkdirSync("e2e/.results", { recursive: true });
  await ctx.storageState({ path: "e2e/.results/state.json" });
  await ctx.dispose();
}
