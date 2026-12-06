import { describe, expect, it } from "vitest";
import type { AutoPlaylist } from "./api";
import { ORIGINS, originNote } from "./origin";

const auto = (detected: number | null) => ({ origin: "tags", detected_tracks: detected }) as unknown as AutoPlaylist;

describe("origin", () => {
  it("adds only what the label does not say", () => {
    expect(originNote(auto(null))).toBe("");
    expect(originNote(auto(0))).toBe("");
    expect(originNote(auto(1))).toBe("1 Titel per Klangerkennung zugeordnet");
    expect(originNote(auto(12))).toBe("12 Titel per Klangerkennung zugeordnet");
  });

  it("has a short label per origin and no long sentence", () => {
    for (const o of Object.values(ORIGINS)) expect(Object.keys(o).sort()).toEqual(["icon", "label"]);
  });
});
