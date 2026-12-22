// The equalizer in the browser and the desktop app (equalizer.ts): both <audio> elements of the
// player through Web Audio. Each element gets a gain of its own for its volume (the crossfade and
// ReplayGain, as element.volume before), then both go through the five filters and the level
// that keeps it from clipping.
//
// Loaded only once the equalizer is switched on: with it off from the start, nothing goes through
// Web Audio. Switched off later, the filters glide back to flat and are then taken out of the path
// (an element cannot leave Web Audio again), so the sound is as without the equalizer.
//
// An AudioContext only runs after the user did something on the page. Until it runs, the elements
// play as before, without the equalizer: routed into a context that does not run, they would be
// silent. The streams come with CORS (crossOrigin in player.svelte.ts): the desktop app gets them
// from another origin, and Web Audio passes only silence from a stream it may not read.
//
// Plain functions rather than a class: private field names stay in the bundle, local ones shrink.

import { EQ_BANDS, EQ_Q, headroomDb, type EqSettings } from "./equalizer";

/** Seconds: gains glide to a new value instead of jumping (a jump clicks). */
const GLIDE = 0.02;
/** After switching off: the filters are flat by then and leave the path. */
const BYPASS_MS = 250;

export interface EqGraph {
  /** At play: start the context if it waits for the user (and so attach the elements). */
  wake(): void;
  set(eq: EqSettings): void;
  /** An element's volume and mute: on the element until it plays through Web Audio, then on its gain. */
  volume(el: HTMLMediaElement, volume: number, muted: boolean): void;
  /** Where the sound is before the equalizer: the sound wave listens here (soundBars.ts). */
  ctx: AudioContext;
  input: AudioNode;
}

export function eqGraph(elements: HTMLMediaElement[], ctx: AudioContext = new AudioContext({ latencyHint: "playback" })): EqGraph {
  const out = ctx.destination;
  const input = ctx.createGain();
  const level = ctx.createGain();
  const filters = EQ_BANDS.map((f) => {
    const b = ctx.createBiquadFilter();
    b.type = "peaking";
    b.frequency.value = f;
    b.Q.value = EQ_Q;
    return b;
  });
  filters.forEach((b, i) => b.connect(filters[i + 1] ?? level));
  level.connect(out);
  input.connect(out);
  const volumes = new Map<HTMLMediaElement, [number, boolean]>();
  const routes = new Map<HTMLMediaElement, GainNode>();
  let through = false; // the input goes through the filters (else straight out)
  let bypass: ReturnType<typeof setTimeout> | undefined;

  const glide = (p: AudioParam, v: number, s = GLIDE) => p.setTargetAtTime(v, ctx.currentTime, s);
  const route = (on: boolean) => {
    if (on === through) return;
    through = on;
    input.connect(on ? filters[0] : out);
    input.disconnect(on ? out : filters[0]);
  };
  const attach = () => {
    if (ctx.state !== "running") return;
    for (const el of elements) {
      if (routes.has(el)) continue;
      const g = ctx.createGain();
      ctx.createMediaElementSource(el).connect(g).connect(input);
      routes.set(el, g);
      const [v, muted] = volumes.get(el) ?? [el.volume, el.muted];
      g.gain.value = muted ? 0 : v;
      el.volume = 1;
      el.muted = false;
    }
  };
  ctx.onstatechange = attach;

  const graph: EqGraph = {
    ctx,
    input,
    wake() {
      if (ctx.state !== "running") ctx.resume().catch(() => {});
      attach();
    },
    set({ on, gains }) {
      filters.forEach((b, i) => glide(b.gain, on ? gains[i] : 0));
      glide(level.gain, on ? 10 ** (headroomDb(gains) / 20) : 1);
      clearTimeout(bypass);
      if (on) route(true);
      else bypass = setTimeout(() => route(false), BYPASS_MS);
    },
    volume(el, v, muted) {
      volumes.set(el, [v, muted]);
      const g = routes.get(el);
      if (g) glide(g.gain, muted ? 0 : v, GLIDE / 2);
      el.volume = g ? 1 : v;
      el.muted = !g && muted;
    },
  };
  graph.wake();
  return graph;
}
