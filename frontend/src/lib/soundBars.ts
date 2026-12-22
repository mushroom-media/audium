// The sound wave of "Now playing": bars that follow the music's frequencies live. An AnalyserNode
// (eqGraph.ts) gives the spectrum; it is folded into log-spaced bands, smoothed (a quick rise, a
// slow fall) and drawn as rounded bars with a warm gradient on a canvas.
//
// It draws only while something moves, so a paused player costs no battery. The maths are plain
// functions (tested on their own); the class only owns the canvas and the animation frame.

/** Frequency bands, bass on the left. */
export const BANDS = 72;
/** Bars drawn: fewer than bands, with room between them. */
export const BARS = 29;
const F_LOW = 45;
const F_HIGH = 15000;
/** The warm gradient across the width and the glow behind (amber, orange, coral). */
export const COLORS = ["#ffc15e", "#ff8a3d", "#ff5d73"] as const;

/** The first and one past the last spectrum bin of each band. */
export function bandRanges(binCount: number, sampleRate: number): [number, number][] {
  const nyquist = sampleRate / 2;
  const high = Math.min(F_HIGH, nyquist * 0.95);
  const edge = (i: number) => F_LOW * (high / F_LOW) ** (i / BANDS);
  return Array.from({ length: BANDS }, (_, i): [number, number] => {
    const lo = Math.floor((edge(i) / nyquist) * binCount);
    return [lo, Math.max(lo + 1, Math.ceil((edge(i + 1) / nyquist) * binCount))];
  });
}

/** Spectrum (0 to 255 per bin) to band levels 0 to 1, treble lifted a little: it is quieter in music. */
export function bandLevels(spectrum: ArrayLike<number>, ranges: [number, number][], out: Float32Array): Float32Array {
  ranges.forEach(([lo, hi], i) => {
    let peak = 0;
    for (let k = lo; k < hi; k++) if (spectrum[k] > peak) peak = spectrum[k];
    out[i] = Math.min(1, (peak / 255) ** 1.5 * (0.75 + (0.9 * i) / BANDS));
  });
  return out;
}

/** Neighbouring bands blend, twice, so the bars form hills instead of spikes. */
export function smooth(v: Float32Array): Float32Array {
  const last = v.length - 1;
  for (let pass = 0; pass < 2; pass++) {
    let before = v[0];
    for (let i = 0; i <= last; i++) {
      const here = v[i];
      v[i] = (before + 2 * here + v[Math.min(last, i + 1)]) / 4;
      before = here;
    }
  }
  return v;
}

/** `cur` moves towards `target`: fast up, slower down (calmer with reduced motion). `dt` in seconds. */
export function follow(cur: Float32Array, target: Float32Array, dt: number, reduced: boolean) {
  const up = 1 - Math.exp(-dt / (reduced ? 0.25 : 0.035));
  const down = 1 - Math.exp(-dt / (reduced ? 0.6 : 0.2));
  for (let i = 0; i < cur.length; i++) cur[i] += (target[i] - cur[i]) * (target[i] > cur[i] ? up : down);
}

export const moving = (v: Float32Array): boolean => v.some((x) => x > 0.002);

/** Half the height of bar `j` as a share of the available half height; the ends fade out softly. */
export function barLevel(cur: Float32Array, j: number): number {
  const pos = (j + 0.5) / BARS;
  const envelope = Math.sin(Math.PI * pos) ** 0.55;
  const f = pos * (cur.length - 1);
  const i0 = Math.floor(f);
  const i1 = Math.min(cur.length - 1, i0 + 1);
  return (0.02 + cur[i0] + (cur[i1] - cur[i0]) * (f - i0)) * envelope;
}

