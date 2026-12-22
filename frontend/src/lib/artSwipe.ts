// What happens when a finger lets go of the cover in "Now playing": the cover springs back, or it
// flies out, the next or previous track starts and the new cover glides in. Apart from the view
// (NowPlaying.svelte), which loads it with the first touch of the cover: it is only needed then,
// and the start bundle has no room to spare.

// The cover skips once it is dragged this share of its width, or flicked this fast (px/ms).
const SKIP_SHARE = 0.3;
const SKIP_VELOCITY = 0.45;

export interface Drag {
  /** How far the cover was dragged sideways. */
  dx: number;
  /** The last finger positions (x relative to the touch start, t in ms), about 100 ms of them. */
  samples: { x: number; t: number }[];
}

export interface ArtActions {
  /** Whether a track lies in that direction (dx < 0: next, else previous). */
  canSkip(dx: number): boolean;
  /** The transform of a cover dragged x px to the side. */
  transform(x: number, width: number): string;
  next(): void;
  previous(): void;
  /** True while a skip animation runs, so no new drag starts in between. */
  busy(on: boolean): void;
  reducedMotion: boolean;
}

/** Finger speed in px/ms over the last samples. */
export function velocity(g: Drag): number {
  const first = g.samples[0];
  const last = g.samples[g.samples.length - 1];
  return first && last && last.t > first.t ? (last.x - first.x) / (last.t - first.t) : 0;
}

/** Whether letting go here skips: dragged far enough, or flicked in the direction of the drag. */
export function skips(g: Drag, width: number, canSkip: boolean, cancelled: boolean): boolean {
  const v = velocity(g);
  const flicked = Math.abs(v) > SKIP_VELOCITY && Math.sign(v) === Math.sign(g.dx) && Math.abs(g.dx) > 20;
  return !cancelled && g.dx !== 0 && canSkip && (Math.abs(g.dx) > width * SKIP_SHARE || flicked);
}

function animate(art: HTMLElement, frames: Keyframe[], options: KeyframeAnimationOptions): Promise<unknown> {
  // The inline style holds the end state; the animation covers the way there.
  art.style.transform = (frames[frames.length - 1].transform as string) ?? "";
  return art.animate(frames, options).finished.catch(() => {});
}

/** How long a new cover may take before the glide-in starts without it (a slow or failing server). */
const COVER_WAIT_MS = 600;

/** Waits until the cover of the new track is loaded. The cover is an <img> that keeps showing the
 * old picture until the new one is there, so gliding in at once shows the old cover for a moment.
 * The cover is out of sight now, so waiting costs nothing but a short pause. */
export async function coverReady(art: HTMLElement) {
  await new Promise((done) => setTimeout(done, 0)); // the view shows the new track first
  const img = art.querySelector?.("img");
  if (!img || img.complete) return;
  img.loading = "eager"; // a lazy image outside the screen would not load
  await Promise.race([img.decode().catch(() => {}), new Promise((done) => setTimeout(done, COVER_WAIT_MS))]);
}

export async function releaseArt(art: HTMLElement, g: Drag, cancelled: boolean, a: ArtActions) {
  const w = art.offsetWidth;
  const from = a.transform(g.dx, w);
  const v = velocity(g);
  const reduced = a.reducedMotion;

  if (!skips(g, w, a.canSkip(g.dx), cancelled)) {
    // Spring back, with a slight overshoot unless motion is reduced.
    await animate(art, [{ transform: from }, { transform: "" }], {
      duration: reduced ? 120 : 320,
      easing: reduced ? "ease-out" : "cubic-bezier(0.3, 1.5, 0.55, 1)",
    });
    return;
  }

  a.busy(true);
  const dir = Math.sign(g.dx);
  const step = () => (dir < 0 ? a.next() : a.previous());
  if (reduced) {
    // No flying: the cover fades out where it was let go and the new one fades in in place.
    await animate(
      art,
      [
        { transform: from, opacity: 1 },
        { transform: from, opacity: 0 },
      ],
      { duration: 100, fill: "forwards" },
    );
    step();
    await coverReady(art);
    art.getAnimations().forEach((x) => x.cancel());
    await animate(
      art,
      [
        { transform: "", opacity: 0 },
        { transform: "", opacity: 1 },
      ],
      { duration: 140 },
    );
  } else {
    // Fly out the side it was thrown to, at least as fast as the finger moved, then let the
    // new cover glide in from the other side.
    const out = dir * (window.innerWidth / 2 + w);
    const duration = Math.min(260, Math.max(120, Math.abs(out - g.dx) / Math.max(Math.abs(v), 1.4)));
    await animate(art, [{ transform: from }, { transform: a.transform(out, w) }], { duration, easing: "cubic-bezier(0.3, 0.5, 0.6, 1)" });
    step();
    await coverReady(art);
    await animate(art, [{ transform: a.transform(-out * 0.6, w) }, { transform: "" }], {
      duration: 300,
      easing: "cubic-bezier(0.2, 0.8, 0.25, 1)",
    });
  }
  a.busy(false);
}
