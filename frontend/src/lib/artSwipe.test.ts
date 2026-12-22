// The cover swipe of Now playing: when letting go skips, and what the cover does then.
import { describe, expect, it, vi } from "vitest";

import { coverReady, releaseArt, skips, velocity, type ArtActions, type Drag } from "./artSwipe";

vi.stubGlobal("window", { innerWidth: 400 });

const drag = (dx: number, samples: [number, number][] = []): Drag => ({ dx, samples: samples.map(([x, t]) => ({ x, t })) });

describe("velocity", () => {
  it("is the distance over the time of the samples", () => {
    expect(
      velocity(
        drag(-100, [
          [0, 0],
          [-100, 100],
        ]),
      ),
    ).toBe(-1);
  });
  it("is zero without a usable sample", () => {
    expect(velocity(drag(0))).toBe(0);
    expect(
      velocity(
        drag(5, [
          [5, 10],
          [9, 10],
        ]),
      ),
    ).toBe(0);
  });
});

describe("skips", () => {
  it("skips past a third of the width", () => {
    expect(skips(drag(-150), 400, true, false)).toBe(true);
    expect(skips(drag(-100), 400, true, false)).toBe(false);
  });
  it("skips on a flick in the direction of the drag", () => {
    expect(
      skips(
        drag(-40, [
          [0, 0],
          [-40, 50],
        ]),
        400,
        true,
        false,
      ),
    ).toBe(true);
    expect(
      skips(
        drag(40, [
          [0, 0],
          [-40, 50],
        ]),
        400,
        true,
        false,
      ),
    ).toBe(false); // flicked back
    expect(
      skips(
        drag(-10, [
          [0, 0],
          [-10, 5],
        ]),
        400,
        true,
        false,
      ),
    ).toBe(false); // too short
  });
  it("does not skip without a track there, when cancelled or not dragged", () => {
    expect(skips(drag(-300), 400, false, false)).toBe(false);
    expect(skips(drag(-300), 400, true, true)).toBe(false);
    expect(skips(drag(0), 400, true, false)).toBe(false);
  });
});

function fakeArt() {
  const animate = vi.fn((frames: Keyframe[], _options?: KeyframeAnimationOptions) => ({ finished: Promise.resolve(frames) }));
  return { offsetWidth: 400, style: { transform: "" }, animate, getAnimations: () => [] } as unknown as HTMLElement & { animate: typeof animate };
}

function actions(
  over: Partial<ArtActions> = {},
): ArtActions & { next: ReturnType<typeof vi.fn>; previous: ReturnType<typeof vi.fn>; busy: ReturnType<typeof vi.fn> } {
  return {
    canSkip: () => true,
    transform: (x: number) => (x ? `translateX(${x}px)` : ""),
    next: vi.fn(),
    previous: vi.fn(),
    busy: vi.fn(),
    reducedMotion: false,
    ...over,
  } as never;
}

describe("releaseArt", () => {
  it("springs back when the drag was short", async () => {
    const art = fakeArt();
    const a = actions();
    await releaseArt(art, drag(-50), false, a);
    expect(art.animate).toHaveBeenCalledTimes(1);
    expect(art.style.transform).toBe("");
    expect(a.next).not.toHaveBeenCalled();
    expect(a.busy).not.toHaveBeenCalled();
  });

  it("flies out to the left, plays the next track and glides the new cover in", async () => {
    const art = fakeArt();
    const a = actions();
    await releaseArt(art, drag(-200), false, a);
    expect(art.animate).toHaveBeenCalledTimes(2);
    expect(a.next).toHaveBeenCalledTimes(1);
    expect(a.previous).not.toHaveBeenCalled();
    expect(a.busy.mock.calls).toEqual([[true], [false]]);
  });

  it("plays the previous track after a drag to the right", async () => {
    const a = actions();
    await releaseArt(fakeArt(), drag(200), false, a);
    expect(a.previous).toHaveBeenCalledTimes(1);
    expect(a.next).not.toHaveBeenCalled();
  });

  it("only fades with reduced motion", async () => {
    const art = fakeArt();
    const a = actions({ reducedMotion: true });
    await releaseArt(art, drag(-200), false, a);
    expect(art.animate).toHaveBeenCalledTimes(2);
    expect(art.animate.mock.calls[0][0]).toEqual([
      { transform: "translateX(-200px)", opacity: 1 },
      { transform: "translateX(-200px)", opacity: 0 },
    ]);
    expect(a.next).toHaveBeenCalledTimes(1);
    expect(a.busy.mock.calls).toEqual([[true], [false]]);
  });

  it("springs back reduced too", async () => {
    const art = fakeArt();
    await releaseArt(art, drag(-10), false, actions({ reducedMotion: true }));
    expect(art.animate.mock.calls[0][1]).toMatchObject({ duration: 120, easing: "ease-out" });
  });

  it("waits for the new cover before the new one glides in", async () => {
    const art = fakeArt();
    let loaded!: () => void;
    const img = { complete: false, loading: "lazy", decode: () => new Promise<void>((done) => (loaded = done)) };
    withImg(art, img);
    const run = releaseArt(art, drag(-200), false, actions());
    await vi.waitFor(() => expect(typeof loaded).toBe("function"));
    expect(art.animate).toHaveBeenCalledTimes(1); // only the fly-out so far
    loaded();
    await run;
    expect(art.animate).toHaveBeenCalledTimes(2);
    expect(img.loading).toBe("eager");
  });
});

const withImg = (art: HTMLElement, img: unknown) => ((art as unknown as { querySelector: () => unknown }).querySelector = () => img);

describe("coverReady", () => {
  it("does not wait for a cover that is there already or an art without one", async () => {
    const art = fakeArt();
    await coverReady(art);
    withImg(art, { complete: true });
    await coverReady(art);
  });

  it("gives up after a while when the cover does not come", async () => {
    vi.useFakeTimers();
    const art = fakeArt();
    withImg(art, { complete: false, decode: () => new Promise(() => {}) });
    const done = vi.fn();
    void coverReady(art).then(done);
    await vi.advanceTimersByTimeAsync(700);
    expect(done).toHaveBeenCalled();
    vi.useRealTimers();
  });

  it("goes on when the cover fails to decode", async () => {
    const art = fakeArt();
    withImg(art, { complete: false, decode: () => Promise.reject(new Error("x")) });
    await coverReady(art);
  });
});
