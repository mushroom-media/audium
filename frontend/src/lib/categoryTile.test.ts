// The labels of the tiles on Entdecken (genres, countries, decades) are white on a picture the
// server or a flag brings: the dark layer must make them readable on any picture, even a white
// one with text of its own (a genre's cover carries its name).
import { describe, expect, it } from "vitest";
import tile from "./components/CategoryTile.svelte?raw";

const luminance = (v: number) => {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const contrast = (fg: number, bg: number) => {
  const [a, b] = [luminance(fg), luminance(bg)].sort((x, y) => y - x);
  return (a + 0.05) / (b + 0.05);
};
const rule = (selector: string) => tile.match(new RegExp(`\n  ${selector.replace(/[.:]/g, "\\$&")} \\{([^}]*)\\}`))![1];

describe("category tile", () => {
  const scrim = rule(".tile::after");
  const alphas = [...scrim.matchAll(/rgb\(0 0 0 \/ ([\d.]+)\)/g)].map((m) => Number(m[1]));
  // Worst case: a white picture under the lightest part of the layer.
  const background = 255 * (1 - Math.min(...alphas));

  it("darkens every part of the tile", () => {
    expect(scrim).toMatch(/background: linear-gradient\(/);
    expect(alphas.length).toBeGreaterThanOrEqual(2);
  });

  it("keeps the name and the count at 4.5:1 or more on a white picture", () => {
    expect(contrast(255, background)).toBeGreaterThanOrEqual(4.5);
    const opacity = Number(rule(".count").match(/opacity: ([\d.]+)/)![1]);
    expect(contrast(255 * opacity + background * (1 - opacity), background)).toBeGreaterThanOrEqual(4.5);
  });

  it("blurs the picture, so its own text does not show under the label", () => {
    expect(rule(".bg")).toMatch(/filter: blur\(\d+px\)/);
  });
});
