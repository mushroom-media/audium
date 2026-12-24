import { describe, expect, it, vi } from "vitest";
import type { Album } from "../api";
import { render } from "svelte/server";

vi.mock("../player.svelte", () => ({ player: { position: 150, duration: 600, seek: vi.fn(), current: { id: 1 }, audiobook: true } }));
vi.mock("../api", async (orig) => ({ ...(await orig<typeof import("../api")>()), get: vi.fn(), put: vi.fn() }));

import { book } from "../book.svelte";
import { session } from "../session.svelte";
import BookTools from "./BookTools.svelte";
import ChapterMarks from "./ChapterMarks.svelte";
import ContinueCard from "./ContinueCard.svelte";
import KindChips from "./KindChips.svelte";
import SkipButton from "./SkipButton.svelte";

const chapters = [
  { position: 0, title: "Der Anfang", start_ms: 0, end_ms: 100_000 },
  { position: 1, title: "Die Mitte", start_ms: 100_000, end_ms: 300_000 },
  { position: 2, title: "Das Ende", start_ms: 300_000, end_ms: 600_000 },
];

describe("SkipButton", () => {
  it("is a labelled button for 30 seconds back and forward", () => {
    const back = render(SkipButton, { props: { back: true } }).body;
    const forward = render(SkipButton, { props: {} }).body;
    expect(back).toContain("<button");
    expect(back).toContain("30 Sekunden zurück");
    expect(back).toContain("−30");
    expect(forward).toContain("30 Sekunden vor");
    expect(forward).toContain("+30");
  });
});

describe("KindChips", () => {
  it("shows the three choices and marks the chosen one", () => {
    session.settings.home_kind = "audiobook";
    const body = render(KindChips, { props: {} }).body;
    for (const label of ["Alles", "Musik", "Hörbücher"]) expect(body).toContain(label);
    expect(body.match(/aria-pressed="true"/g)).toHaveLength(1);
    expect(body).toMatch(/class="[^"]*on[^"]*"[^>]*aria-pressed="true"[^>]*>\s*Hörbücher/);
  });
});

describe("ContinueCard", () => {
  const item = {
    album: { id: 9, title: "Das Buch", artist: "Die Autorin", cover: null, track_count: 1, duration_ms: 1_000_000 } as Album,
    track_id: 2,
    position_ms: 250_000,
    updated_at: 1,
  };

  it("continues from the place and links to the book", () => {
    const body = render(ContinueCard, { props: { item } }).body;
    expect(body).toContain("Das Buch weiterhören ab 4:10");
    expect(body).toContain("Hörbuch · Die Autorin");
    expect(body).toContain("albums/9");
    expect(body).toContain("width: 25%"); // the bar of a one-track book
  });

  it("shows no bar for a book of several tracks", () => {
    const body = render(ContinueCard, { props: { item: { ...item, album: { ...item.album, track_count: 12 } as Album } } }).body;
    expect(body).not.toContain("width: ");
  });
});

describe("BookTools", () => {
  it("lists the chapters with the current one marked and offers the sleep timer", () => {
    book.chapters = chapters;
    book.sleep = "off";
    const body = render(BookTools, { props: {} }).body;
    expect(body).toContain("Schlaf-Timer");
    expect(body).toContain("Bis zum Kapitelende");
    expect(body).toContain("15 Minuten");
    for (const c of chapters) expect(body).toContain(c.title);
    expect(body.match(/aria-current="true"/g)).toHaveLength(1);
    expect(body).toMatch(/aria-current="true"[^>]*>\s*<span class="no[^"]*">2<\/span><span class="name[^"]*">Die Mitte/); // 150 s: the second
    expect(body).not.toContain("Ausschalten");
  });

  it("says how long the timer runs and can turn it off", () => {
    book.chapters = [];
    book.sleep = "15";
    book.left = 14 * 60_000 + 20_000;
    const body = render(BookTools, { props: {} }).body;
    expect(body).toContain("noch 15 Min.");
    expect(body).toContain("Ausschalten");
    expect(body).not.toContain("Kapitel</h3>");
  });
});

describe("ChapterMarks", () => {
  it("puts a tick where each later chapter begins", () => {
    book.chapters = chapters;
    const body = render(ChapterMarks, { props: {} }).body;
    expect(body.match(/<i /g)).toHaveLength(2);
    expect(body).toContain("left: 50%");
  });

  it("draws nothing without chapters", () => {
    book.chapters = [];
    expect(render(ChapterMarks, { props: {} }).body).not.toContain("<i ");
  });
});
