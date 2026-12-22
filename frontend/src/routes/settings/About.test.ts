// Settings > About in the app: the button that opens the welcome assistant again.
import { describe, expect, it, vi } from "vitest";
import { render } from "svelte/server";

vi.hoisted(() => vi.stubEnv("VITE_AUDIUM_APP", "1"));
vi.mock("../../lib/session.svelte", () => ({ login: async () => {} }));
vi.mock("../../lib/deviceStart", () => ({ startDevice: async () => ({ started: true }) }));
vi.mock("../../lib/router.svelte", () => ({ navigate: () => {} }));
vi.mock("../../lib/sourceSwitch.svelte", () => ({ switchTo: () => {} }));
vi.mock("../../lib/localSource", () => ({ usesDevice: () => false }));

const About = (await import("./About.svelte")).default;

describe("Settings > About in the app", () => {
  it("offers the welcome assistant again", () => {
    const body = render(About).body;
    expect(body).toContain("Willkommens-Assistent");
    expect(body).toContain("Assistent öffnen");
  });
});
