// The sleep timer of the audiobook player: pauses after some minutes, or at the end of the
// chapter (the track, when it has no chapters). The player and the clock come in as `host`, so
// the logic runs the same in tests.

export const SLEEP_MINUTES = [5, 10, 15, 30, 45, 60] as const;
export type SleepChoice = "off" | "chapter" | `${(typeof SLEEP_MINUTES)[number]}`;

export interface SleepHost {
  /** The place in the current track, in seconds. */
  position(): number;
  trackId(): number | null;
  /** Where the current chapter ends in seconds (the track's end without chapters). */
  chapterEnd(): number | null;
  pause(): void;
}

export class SleepTimer {
  /** What is set; "off" when nothing. */
  choice: SleepChoice = "off";
  /** Milliseconds left of a minutes timer (for the display); null otherwise. */
  left: number | null = null;
  #timer: ReturnType<typeof setInterval> | null = null;
  #endsAt = 0;
  #track: number | null = null;
  #host: SleepHost;
  #now: () => number;
  #changed: () => void;

  constructor(host: SleepHost, changed: () => void = () => {}, now: () => number = Date.now) {
    this.#host = host;
    this.#changed = changed;
    this.#now = now;
  }

  set(choice: SleepChoice) {
    this.cancel();
    if (choice === "off") return;
    this.choice = choice;
    if (choice === "chapter") {
      this.#track = this.#host.trackId();
    } else {
      this.#endsAt = this.#now() + Number(choice) * 60_000;
      this.left = Number(choice) * 60_000;
    }
    this.#timer = setInterval(() => this.#tick(), 1000);
    this.#changed();
  }

  cancel() {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
    this.choice = "off";
    this.left = null;
    this.#changed();
  }

  #tick() {
    if (this.choice === "chapter") {
      const end = this.#host.chapterEnd();
      // The chapter (or track) is over: its end is reached, or another track began.
      if (this.#host.trackId() !== this.#track || (end !== null && this.#host.position() >= end - 0.5)) this.#fire();
      return;
    }
    this.left = Math.max(0, this.#endsAt - this.#now());
    if (this.left === 0) this.#fire();
    else this.#changed();
  }

  #fire() {
    this.#host.pause();
    this.cancel();
  }
}
