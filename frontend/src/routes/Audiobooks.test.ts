import { describe, expect, it, vi } from "vitest";
import { render } from "svelte/server";

vi.mock("../lib/api", async (orig) => ({ ...(await orig<typeof import("../lib/api")>()), get: vi.fn(async () => ({ items: [], total: 0 })) }));

import Audiobooks from "./Audiobooks.svelte";

describe("Audiobooks page", () => {
  it("has its heading, before anything has loaded", () => {
    const body = render(Audiobooks, { props: {} }).body;
    expect(body).toContain("<h1>Hörbücher</h1>");
    expect(body).not.toContain("Weiterhören");
  });
});