const rgba = (hex: string, a: number) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${Math.max(0, Math.min(1, a))})`;
};

export class SoundBars {
  #g: CanvasRenderingContext2D;
  #cur = new Float32Array(BANDS);
  #target = new Float32Array(BANDS);
  #analyser: AnalyserNode | null = null;
  #input: AudioNode | null = null;
  #spectrum = new Uint8Array(0);
  #ranges: [number, number][] = [];
  #playing = false;
  #frame = 0;
  #last = 0;
  #dirty = true;
  #w = 1;
  #h = 1;
  #dpr = 1;
  #observer: ResizeObserver;
  #canvas: HTMLCanvasElement;
  #reduced: boolean;

  constructor(canvas: HTMLCanvasElement, reduced = false) {
    this.#canvas = canvas;
    this.#reduced = reduced;
    this.#g = canvas.getContext("2d")!;
    this.#observer = new ResizeObserver(() => this.resize());
    this.#observer.observe(canvas);
    this.resize();
  }

  /** Listens to the graph's input through an analyser (a side branch with no output). */
  connect(graph: { ctx: AudioContext; input: AudioNode } | null) {
    if (!graph || this.#analyser) return;
    const analyser = (this.#analyser = graph.ctx.createAnalyser());
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0.55;
    analyser.minDecibels = -90;
    analyser.maxDecibels = -25;
    graph.input.connect(analyser);
    this.#input = graph.input;
    this.#spectrum = new Uint8Array(analyser.frequencyBinCount);
    this.#ranges = bandRanges(analyser.frequencyBinCount, graph.ctx.sampleRate);
  }

  setPlaying(on: boolean) {
    this.#playing = on;
    this.#start();
  }

  destroy() {
    cancelAnimationFrame(this.#frame);
    this.#frame = 0;
    this.#observer.disconnect();
    if (this.#analyser) this.#input?.disconnect(this.#analyser);
    this.#analyser = null;
  }

  resize() {
    this.#dpr = Math.min(2, window.devicePixelRatio || 1);
    const r = this.#canvas.getBoundingClientRect();
    this.#w = this.#canvas.width = Math.max(1, Math.round(r.width * this.#dpr));
    this.#h = this.#canvas.height = Math.max(1, Math.round(r.height * this.#dpr));
    this.#dirty = true;
    this.#start();
  }

  #start() {
    if (this.#frame) return;
    this.#last = performance.now();
    this.#frame = requestAnimationFrame((t) => this.#tick(t));
  }

  /** One animation frame; goes on only while the bars move or the player plays. */
  #tick(now: number) {
    this.#frame = 0;
    const dt = Math.min(0.05, (now - this.#last) / 1000);
    this.#last = now;
    if (this.#analyser && this.#playing) {
      this.#analyser.getByteFrequencyData(this.#spectrum);
      bandLevels(this.#spectrum, this.#ranges, this.#target);
      smooth(this.#target);
    } else this.#target.fill(0);
    follow(this.#cur, this.#target, dt, this.#reduced);
    const busy = this.#playing || moving(this.#cur);
    if (busy || this.#dirty) {
      this.#render();
      this.#dirty = false;
    }
    if (busy) this.#start();
  }

  #render() {
    const g = this.#g;
    const W = this.#w;
    const H = this.#h;
    const [c1, c2, c3] = COLORS;
    g.clearRect(0, 0, W, H);
    const level = this.#cur.reduce((a, b) => a + b, 0) / BANDS;
    const glow = g.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, Math.min(W, H) * 0.5);
    glow.addColorStop(0, rgba(c2, 0.1 + level * 0.5));
    glow.addColorStop(1, rgba(c1, 0));
    g.fillStyle = glow;
    g.fillRect(0, 0, W, H);

    const margin = W * 0.07;
    const usable = W - 2 * margin;
    const pitch = usable / BARS;
    const width = pitch * 0.32;
    const mid = H / 2;
    const amp = H * 0.4;
    const gradient = g.createLinearGradient(margin, 0, W - margin, 0);
    gradient.addColorStop(0, c1);
    gradient.addColorStop(0.5, c2);
    gradient.addColorStop(1, c3);
    g.lineCap = "round";
    g.lineWidth = width;
    g.beginPath();
    for (let j = 0; j < BARS; j++) {
      const x = margin + j * pitch + pitch / 2;
      const half = Math.max(0, barLevel(this.#cur, j) * amp - width / 2);
      g.moveTo(x, mid - half);
      g.lineTo(x, mid + half);
    }
    g.shadowColor = c2;
    g.shadowBlur = 12 * this.#dpr;
    g.strokeStyle = gradient;
    g.stroke();
    g.shadowBlur = 0;
  }
}
