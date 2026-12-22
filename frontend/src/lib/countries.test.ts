// The list of countries an admin can pick from: named in the user's language, sorted by name.
import { describe, expect, it } from "vitest";
import { COUNTRY_CODES, countryOptions } from "./countries";

describe("countryOptions", () => {
  it("has every code once, as two capital letters", () => {
    expect(new Set(COUNTRY_CODES).size).toBe(COUNTRY_CODES.length);
    expect(COUNTRY_CODES.every((c) => /^[A-Z]{2}$/.test(c))).toBe(true);
    expect(COUNTRY_CODES).toEqual(expect.arrayContaining(["DE", "GB", "US", "SE", "XK"]));
  });

  it("names them in the language and sorts by that name", () => {
    const de = countryOptions("de-DE");
    expect(de.find((o) => o.code === "DE")?.name).toBe("Deutschland");
    expect(de.find((o) => o.code === "SE")?.name).toBe("Schweden");
    expect(de.map((o) => o.name)).toEqual([...de.map((o) => o.name)].sort((a, b) => a.localeCompare(b, "de-DE")));
    const en = countryOptions("en-US");
    expect(en.find((o) => o.code === "DE")?.name).toBe("Germany");
    expect(en[0].name.localeCompare(en[1].name, "en-US")).toBeLessThan(0);
  });
});
