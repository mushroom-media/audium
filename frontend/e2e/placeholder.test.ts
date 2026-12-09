// The placeholders of the input fields ("z. B. 192.168.1.5:8091" on the login page) are text the
// user has to read: 4.5:1 or more against the field in the dark and the light theme (WCAG 1.4.3).
// axe does not check placeholders, so this reads the colors from the design tokens in app.css.
// (Read from disk: Vitest hands `app.css?raw` over empty.)
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(join(import.meta.dirname, "..", "src", "app.css"), "utf8");

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (fg: string, bg: string) => {
  const [a, b] = [luminance(fg), luminance(bg)].sort((x, y) => y - x);
  return (a + 0.05) / (b + 0.05);
};
const block = (selector: string) => {
  const start = css.indexOf(`${selector} {`);
  expect(start, selector).toBeGreaterThanOrEqual(0);
  return css.slice(start, css.indexOf("}", start));
};
const tokens = (body: string) => Object.fromEntries([...body.matchAll(/(--[\w-]+): (#[0-9a-f]{6})/g)].map((m) => [m[1], m[2]]));

const dark = tokens(block(":root"));
const themes = {
  dark,
  "light (system setting)": { ...dark, ...tokens(block(':root:not([data-theme="dark"])')) },
  "light (chosen)": { ...dark, ...tokens(block(':root[data-theme="light"]')) },
};

describe("placeholder", () => {
  const rule = block("\n::placeholder");
  const color = rule.match(/color: var\((--[\w-]+)\)/)![1];

  it("is not faded by the browser", () => {
    expect(rule).toMatch(/opacity: 1;/);
  });

  // Text fields lie on --surface-0, the filter fields (FilterField.svelte) on --surface-1.
  for (const [name, theme] of Object.entries(themes)) {
    it(`reaches 4.5:1 on the fields, ${name}`, () => {
      for (const field of ["--surface-0", "--surface-1"]) {
        expect(contrast(theme[color], theme[field]), `${color} on ${field}`).toBeGreaterThanOrEqual(4.5);
      }
    });
  }
});
