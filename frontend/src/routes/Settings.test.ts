// Settings: one h1 per page. On wide screens that is the section's heading and the index is an
// h2; on a phone without a section the index is the page.
import { describe, expect, it, vi } from "vitest";
import { render } from "svelte/server";

const phone = vi.hoisted(() => ({ value: false }));
vi.mock("../lib/player.svelte", async (orig) => {
  const mod = await orig<typeof import("../lib/player.svelte")>();
  return { ...mod, player: new Proxy(mod.player, { get: (target, key) => (key === "phone" ? phone.value : Reflect.get(target, key)) }) };
});

const Settings = (await import("./Settings.svelte")).default;
const h1s = (body: string) => body.match(/<h1\b/g)?.length ?? 0;

describe("Settings headings", () => {
  it("wide: the section is the only h1, the index an h2", () => {
    phone.value = false;
    const body = render(Settings, { props: { section: "playback" } }).body;
    expect(h1s(body)).toBe(1);
    expect(body).toMatch(/<h2[^>]*>Einstellungen/);
  });

  it("phone without a section: the index is the only h1", () => {
    phone.value = true;
    const body = render(Settings, { props: {} }).body;
    expect(h1s(body)).toBe(1);
    expect(body).toMatch(/<h1[^>]*>Einstellungen/);
  });

  it("phone with a section: the section is the only h1", () => {
    phone.value = true;
    const body = render(Settings, { props: { section: "playback" } }).body;
    expect(h1s(body)).toBe(1);
    expect(body).toMatch(/<h2[^>]*>Einstellungen/);
  });
});
