// The persistent player. Its <audio> elements live outside the page tree, so playback
// continues while navigating. Queue logic is in queue.ts, format choice in playback.ts.
//
// Near-gapless: a second element preloads the next track shortly before the current one ends;
// on "ended" the elements swap and the already-buffered next track starts at once. That removes
// the loading gap (typically 100-500 ms over a network). Sample-exact gapless playback (live
// albums) would need Web Audio/MSE with encoder-delay trimming.
//
// Crossfade (a user setting) uses the same two elements: the spare one starts that many seconds
// before the end and both volumes cross over. Only for tracks that follow on their own, not skips.
// iOS ignores element volume, so there the tracks only overlap.
//
// Endless playback (a user setting) fetches a radio station while the last track still plays, at
// the time the next one would preload, and queues it behind; so it follows like any next track.
//
// The Android app plays through a native service instead (native.ts): one NativeAudio in place of
// both elements. The service gets the tracks ahead and plays them one after the other itself
// (gapless, also while the WebView sleeps); the player follows when it says it moved on. No
// crossfade there.
//
// The equalizer (equalizer.ts) is this device's: in the browser and the desktop app the elements go
// through Web Audio (eqGraph.ts) once it is on, on Android the service has it in its own playback.

import {
  coverUrl,
  downloaded,
  downloadedFile,
  get,
  nativeCoverUrl,
  ping,
  post,
  request,
  streamUrl,
  type ReplayGainMode,
  type StreamQuality,
  type Track,
  type AlbumDetail,
} from "./api";
import { browserCanPlay, chooseSource, listenedStep, replayGainFactor, type Format } from "./playback";
import * as Q from "./queue";
import { endlessStation, keepsCurrent, runsOut } from "./endless";
import { closeOverlay, openOverlay, router } from "./router.svelte";
import { failing, linkFailed, onReturn, whenOnline } from "./link.svelte";
import { msg, t } from "./i18n.svelte";
import { NativeAudio, native, nativePlayback, type NativeTrack } from "./native";
import { activeSource, can } from "./source.svelte";
import { aheadOf, followNative } from "./nativeQueue";
import { EQ_KEY, loadEq, saveEq, webEq, type EqSettings } from "./equalizer";
import { eqGraph, type EqGraph } from "./eqGraph";

const STORAGE_KEY = "audium.player";
/** The app build: only there is any of the Android playback service's code (the web build leaves
 * out every branch that tests this first). */
const APP = import.meta.env.VITE_AUDIUM_APP === "1";
const MAX_STORED_TRACKS = 1000;
/** For the repeat button (translation keys, shown with t()). */
export const REPEAT_LABELS: Record<Q.Repeat, string> = {
  off: msg("Wiederholen: aus"),
  all: msg("Wiederholen: alle"),
  one: msg("Wiederholen: diesen Titel"),
};

/** Whether a track has a file to play: always, except offline, where only the downloaded ones have
 * (offlineSource.ts). The queue greys out the others. */
export function playableHere(trackId: number): boolean {
  return activeSource().kind !== "offline" || !!streamUrl(trackId, "raw");
}

export const RESTART_THRESHOLD_S = 3;
// A play counts (history) after 30 s really played, or half of a shorter track.
const SCROBBLE_AFTER_S = 30;
// A radio track skipped before this ranks lower in stations like this one (backend analysis/taste.py).
const RADIO_SKIP_BEFORE_S = 30;
const PRELOAD_BEFORE_END_S = 20; // plus the crossfade length
/** "ended" this many seconds before the known end may be a broken stream (see #cutShort). */
const CUT_SHORT_S = 5;
/** A track whose stream broke goes on at most this often in a row (see #streamBroke). */
const MAX_RESUMES = 3;
/** Played this far past where it went on: the resume worked, the count starts over. */
const RESUMED_OK_S = 10;
const FADE_STEP_MS = 50;
/** A radio station starts with this many tracks and grows by as many while it plays. */
export const RADIO_BATCH = 20;
const RADIO_REFILL_AT = 5; // tracks left when the station fetches more
const RADIO_EXCLUDE = 500; // the station's latest tracks it won't repeat
// The app's phone layout (see App.svelte).
const phoneLayout = typeof matchMedia === "function" ? matchMedia("(max-width: 860px)") : null;
const POOL_BATCH = 100; // tracks a pool adds to the queue at a time (≤ the server's by-ids limit)
const POOL_REFILL_AT = 10;
const POOL_HISTORY = 500; // played tracks a pool queue keeps for "back"
const POOL_FILL_DELAY_MS = 500; // the first refill waits for the stream: on the server it would queue behind the ids

/** A whole track list played without holding it all: the query for /tracks/ids, e.g.
 * { sort: "title", q: "abba" }. The queue gets its tracks in batches while it plays, so shuffle
 * mixes the whole list, not just what was loaded. The first track starts before any of that is
 * there: the ids of a big library take a second to arrive. */
export type TrackPool = Record<string, string | number | undefined>;

type Pool = { query: TrackPool; ids: number[] | null; rest: number[] | null };

/** Everything another tab needs to carry on playing exactly here (see tabs.svelte.ts). */
export interface Snapshot {
  queue: Q.Queue;
  radio: boolean;
  source: QueueSource | null;
  pool: Pool | null;
  position: number;
  volume: number;
  muted: boolean;
  playing: boolean;
}

/** Where the queue was started from, shown in the "now playing" view. */
export interface QueueSource {
  /** What kind of thing it is, e.g. "Album" or "Playlist". */
  kind: string;
  name: string;
  /** App path to go back to it. */
  path?: string;
  /** Stored with each play so "recently played" shows the source, e.g. "album:3" (see RecentItem). */
  ref?: string;
  /** An audiobook: the player offers ±30 s, chapters and a sleep timer, and remembers the place. */
  audiobook?: boolean;
}

class Player {
  queue = $state<Q.Queue>(Q.empty);
  /** Shuffle as this device remembers it, apart from the queue: a list played without saying
   * how (shuffle null) plays this way. An album plays in order (shuffle false) and leaves it as
   * it is; switching shuffle in the player changes it, also during an album. */
  shufflePref = $state(false);
  playing = $state(false);
  buffering = $state(false);
  position = $state(0);
  duration = $state(0);
  volume = $state(0.8);
  muted = $state(false);
  error = $state<string | null>(null);
  /** The browser refused to start playback without a tap on this device (autoplay policy). */
  blocked = $state(false);
  /** Bumped on every seek, so the remote control can report the new position. */
  seeks = $state(0);
  #queuePanel = $state(false);
  #phone = $state(phoneLayout?.matches ?? false);
  /** The phone layout (up to 860px wide, as in App.svelte), also for others, e.g. TrackListHead. */
  get phone() {
    return this.#phone;
  }
  /** The queue is shown: a side panel on wide screens, on phones a page of its own over the
   * current one (an overlay in the history, so "back" closes it). */
  get queueOpen(): boolean {
    return this.#phone ? router.overlay === "queue" : this.#queuePanel;
  }
  set queueOpen(open: boolean) {
    if (!this.#phone) this.#queuePanel = open;
    else if (open) openOverlay("queue");
    else closeOverlay("queue");
  }
  /** The full-screen "now playing" view is open (an overlay in the history as well). */
  get nowPlayingOpen(): boolean {
    return router.overlay === "nowPlaying";
  }
  set nowPlayingOpen(open: boolean) {
    if (open) openOverlay("nowPlaying");
    else closeOverlay("nowPlaying");
  }
  /** The queue is a radio station (see playRadio). */
  radio = $state(false);
  source = $state<QueueSource | null>(null);
  /** Songs put into the queue by hand (play next, add to queue). They are not part of the source
   * (album, playlist), so Now Playing does not name it while one of them plays. */
  #byHand = $state<number[]>([]);
  quality: StreamQuality = "auto";
  /** Crossfade length in seconds; 0: off (a user setting). */
  crossfade = 0;
  /** A queue that runs out goes on as a radio (a user setting, see endless.ts). */
  endless = false;
  /** Volume levelling with the tracks' ReplayGain tags (a user setting). */
  #replayGain: ReplayGainMode = "off";
  /** The equalizer, as this device keeps it. */
  eq = $state<EqSettings>(loadEq());
  #eqGraph: EqGraph | null = null;

  current = $derived(Q.current(this.queue));
  /** The current track's place in the list the queue was started from (Q.create keeps that
   * order in queue.tracks); null when a pool fills the queue bit by bit. */
  /** Whether what plays is an audiobook (see QueueSource.audiobook). */
  get audiobook(): boolean {
    return !!this.source?.audiobook;
  }

  get currentIndex(): number | null {
    if (this.#pool || this.queue.pos < 0) return null;
    const i = this.queue.order[this.queue.pos];
    return i === undefined ? null : this.#place(i);
  }

  /** After a restart the queue is a saved window of the play order, so a track's place in
   * `tracks` is no longer its place in the list it came from: that is kept here, per track. */
  #restoredPlaces = $state.raw<{ tracks: Track[]; at: number[] } | null>(null);

  /** The place in its list of `queue.tracks[i]`. A restored track keeps its saved place while it
   * is still at the same spot in the queue (more tracks may be added after it). */
  #place(i: number): number {
    const r = this.#restoredPlaces;
    return r && i < r.at.length && this.queue.tracks[i] === r.tracks[i] ? r.at[i] : i;
  }

  #audio: HTMLAudioElement | null = null; // the element that is playing (Android: the NativeAudio)
  #spare: HTMLAudioElement | null = null; // preloads the next track
  #spareId: number | null = null;
  #spareTrack: Track | null = null;
  #spareFormat: Format = "raw";
  #canPlay = browserCanPlay();
  #format = $state<Format>("raw");
  #offset = 0; // start offset of a transcoded stream, in seconds
  #loadedId = $state<number | null>(null);
  #fallbackTried = false;
  #saveTimer: ReturnType<typeof setTimeout> | null = null;
  #reported = false;
  /** Seconds the current play really sounded: only while the position moves on its own, so
   * pauses, buffering and skipped parts (seeks) do not count. */
  #listened = 0;
  #lastPos: number | null = null; // position and clock at the last timeupdate; null after a seek
  #lastClock = 0;
  /** The reported play's id (from POST /history), for sending its final listened time. */
  #playId: Promise<number | null> | null = null;
  /** The stream broke off (no network): where to go on once the server answers again. */
  #resume: { id: number; at: number; play: boolean } | null = null;
  /** The loaded track plays from a file of the downloads, not from a stream of the server. */
  #loadedFile = false;
  /** Resumes of one track in a row: a stream that breaks again and again while the server is
   * there (a broken file) ends in the error, not in a loop. */
  #resumes: { id: number; at: number; n: number } | null = null;
  #station = 0; // counts queues started, so a late radio refill can tell it is out of date
  #refilling = false;
  #stationEnded = -1; // a station that had nothing more to add
  /** A station queued behind the end of the queue: from this index in `tracks` on, and what the
   * queue becomes once one of them plays (see #continueEndless). */
  #endless: { from: number; source: QueueSource } | null = null;
  #endlessFetch: Promise<boolean> | null = null;
  /** The queue walks a pool: its ids (null until fetched, e.g. after a reload) and those not
   * queued yet, in play order (null: work out from the queue once the ids are there). */
  #pool: Pool | null = null;
  #poolFill: { pool: Pool; done: Promise<void> } | null = null;
  /** The track fading out under the current one during a crossfade; `t` runs from 0 to 1. */
  #fade: { el: HTMLAudioElement; track: Track | null; start: number; ms: number; t: number; timer: ReturnType<typeof setInterval> } | null = null;
  /** The Android app: the native playback service plays (see native.ts and #setupNative). */
  #native: NativeHooks | null = null;

  init() {
    if (this.#audio) return;
    if (APP && nativePlayback) this.#native = this.#setupNative();
    if (!this.#audio) {
      this.#audio = this.#wire(new Audio());
      this.#spare = this.#wire(new Audio());
      // With CORS, so the equalizer may read them (eqGraph.ts); a server allows the apps' origins.
      this.#audio.crossOrigin = this.#spare.crossOrigin = "anonymous";
    }
    this.#restore();
    if (APP) this.#native?.adopt();
    // The server is back after a gap: a stream that stalled meanwhile goes on where it stopped, and a
    // next track that could not be preloaded is loaded again.
    onReturn(() => {
      if (this.#spare?.error) this.#clearSpare();
      if (!this.#resume && this.buffering && this.playing && this.current) this.#load(true, this.position);
    });
    phoneLayout?.addEventListener("change", () => (this.#phone = phoneLayout.matches));
    // A tab may be closed or frozen without warning: send what has sounded so far (it only grows).
    addEventListener("pagehide", () => this.#sendListened());
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") this.#sendListened();
      // Back from the background: the service may have got another queue meanwhile (a widget).
      else if (APP) void this.#native?.adopt();
    });
    this.#applyVolume();
    this.#applyEq();
    // Changed in another tab of this browser.
    addEventListener("storage", (e) => {
      if (e.key === EQ_KEY) {
        this.eq = loadEq();
        this.#applyEq();
      }
    });
    this.#setupMediaSession();
  }

  /** Listeners for one element; events of the element that is not playing are ignored. */
  #wire(a: HTMLAudioElement): HTMLAudioElement {
    a.preload = "auto";
    const on = (type: string, fn: () => void) =>
      a.addEventListener(type, () => {
        if (a === this.#audio) fn();
      });
    on("timeupdate", () => {
      this.position = this.#offset + a.currentTime;
      if (this.#resumes && this.position - this.#resumes.at > RESUMED_OK_S) this.#resumes = null;
      this.#measure();
      this.#maybeReport();
      this.#maybePreload();
      this.#maybeCrossfade();
      this.#updatePositionState();
      this.#scheduleSave();
    });
    on("durationchange", () => this.#updateDuration());
    on("seeking", () => (this.#lastPos = null));
    on("play", () => {
      this.playing = true;
      this.#eqGraph?.wake();
    });
    on("pause", () => (this.playing = false));
    on("waiting", () => (this.buffering = true));
    on("playing", () => {
      this.buffering = false;
      this.error = null;
      this.blocked = false;
    });
    on("ended", () => {
      if (this.#cutShort()) return;
      this.#maybeReport(true); // a track that played to the end always counts
      this.#advance(true);
    });
    on("error", () => this.#onError());
    return a;
  }

  #applyVolume() {
    const f = this.#fade;
    // Equal power: the sum stays about as loud as one track all the way through.
    const pairs: [HTMLAudioElement | null, Track | null, number][] = f
      ? [
          [this.#audio, this.current, Math.sin((f.t * Math.PI) / 2)],
          [f.el, f.track, Math.cos((f.t * Math.PI) / 2)],
        ]
      : [
          [this.#audio, this.current, 1],
          [this.#spare, this.#spareTrack, 1],
        ];
    for (const [el, track, gain] of pairs) {
      if (!el) continue;
      const volume = Math.min(1, this.volume * replayGainFactor(track?.replaygain, this.#replayGain) * gain);
      if (this.#eqGraph) this.#eqGraph.volume(el, volume, this.muted);
      else {
        el.volume = volume;
        el.muted = this.muted;
      }
    }
  }

  /** The equalizer here: in the Android app the service's, elsewhere Web Audio. */
  get eqAvailable(): boolean {
    return (APP && !!this.#native) || webEq();
  }

  setEqualizer(eq: EqSettings) {
    this.eq = eq;
    saveEq(eq);
    this.#applyEq();
  }

  #applyEq() {
    const eq = $state.snapshot(this.eq);
    if (APP && this.#native) return native.setEqualizer(eq.on, eq.gains);
    // Web Audio only once it is on: off from the start, the elements play as they always did.
    if (!this.#eqGraph && (!eq.on || !this.#spare || !webEq())) return;
    this.#eqGraph ??= eqGraph([this.#audio!, this.#spare!]);
    this.#eqGraph.set(eq);
    this.#applyVolume();
  }

  /** The sound wave needs the spectrum of what plays: only where Web Audio is (not in the Android
   * app, whose service plays, nor on iPhone and iPad). */
  get spectrumAvailable(): boolean {
    return !(APP && this.#native) && webEq();
  }

  /** What the sound wave listens to: the elements' sound in Web Audio, before the equalizer; null
   * where they cannot go through it. Takes them in when asked, also with the equalizer off. */
  webGraph(): EqGraph | null {
    if (!this.spectrumAvailable || !this.#spare) return null;
    if (!this.#eqGraph) {
      this.#eqGraph = eqGraph([this.#audio!, this.#spare!]);
      this.#eqGraph.set($state.snapshot(this.eq));
      this.#applyVolume();
    }
    this.#eqGraph.wake();
    return this.#eqGraph;
  }

  setReplayGain(mode: ReplayGainMode) {
    this.#replayGain = mode;
    this.#applyVolume();
  }

  // --- starting playback -------------------------------------------------------------------

  /** `start` null: no particular track first (with `shuffle`, a random one). `shuffle` null:
   * as remembered (shufflePref). */
  playTracks(tracks: Track[], start: number | null = 0, shuffle: boolean | null = null, source: QueueSource | null = null) {
    shuffle ??= this.shufflePref;
    this.radio = false;
    this.source = source;
    this.#byHand = [];
    this.#station++;
    this.#pool = null;
    this.#endless = null;
    this.queue = Q.create(tracks, start, { ...this.queue, shuffle });
    this.#load(true);
  }

  /** Play a whole track list (see TrackPool) from the track `startId`; null: from a random one
   * with shuffle, else from the top. `first`: that track, when the caller has it at hand. */
  async playPool(
    query: TrackPool,
    startId: number | null = null,
    shuffle: boolean | null = null,
    source: QueueSource | null = null,
    first: Track | null = null,
  ) {
    shuffle ??= this.shufflePref;
    const station = ++this.#station;
    let track = first;
    if (!track && startId !== null) [track = null] = await this.#fetchTracks([startId]);
    if (!track) track = await get<Track | null>("/tracks/first", { ...query, shuffle: shuffle ? 1 : undefined });
    if (station !== this.#station || !track) return;
    // The queue is just this track for a moment; the first refill brings the rest of the pool.
    // No second shuffle, but the shuffle button shows the mode.
    this.playTracks([track], 0, false, source);
    this.queue = { ...this.queue, shuffle };
    this.#pool = { query, ids: null, rest: null };
    setTimeout(() => void this.#refillPool(), POOL_FILL_DELAY_MS);
    this.#scheduleSave();
  }

  /** A radio station already has its own order, so shuffle stays off while it plays. It grows
   * while it plays (see #refillRadio); `source.ref` ("radio:album:3") says where from. */
  playRadio(tracks: Track[], source: QueueSource | null = null, start = 0) {
    if (keepsCurrent(tracks, start, this.current)) {
      // The station starts with the track that plays (or is paused) already: it goes on where it
      // is, now as part of the station, instead of starting over.
      this.radio = true;
      this.source = source;
      this.#byHand = [];
      this.#station++;
      this.#pool = null;
      this.#endless = null;
      this.#clearSpare(); // what comes next changed
      this.queue = Q.create(tracks, start, { ...this.queue, shuffle: false });
      this.#refillRadio();
      // play(), not the element: a track restored after a reload or at the end of the queue is not
      // loaded yet, and play() loads it at its position first.
      this.play();
      this.#scheduleSave();
      return;
    }
    this.playTracks(tracks, start, false, source);
    this.radio = true;
    this.#refillRadio();
  }

  /** How the current track is played (the original or a conversion); null while it is not loaded
   * yet, e.g. a restored queue that has not started. */
  get streamFormat(): Format | null {
    return this.#loadedId !== null && this.#loadedId === this.current?.id ? this.#format : null;
  }

  /** The current track belongs to the source shown in Now Playing (false: put in by hand). */
  get playsFromSource(): boolean {
    const id = this.current?.id;
    return id === undefined || !this.#byHand.includes(id);
  }

  playNext(tracks: Track[]) {
    const wasEmpty = !this.current;
    this.#byHand.push(...tracks.map((t) => t.id));
    this.queue = Q.playNext(this.queue, tracks);
    if (wasEmpty) this.#load(true);
    this.#scheduleSave();
  }

  append(tracks: Track[]) {
    const wasEmpty = !this.current;
    this.#byHand.push(...tracks.map((t) => t.id));
    this.queue = Q.append(this.queue, tracks);
    if (wasEmpty) this.#load(true);
    this.#scheduleSave();
  }

  /** Next after the current track and what was queued before it (swiping a track in a list). */
  enqueue(tracks: Track[]) {
    const wasEmpty = !this.current;
    this.#byHand.push(...tracks.map((t) => t.id));
    this.#clearSpare(); // what comes next may have changed
    this.queue = Q.enqueue(this.queue, tracks);
    if (wasEmpty) this.#load(true);
    this.#scheduleSave();
  }

  jump(orderPos: number) {
    this.queue = Q.jump(this.queue, orderPos);
    this.#load(true);
  }

  remove(orderPos: number) {
    this.queue = Q.remove(this.queue, orderPos);
    this.#refillRadio();
    this.#scheduleSave();
  }

  /** Move an upcoming track to another place in the queue (the menu's up, down, start, end). */
  move(from: number, to: number) {
    this.#clearSpare(); // what comes next may have changed
    this.queue = Q.move(this.queue, from, to);
    this.#scheduleSave();
  }

  // --- transport ---------------------------------------------------------------------------

  toggle() {
    const a = this.#audio;
    if (!a || !this.current) return;
    // After an error the element would not fetch the stream again by itself: load it anew.
    if (this.#loadedId !== this.current.id || a.error) this.#load(true, this.position);
    else if (a.paused) a.play().catch((e) => this.#playFailed(e));
    else this.pause();
  }

  play() {
    if (!this.playing) this.toggle();
  }

  pause() {
    if (this.#resume) this.#resume.play = false; // paused during a gap: it stays paused once back
    this.#endFade();
    this.#audio?.pause();
  }

  next() {
    this.#reportSkip();
    this.#advance(false, 0, true);
  }

  /** Back a track; past the first few seconds the button restarts the current one instead. */
  prev({ restart = true } = {}) {
    if (restart && this.position > RESTART_THRESHOLD_S) {
      this.seek(0);
      return;
    }
    this.queue = Q.prev(this.queue);
    this.#load(true); // a tap on "previous" while paused plays it too
  }

  seek(seconds: number) {
    const a = this.#audio;
    if (!a || !this.current) return;
    const s = Math.max(0, Math.min(seconds, this.duration || seconds));
    this.#endFade();
    if (this.#format !== "raw") {
      // A transcoded stream has no byte ranges to seek in: restart ffmpeg at the new offset.
      this.#load(!a.paused, s);
    } else {
      a.currentTime = s;
    }
    this.#lastPos = null;
    this.position = s;
    this.seeks++;
  }

  setVolume(v: number) {
    this.volume = Math.max(0, Math.min(1, v));
    this.#applyVolume();
    if (this.volume > 0 && this.muted) this.setMuted(false);
    this.#scheduleSave();
  }

  setMuted(m: boolean) {
    this.muted = m;
    this.#applyVolume();
    this.#scheduleSave();
  }

  toggleShuffle() {
    if (this.radio) return;
    if (this.#pool) {
      this.queue = { ...this.queue, shuffle: !this.queue.shuffle };
      this.#reorderPool();
    } else {
      this.queue = Q.setShuffle(this.queue, !this.queue.shuffle);
    }
    this.shufflePref = this.queue.shuffle;
    // A setting: saved at once, not after the usual delay, so a reload right after keeps it.
    this.#save();
  }

  /** Changes only what is remembered (shufflePref), not the queue that plays: the shuffle button of
   * a list that is not playing uses it, and the next "play" follows it. Saved at once like toggleShuffle. */
  setShufflePref(on: boolean) {
    if (this.shufflePref === on) return;
    this.shufflePref = on;
    this.#save();
  }

  cycleRepeat() {
    this.queue = Q.cycleRepeat(this.queue);
    this.#scheduleSave();
  }

  // --- handing over between tabs (tabs.svelte.ts) -------------------------------------------

  snapshot(): Snapshot {
    // Without the pool's ids: copying them as a tab closes held it up for seconds. The next tab
    // fetches them again and works out what is left from the queue, as after a reload.
    return $state.snapshot({
      queue: this.queue,
      radio: this.radio,
      source: this.source,
      pool: this.#pool && { query: this.#pool.query, ids: null, rest: null },
      position: this.position,
      volume: this.volume,
      muted: this.muted,
      playing: this.playing,
    });
  }

  /** Take over another tab's player, paused at its position. */
  adopt(s: Snapshot) {
    this.release();
    this.#station++; // a refill of the old queue still under way must not land here
    this.#endless = null;
    this.queue = s.queue;
    this.radio = s.radio;
    this.source = s.source;
    this.#pool = s.pool;
    this.position = s.position;
    this.duration = (this.current?.duration_ms ?? 0) / 1000;
    this.volume = s.volume;
    this.muted = s.muted;
    this.#applyVolume();
    this.#scheduleSave();
  }

  /** Like after a reload: what the playing tab saved last. */
  reloadSaved() {
    this.release();
    this.#station++;
    this.#endless = null;
    this.#restore();
    this.#applyVolume();
  }

  /** The source changed (offline with downloads, or the server back): a stream that waits for the
   * server goes on at once from the new source, where it was. */
  sourceChanged() {
    const r = this.#resume;
    const id = this.current?.id;
    if (r && id === r.id) {
      this.#resume = null;
      this.#load(r.play, r.at);
    } else if (id !== undefined && this.#loadedId === id && !this.#loadedFile && this.#hasFile(id)) {
      // Still streaming from the server, though the track is downloaded: on from the file, where it is.
      this.#load(this.playing || this.buffering, this.position);
    }
  }

  /** The track has a file on this device to play. */
  #hasFile(id: number): boolean {
    return activeSource().kind === "offline" || !!downloadedFile(id);
  }

  /** Stop and let go of the stream, so the browser's media controls no longer point at this tab. */
  release() {
    this.#endFade();
    this.#finishPlay();
    const a = this.#audio;
    if (a) {
      a.pause();
      a.removeAttribute("src");
      a.load();
    }
    this.#clearSpare();
    this.#loadedId = null;
    this.playing = false;
    this.buffering = false;
  }

  /** Stops and empties the queue, also the saved one: another library (the device's own or a
   * server's) counts its tracks from 1 too, the same ids would play other songs. */
  forgetQueue() {
    this.release();
    this.#station++;
    this.#endless = null;
    this.queue = Q.empty;
    this.radio = false;
    this.source = null;
    this.position = 0;
    this.duration = 0;
    if (this.#saveTimer) clearTimeout(this.#saveTimer);
    this.#saveTimer = null;
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      /* private mode */
    }
  }

  saveNow() {
    if (this.#saveTimer) clearTimeout(this.#saveTimer);
    this.#saveTimer = null;
    this.#save();
  }

  // --- internals ---------------------------------------------------------------------------

  /** `byHand`: a tap on "next" plays the track even when the player was paused. */
  #advance(auto: boolean, fadeMs = 0, byHand = false) {
    const pool = this.#pool;
    const atEnd = this.queue.pos + 1 >= this.queue.order.length;
    // More of the pool is on its way (e.g. a skip right after starting): wait for it.
    if (atEnd && pool && (pool.rest === null || pool.rest.length) && !(auto && this.queue.repeat === "one")) {
      const station = this.#station;
      const id = this.current?.id;
      void this.#refillPool(true).then(() => {
        if (station !== this.#station || id !== this.current?.id) return;
        this.#moveOn(auto, fadeMs, byHand);
      });
      return;
    }
    this.#moveOn(auto, fadeMs, byHand);
  }

  #moveOn(auto: boolean, fadeMs: number, byHand: boolean) {
    const nextQ = Q.next(this.queue, auto);
    if (!nextQ && this.#wantsEndless()) {
      // The station was not fetched in time (a short track, "next" on the last one): fetch it now.
      const station = this.#station;
      const id = this.current?.id;
      void this.#continueEndless().then((ok) => {
        if (station !== this.#station || id !== this.current?.id) return;
        if (ok) this.#moveOn(auto, 0, byHand);
        else this.#stop();
      });
      return;
    }
    if (!nextQ) {
      this.#stop();
      return;
    }
    this.queue = nextQ;
    this.#load(auto || byHand || this.playing, 0, false, fadeMs);
  }

  /** The queue is over: back to its start, paused. */
  #stop() {
    this.#audio?.pause();
    this.#finishPlay();
    this.position = 0;
    this.queue = { ...this.queue, pos: 0 };
    this.#loadedId = null;
  }

  /** Endless playback is on and the queue has nothing more of its own. */
  #wantsEndless(): boolean {
    if (!this.endless || this.#endless) return false;
    const pool = this.#pool;
    return runsOut(this.queue, {
      pool: !!pool && (pool.rest === null || pool.rest.length > 0),
      station: this.radio && this.#stationEnded !== this.#station,
    });
  }

  /** Queue a radio station behind the end of the queue, from what played (endless playback).
   * Resolves true once one is queued; the queue turns into it when its first track plays. */
  #continueEndless(): Promise<boolean> {
    if (this.#endless) return Promise.resolve(true);
    if (this.#endlessFetch) return this.#endlessFetch;
    const next = this.#wantsEndless() ? endlessStation(this.source, this.current) : null;
    if (!next) return Promise.resolve(false);
    const station = this.#station;
    const fetch = (async () => {
      try {
        const exclude = this.queue.tracks.slice(-RADIO_EXCLUDE).map((t) => t.id);
        const more = await get<Track[]>(next.url, { limit: RADIO_BATCH, exclude });
        if (station !== this.#station) return false; // something else plays by now
        const have = new Set(this.queue.tracks.map((t) => t.id));
        const fresh = more.filter((t) => !have.has(t.id));
        if (!fresh.length) return false;
        this.#pool = null; // it had nothing more anyway
        this.#endless = { from: this.queue.tracks.length, source: next.source };
        this.queue = Q.append(this.queue, fresh);
        this.#scheduleSave();
        return true;
      } catch {
        return false; // offline: the queue just ends
      } finally {
        this.#endlessFetch = null;
      }
    })();
    this.#endlessFetch = fetch;
    return fetch;
  }

  /** The first track of a station queued by endless playback plays: the queue is that station now. */
  #enterEndless() {
    const e = this.#endless;
    const idx = this.queue.order[this.queue.pos];
    if (!e || idx === undefined || idx < e.from) return;
    this.#endless = null;
    this.#station++;
    this.radio = true;
    this.source = e.source;
  }

  async #fetchTracks(ids: number[]): Promise<Track[]> {
    return ids.length ? get<Track[]>("/tracks/by-ids", { ids }) : [];
  }

  /** The pool's ids, fetched again after a reload. */
  async #poolIds(): Promise<number[] | null> {
    const pool = this.#pool;
    if (!pool) return null;
    if (!pool.ids) {
      const ids = await get<number[]>("/tracks/ids", pool.query);
      if (pool !== this.#pool) return null;
      pool.ids = ids;
    }
    return pool.ids;
  }

  /** What is left of the pool after the first `upTo` queue entries, in the order the shuffle
   * mode says: shuffled without those, or in list order after the last of them. */
  #poolRest(ids: number[], upTo: number): number[] {
    const q = this.queue;
    const queued = q.order.slice(0, upTo).map((i) => q.tracks[i].id);
    if (q.shuffle) {
      const skip = new Set(queued);
      return Q.shuffled(ids.filter((id) => !skip.has(id)));
    }
    // The last track that belongs to the pool: anything queued by hand may not.
    let last = -1;
    for (let i = queued.length - 1; i >= 0 && last < 0; i--) last = ids.indexOf(queued[i]);
    return ids.slice(last + 1);
  }

  /** Shuffle switched on or off while a pool plays: the tracks after the current one follow the
   * new mode across the whole pool (shuffling just the loaded ones would only mix those). */
  async #reorderPool() {
    const station = this.#station;
    const pool = this.#pool;
    const shuffle = this.queue.shuffle;
    try {
      const ids = await this.#poolIds();
      const cur = this.current;
      if (!ids || !cur || !pool) return;
      const rest = this.#poolRest(ids, this.queue.pos + 1);
      const tracks = await this.#fetchTracks(rest.splice(0, POOL_BATCH));
      if (station !== this.#station || pool !== this.#pool || shuffle !== this.queue.shuffle || cur !== this.current) return;
      this.#clearSpare();
      this.queue = Q.replaceUpcoming(this.queue, tracks);
      pool.rest = rest;
      this.#scheduleSave();
    } catch {
      /* offline: the loaded tracks keep their order */
    }
  }

  /** Shortly before the queue runs out, add the pool's next tracks; with repeat all, start over. */
  #refillPool(now = false): Promise<void> {
    const pool = this.#pool;
    if (!pool) return Promise.resolve();
    if (this.#poolFill?.pool === pool) return this.#poolFill.done;
    if (!now && this.queue.order.length - this.queue.pos - 1 > POOL_REFILL_AT) return Promise.resolve();
    const done = this.#fillFrom(pool).finally(() => {
      if (this.#poolFill?.pool === pool) this.#poolFill = null;
    });
    this.#poolFill = { pool, done };
    return done;
  }

  async #fillFrom(pool: Pool) {
    let rest: number[] | null = null;
    let batch: number[] = [];
    try {
      const ids = await this.#poolIds();
      if (!ids || pool !== this.#pool) return;
      let left = pool.rest ?? this.#poolRest(ids, this.queue.order.length);
      if (!left.length && this.queue.repeat === "all") left = this.queue.shuffle ? Q.shuffled(ids) : ids.slice();
      pool.rest = rest = left;
      batch = left.splice(0, POOL_BATCH);
      const tracks = await this.#fetchTracks(batch);
      if (pool !== this.#pool || rest !== pool.rest) return; // reordered meanwhile
      this.queue = Q.trimHistory(Q.append(this.queue, tracks), POOL_HISTORY);
      this.#scheduleSave();
    } catch {
      rest?.unshift(...batch); // offline: the next track change tries again
    }
  }

  /** Shortly before a radio station runs out, add its next tracks (none it already had). */
  async #refillRadio() {
    const ref = this.radio ? this.source?.ref?.match(/^radio:(track|album|artist):(\d+)$/) : null;
    const station = this.#station;
    if (!ref || this.#refilling || this.#stationEnded === station) return;
    if (this.queue.order.length - this.queue.pos - 1 > RADIO_REFILL_AT) return;
    this.#refilling = true;
    try {
      const exclude = this.queue.tracks.slice(-RADIO_EXCLUDE).map((t) => t.id);
      const more = await get<Track[]>(`/${ref[1]}s/${ref[2]}/radio`, { limit: RADIO_BATCH, exclude });
      if (station !== this.#station) return; // something else plays by now
      const have = new Set(this.queue.tracks.map((t) => t.id));
      const fresh = more.filter((t) => !have.has(t.id));
      if (!fresh.length) {
        this.#stationEnded = station;
        return;
      }
      this.queue = Q.append(this.queue, fresh);
      this.#scheduleSave();
    } catch {
      /* offline: the next track change tries again */
    } finally {
      this.#refilling = false;
    }
  }

  #load(autoplay: boolean, startAt = 0, forceTranscode = false, fadeMs = 0) {
    const track = this.current;
    if (!this.#audio || !track) return;
    // Offline with downloads (offlineSource.ts): a track not downloaded has no file to play, the
    // next one that has goes on instead of the player stopping there.
    if (!playableHere(track.id)) {
      // Not past the end, and not round and round when nothing of the queue is downloaded (repeat).
      // Without a message per track: only the end says so, once.
      const any = this.queue.tracks.some((x) => streamUrl(x.id, "raw"));
      if (any && Q.next(this.queue, false)) queueMicrotask(() => this.#advance(false));
      else {
        this.error = t("Keine heruntergeladenen Titel mehr in der Warteschlange");
        this.#stopAfterError();
      }
      return;
    }
    this.#endFade();
    this.#enterEndless();
    this.#refillRadio();
    this.#refillPool();
    if (startAt === 0 && !forceTranscode && this.#swapIn(track, autoplay, fadeMs)) return;
    this.#clearSpare();
    const a = this.#audio;
    if (this.#loadedId !== track.id) {
      this.#fallbackTried = false;
      this.#finishPlay();
    } else if (startAt === 0) {
      this.#finishPlay(); // replaying the same track (repeat one) counts again
    }
    this.#lastPos = null;
    const choice = forceTranscode ? chooseSource({ codec: null, bitrate: null }, "auto", this.#canPlay) : this.#choose(track);
    this.#format = choice.format;
    this.#loadedId = track.id;
    this.#loadedFile = this.#hasFile(track.id);
    this.error = null;
    this.buffering = autoplay;
    if (APP && this.#native) {
      this.#native.load(track, choice, startAt, autoplay);
      this.#scheduleSave();
      return;
    }
    if (choice.format === "raw") {
      this.#offset = 0;
      a.src = streamUrl(track.id, "raw");
      if (startAt > 0) a.addEventListener("loadedmetadata", () => (a.currentTime = startAt), { once: true });
    } else {
      this.#offset = startAt;
      a.src = streamUrl(track.id, choice.format, choice.kbps, startAt);
    }
    this.position = startAt;
    this.duration = track.duration_ms / 1000;
    this.#updateMetadata(track);
    this.#applyVolume();
    if (autoplay) a.play().catch((e) => this.#playFailed(e));
    this.#scheduleSave();
  }

  /** Start loading the next track into the spare element, shortly before this one ends. */
  #maybePreload() {
    if (APP && this.#native) {
      // The service has the tracks ahead; a pool or endless playback that runs out fetches more,
      // and the next save hands them over (NativeHooks.sync).
      if (this.duration && this.duration - this.position <= PRELOAD_BEFORE_END_S && !Q.next(this.queue, true)) {
        void this.#refillPool();
        void this.#continueEndless();
      }
      return;
    }
    if (this.#spareId !== null || this.#fade || !this.#spare || !this.duration || !this.playing) return;
    if (this.duration - this.position > PRELOAD_BEFORE_END_S + this.crossfade) return;
    const nextQ = Q.next(this.queue, true);
    const next = nextQ ? Q.current(nextQ) : null;
    if (!next) void this.#refillPool(); // an earlier refill failed: try again before the track ends
    if (!next) void this.#continueEndless(); // the next timeupdate preloads the station's first track
    if (!next || next.id === this.current?.id) return; // repeat-one restarts the same element
    const choice = this.#choose(next);
    this.#spare.src = choice.format === "raw" ? streamUrl(next.id, "raw") : streamUrl(next.id, choice.format, choice.kbps);
    this.#spare.load();
    this.#spareId = next.id;
    this.#spareTrack = next;
    this.#spareFormat = choice.format;
    this.#applyVolume();
  }

  /** With crossfade on, start the preloaded next track that many seconds before this one ends. */
  #maybeCrossfade() {
    if (!this.crossfade || this.#fade || this.#spareId === null || !this.playing || !this.duration) return;
    const left = this.duration - this.position;
    if (left > this.crossfade || left <= 0.3) return;
    const next = this.#spareTrack;
    // A very short track never fades for more than half its length.
    const ms = Math.min(left, this.crossfade, (next?.duration_ms ?? 0) / 2000) * 1000;
    if (ms < 300) return;
    this.#maybeReport(true);
    this.#advance(true, ms);
  }

  /** Stop the track fading out, e.g. on pause, skip or seek. */
  #endFade() {
    const f = this.#fade;
    if (!f) return;
    clearInterval(f.timer);
    this.#fade = null;
    f.el.pause();
    f.el.removeAttribute("src");
    f.el.load();
    this.#applyVolume();
  }

  #clearSpare() {
    if (this.#spare && this.#spareId !== null) {
      this.#spare.removeAttribute("src");
      this.#spare.load();
    }
    this.#spareId = null;
    this.#spareTrack = null;
  }

  /** If `track` is already buffered in the spare element, make that the playing one. */
  #swapIn(track: Track, autoplay: boolean, fadeMs = 0): boolean {
    const next = this.#spare;
    const old = this.#audio;
    if (!next || !old || this.#spareId !== track.id) return false;
    const oldTrack = this.#loadedId !== null ? (this.queue.tracks.find((t) => t.id === this.#loadedId) ?? null) : null;
    this.#audio = next;
    this.#spare = old;
    this.#spareId = null;
    this.#spareTrack = null;
    this.#format = this.#spareFormat;
    this.#offset = 0;
    this.#loadedId = track.id;
    this.#fallbackTried = false;
    this.#finishPlay();
    this.error = null;
    if (fadeMs > 0 && autoplay) {
      // The old track plays on (its events are ignored now) while the volumes cross over.
      const start = performance.now();
      const timer = setInterval(() => {
        const f = this.#fade;
        if (!f) return;
        f.t = Math.min(1, (performance.now() - f.start) / f.ms);
        if (f.t >= 1) this.#endFade();
        else this.#applyVolume();
      }, FADE_STEP_MS);
      this.#fade = { el: old, track: oldTrack, start, ms: fadeMs, t: 0, timer };
    } else {
      old.pause();
      old.removeAttribute("src");
      old.load();
    }
    this.#applyVolume();
    this.position = 0;
    this.duration = track.duration_ms / 1000;
    this.#updateMetadata(track);
    if (autoplay) next.play().catch((e) => this.#playFailed(e));
    else this.playing = false;
    this.#scheduleSave();
    return true;
  }

  /** Skipping a radio track early tells the server it does not fit stations like this one. */
  #reportSkip() {
    const station = this.radio ? this.source?.ref?.match(/^radio:((?:track|album|artist):\d+)$/)?.[1] : null;
    const t = this.current;
    if (!station || !t || this.position >= RADIO_SKIP_BEFORE_S) return;
    post("/radio/skips", { track_id: t.id, station }).catch(() => {
      /* offline: best effort */
    });
  }

  /** Add the time since the last timeupdate, if it really sounded (see listenedStep). */
  #measure() {
    const now = performance.now();
    if (this.#lastPos !== null && this.playing) this.#listened += listenedStep(this.#lastPos, this.position, this.#lastClock, now);
    this.#lastPos = this.position;
    this.#lastClock = now;
  }

  #maybeReport(finished = false) {
    const t = this.current;
    if (this.#reported || !t) return;
    if (!finished) {
      const half = t.duration_ms > 0 ? (t.duration_ms / 1000) * 0.5 : SCROBBLE_AFTER_S;
      if (!this.playing || this.#listened < Math.min(SCROBBLE_AFTER_S, half)) return;
    }
    this.#reported = true;
    // Played from the automatic downloads: the weekly exchange replaces it first.
    if (import.meta.env.VITE_AUDIUM_APP === "1") void import("./autoDownloads").then((a) => a.markHeard(t.id)).catch(() => {});
    this.#playId = post<{ id: number }>("/history", {
      track_id: t.id,
      played_ms: Math.round(this.position * 1000),
      listened_ms: Math.round(this.#listened * 1000),
      context: this.source?.ref ?? null,
    })
      .then((r) => r.id)
      .catch(() => null); // offline or logged out: history is best effort
  }

  /** Tell the server how long the reported play really sounded so far (keepalive: also while
   * the tab closes). The server keeps the largest value, so sending it again does no harm. */
  #sendListened() {
    const req = this.#playId;
    if (!req) return;
    const listened_ms = Math.round(this.#listened * 1000);
    void req.then((id) => {
      if (id === null) return;
      // A play begun offline (offlinePlays.ts, negative ids) stays the device's, also once the
      // server is back: its final time goes with it when it is reported.
      if (import.meta.env.VITE_AUDIUM_APP === "1" && id < 0) {
        void import("./offlinePlays").then((o) => o.keepListened(id, listened_ms));
        return;
      }
      request("POST", `/history/${id}/listened`, { body: { listened_ms }, keepalive: true }).catch(() => {
        /* best effort */
      });
    });
  }

  /** The current play is over (next track, skip, stop): send its final time and start afresh. */
  #finishPlay() {
    this.#sendListened();
    this.#playId = null;
    this.#reported = false;
    this.#listened = 0;
    this.#lastPos = null;
  }

  #updateDuration() {
    const a = this.#audio;
    const known = (this.current?.duration_ms ?? 0) / 1000;
    // Transcoded streams report a growing or infinite duration; the library knows better.
    this.duration = this.#format === "raw" && a && Number.isFinite(a.duration) ? a.duration : known;
  }

  /** The stream broke off because the server is out of reach: wait for it, then go on at the same
   * place instead of skipping to the next track. */
  #streamBroke() {
    const track = this.current;
    if (!track) return;
    // Downloaded: no need to wait for the server, the file goes on where the stream stopped.
    if (!this.#loadedFile && this.#hasFile(track.id)) {
      this.#resume = null;
      this.#load(this.playing || this.buffering, this.position);
      return;
    }
    // A gap that began on another track (skipped meanwhile): the one that plays now goes on.
    if (this.#resume?.id !== track.id) {
      const tries = this.#resumes?.id === track.id ? this.#resumes.n : 0;
      if (tries >= MAX_RESUMES) {
        this.buffering = false;
        this.error = t("Wiedergabe fehlgeschlagen.");
        return;
      }
      this.#resumes = { id: track.id, at: this.position, n: tries + 1 };
      this.#resume = { id: track.id, at: this.position, play: this.playing || this.buffering };
      linkFailed();
      void whenOnline().then(() => {
        const r = this.#resume;
        this.#resume = null;
        // Another track meanwhile (skipped during the gap): that one plays as it is.
        if (r && this.current?.id === r.id) this.#load(r.play, r.at);
      });
    }
    this.buffering = true;
  }

  /** "ended" well before the track's end: a transcoded stream whose connection broke looks like
   * that. If the server does not answer, it was the network, not the end of the track. */
  #cutShort(): boolean {
    const known = (this.current?.duration_ms ?? 0) / 1000;
    if (!this.current || this.#resume || known - this.position < CUT_SHORT_S) return !!this.#resume;
    const at = this.position;
    void ping().then((ok) => {
      if (!ok) {
        this.position = at;
        this.#streamBroke();
        return;
      }
      this.#maybeReport(true);
      this.#advance(true);
    });
    return true;
  }

  /** The stream to ask for: the original or a conversion. A source without conversions (the
   * device's own files) plays every file as it is. */
  #choose(track: Track): ReturnType<typeof chooseSource> {
    return can("transcode") && !downloadedFile(track.id) ? chooseSource(track, this.quality, this.#canPlay) : { format: "raw" };
  }

  #onError() {
    const a = this.#audio;
    if (!a?.src || !this.current) return;
    // (A file of the downloads has no network to lose.)
    if (!this.#loadedFile && (a.error?.code === MediaError.MEDIA_ERR_NETWORK || failing())) return this.#streamBroke();
    // The browser claimed it could play the original but cannot decode it: transcode instead.
    if (this.#format === "raw" && !this.#fallbackTried && can("transcode")) {
      this.#fallbackTried = true;
      this.#load(true, this.position, true);
      return;
    }
    this.error = t("Dieser Titel kann nicht abgespielt werden.");
    this.#stopAfterError();
  }

  #playFailed(e: unknown) {
    this.buffering = false;
    // Autoplay without a user gesture is blocked by browsers; just wait for a click.
    if ((e as DOMException)?.name === "NotAllowedError") this.blocked = true;
    if ((e as DOMException)?.name !== "NotAllowedError" && (e as DOMException)?.name !== "AbortError") {
      this.error = t("Wiedergabe fehlgeschlagen.");
      this.#stopAfterError();
    }
  }

  /** A track that cannot play stays where it is, paused: the element had already fired "play",
   * so without this the player kept saying it plays. The queue does not move on by itself. */
  #stopAfterError() {
    this.buffering = false;
    this.#audio?.pause();
    this.playing = false;
  }

  // --- covers ------------------------------------------------------------------------------

  /** An admin set or removed an album's cover: the queued tracks of that album take it on at
   * once, the playing one included. They are changed in place, so the queue stays the same one. */
  async refreshAlbumCover(albumId: number) {
    const album = await get<AlbumDetail>(`/albums/${albumId}`).catch(() => null);
    if (!album) return; // offline: the next time the tracks are loaded they have it
    const covers = new Map(album.tracks.map((t) => [t.id, t.cover]));
    for (const track of this.queue.tracks) {
      if (covers.has(track.id)) track.cover = covers.get(track.id)!;
    }
    if (this.current && covers.has(this.current.id)) this.#updateMetadata(this.current);
    this.#scheduleSave();
  }

  // --- Media Session (lock screen, Bluetooth, media keys) ------------------------------------

  #setupMediaSession() {
    // The service has its own session (notification, lock screen, headphones).
    if ((APP && this.#native) || !("mediaSession" in navigator)) return;
    const ms = navigator.mediaSession;
    const handlers: [MediaSessionAction, MediaSessionActionHandler][] = [
      ["play", () => this.toggle()],
      ["pause", () => this.pause()],
      ["previoustrack", () => this.prev()],
      ["nexttrack", () => this.next()],
      ["seekbackward", (d) => this.seek(this.position - (d.seekOffset ?? 10))],
      ["seekforward", (d) => this.seek(this.position + (d.seekOffset ?? 10))],
      ["seekto", (d) => d.seekTime !== undefined && this.seek(d.seekTime)],
      ["stop", () => this.pause()],
    ];
    for (const [action, handler] of handlers) {
      try {
        ms.setActionHandler(action, handler);
      } catch {
        /* action not supported by this browser */
      }
    }
  }

  #updateMetadata(track: Track) {
    if ((APP && this.#native) || !("mediaSession" in navigator)) return;
    const art = (size: 256 | 600) => {
      const url = coverUrl(track.cover, size);
      return url ? [{ src: new URL(url, window.location.href).href, sizes: `${size}x${size}`, type: "image/webp" }] : [];
    };
    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.title,
      artist: track.artist,
      album: track.album,
      artwork: [...art(256), ...art(600)],
    });
  }

  #updatePositionState() {
    if ((APP && this.#native) || !("mediaSession" in navigator) || !this.duration) return;
    try {
      navigator.mediaSession.setPositionState({
        duration: this.duration,
        position: Math.min(this.position, this.duration),
        playbackRate: 1,
      });
    } catch {
      /* invalid state while switching tracks */
    }
  }

  // --- the Android playback service (native.ts) -------------------------------------------------

  /** Wires the player to the service (the Android app only; the web build keeps none of it). */
  #setupNative(): NativeHooks | null {
    if (!APP) return null;
    const el = new NativeAudio();
    this.#audio = this.#wire(el as unknown as HTMLAudioElement);
    // What the service got last: the ids ahead and the track they follow. Repeat one is the
    // service's own mode (so "next" in the notification still moves on), not copies of the track.
    let sent = "";
    let sentShuffle: boolean | null = null;
    const ahead = () => {
      const q = this.queue;
      const tracks = aheadOf(q.repeat === "one" ? { ...q, repeat: "off" } : q);
      // The track before stays in the service too: its "previous" (Bluetooth, notification) only
      // goes back as far as the service has tracks, else it restarts the current one.
      const before = q.pos > 0 ? Q.current(Q.prev(q)) : null;
      // The source in the key: offline and back the same ids get other URLs (files, the server's).
      return {
        tracks,
        before,
        key: `${activeSource().kind}:${downloaded.rev}:${before?.id}/${before?.cover}:${this.current?.id}:${q.repeat === "one"}:${tracks.map((t) => `${t.id}/${t.cover}`).join()}`,
      };
    };
    const toNative = (track: Track, url?: string): NativeTrack => {
      const choice = this.#choose(track);
      return {
        id: track.id,
        url: url ?? (choice.format === "raw" ? streamUrl(track.id, "raw") : streamUrl(track.id, choice.format, choice.kbps)),
        title: track.title,
        artist: track.artist,
        album: track.album,
        art: nativeCoverUrl(track.cover), // in the app an absolute URL, or a file of the downloads offline
        durationMs: track.duration_ms,
      };
    };
    /** The track the service plays now, taken on as the player's own without loading it again. */
    const take = (track: Track, position: number, duration: number) => {
      this.#format = this.#choose(track).format;
      this.#offset = 0;
      this.#loadedId = track.id;
      this.position = position;
      this.duration = duration;
    };

    // The service moved on to track `id` by itself (`auto`) or through the notification: the
    // queue follows, as if the player had moved on itself. The service then gets the tracks
    // ahead anew with the next save (sync), so it never runs out.
    el.addEventListener("advanced", (e) => {
      const { id, auto } = (e as CustomEvent<{ id: number; auto: boolean }>).detail;
      const nextQ = followNative(this.queue, id, auto);
      if (!nextQ) return;
      // A converted stream whose connection closed looks like its end (see #cutShort): it does
      // not count as played through.
      const cut = auto && this.#format !== "raw" && this.duration - this.position > CUT_SHORT_S;
      if (auto) this.#maybeReport(!cut);
      else this.#reportSkip();
      this.queue = nextQ;
      const track = this.current;
      if (!track) return;
      this.#enterEndless();
      this.#refillRadio();
      this.#refillPool();
      this.#finishPlay();
      this.#fallbackTried = false;
      this.error = null;
      take(track, 0, track.duration_ms / 1000);
      this.#applyVolume();
      this.#scheduleSave();
    });

    // A widget replaced the queue in the service while the app ran: no "advanced" event comes for
    // that, but every other event names the track. One that is not in the queue is the service's.
    let adopting = false;
    el.addEventListener("servicetrack", (e) => {
      const { id } = (e as CustomEvent<{ id: number }>).detail;
      if (!this.queue.tracks.some((t) => t.id === id)) void hooks.adopt();
    });

    const hooks: NativeHooks = {
      load: (track, choice, startAt, autoplay) => {
        const url = choice.format === "raw" ? streamUrl(track.id, "raw") : streamUrl(track.id, choice.format, choice.kbps, startAt);
        this.#offset = choice.format === "raw" ? 0 : startAt;
        const next = ahead();
        const prev = next.before;
        sent = next.key;
        const list = [...(prev ? [toNative(prev)] : []), toNative(track, url), ...next.tracks.map((t) => toNative(t)).filter((t) => t.url)];
        this.position = startAt;
        this.duration = track.duration_ms / 1000;
        this.#applyVolume();
        el.open(list, prev ? 1 : 0, startAt - this.#offset, autoplay, this.queue.repeat === "one");
      },
      // The track changed or the queue ahead did (added, removed, shuffled, refilled, repeat):
      // the service gets it anew, unless it moved on meanwhile (then the next sync does).
      sync: () => {
        if (sentShuffle !== this.shufflePref) native.setPrefs((sentShuffle = this.shufflePref));
        const cur = this.current;
        if (!cur || this.#loadedId !== cur.id) return;
        const next = ahead();
        if (next.key === sent) return;
        sent = next.key;
        // Offline, only what is downloaded has a file; the service plays on with those.
        const upcoming = next.tracks.map((t) => toNative(t)).filter((t) => t.url);
        const before = next.before ? toNative(next.before) : null;
        native.setUpcoming(cur.id, before?.url ? before : null, upcoming, this.queue.repeat === "one");
      },
      // The app started (again) while the service still has a track: carry on with that one,
      // where it is. A queue the service started without the app (a widget) is taken over too.
      adopt: async () => {
        // Events come every second: one look at the service at a time.
        if (adopting) return;
        adopting = true;
        try {
          await adoptNow();
        } finally {
          adopting = false;
        }
      },
    };
    const adoptNow = async () => {
      const s = await native.state().catch(() => null);
      if (!s || s.id == null) return;
      let q = this.current?.id === s.id ? this.queue : followNative(this.queue, s.id, false);
      if (!q) {
        // In batches: the server gives at most POOL_BATCH tracks by id at a time.
        const batches = [];
        for (let i = 0; i < s.ids.length; i += POOL_BATCH) batches.push(s.ids.slice(i, i + POOL_BATCH));
        const tracks = (await Promise.all(batches.map((ids) => get<Track[]>("/tracks/by-ids", { ids })))
          .then((parts) => parts.flat())
          .catch(() => [])) as Track[];
        const at = tracks.findIndex((t) => t.id === s.id);
        if (at < 0) return;
        q = Q.create(tracks, at, { ...this.queue, shuffle: false });
        this.source = null;
        this.radio = false;
      }
      this.queue = q;
      const track = this.current!;
      take(track, s.positionMs / 1000, s.durationMs > 0 ? s.durationMs / 1000 : track.duration_ms / 1000);
      el.receive({ ...s, type: s.playing ? "play" : "pause" });
      sent = "";
      this.#scheduleSave();
    };
    return hooks;
  }

  // --- persistence (per browser; the server-side play queue comes with phase 3) ---------------

  #scheduleSave() {
    if (this.#saveTimer) return;
    this.#saveTimer = setTimeout(() => {
      this.#saveTimer = null;
      this.#save();
    }, 1000);
  }

  #save() {
    if (APP) this.#native?.sync();
    try {
      const q = this.queue;
      // Keep the stored queue bounded: a window around the current position.
      const from = Math.max(0, q.pos - 100);
      const order = q.order.slice(from, from + MAX_STORED_TRACKS);
      const tracks = order.map((i) => q.tracks[i]);
      const data = {
        tracks,
        // Each track's place in the list it came from: the rows of that list find the playing
        // one by it (playingRow.ts), also after a restart while paused.
        places: order.map((i) => this.#place(i)),
        pos: q.pos - from,
        queuedUntil: Math.max(0, (q.queuedUntil ?? 0) - from),
        shuffle: q.shuffle,
        shufflePref: this.shufflePref,
        repeat: q.repeat,
        radio: this.radio,
        source: this.source,
        pool: this.#pool?.query ?? null,
        position: this.position,
        volume: this.volume,
        muted: this.muted,
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch {
      /* storage full or unavailable (private mode) */
    }
  }

  #restore() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const d = JSON.parse(raw);
      this.volume = typeof d.volume === "number" ? d.volume : this.volume;
      this.muted = !!d.muted;
      // Stored before there was a setting of its own: the queue's mode was the one to keep.
      this.shufflePref = typeof d.shufflePref === "boolean" ? d.shufflePref : !!d.shuffle && !d.radio;
      if (Array.isArray(d.tracks) && d.tracks.length) {
        this.queue = {
          tracks: d.tracks,
          order: d.tracks.map((_: unknown, i: number) => i),
          pos: Math.min(Math.max(0, d.pos | 0), d.tracks.length - 1),
          shuffle: !!d.shuffle,
          repeat: ["off", "all", "one"].includes(d.repeat) ? d.repeat : "off",
          queuedUntil: d.queuedUntil | 0,
        };
        const places = Array.isArray(d.places) && d.places.length === d.tracks.length && d.places.every(Number.isInteger) ? d.places : null;
        this.#restoredPlaces = places && { tracks: this.queue.tracks, at: places };
        this.radio = !!d.radio;
        this.source = d.source && typeof d.source.name === "string" ? d.source : null;
        // The ids come again from the server once they are needed.
        this.#pool = d.pool && typeof d.pool === "object" ? { query: d.pool, ids: null, rest: null } : null;
        this.position = Number(d.position) || 0;
        this.duration = (this.current?.duration_ms ?? 0) / 1000;
      }
    } catch {
      /* ignore broken storage */
    }
  }
}

/** What the player calls on the Android playback service (see Player.#setupNative). */
interface NativeHooks {
  load(track: Track, choice: ReturnType<typeof chooseSource>, startAt: number, autoplay: boolean): void;
  sync(): void;
  adopt(): Promise<void>;
}

/** The player of this device. */
export const localPlayer = new Player();

/** What the remote control can steer on another device (see devices.svelte.ts). */
const REMOTE_KEYS = [
  "queue",
  "playing",
  "buffering",
  "position",
  "duration",
  "volume",
  "muted",
  "error",
  "radio",
  "source",
  "playsFromSource",
  "current",
  "playTracks",
  "playPool",
  "playRadio",
  "playNext",
  "append",
  "enqueue",
  "jump",
  "remove",
  "toggle",
  "next",
  "prev",
  "seek",
  "setVolume",
  "setMuted",
  "toggleShuffle",
  "cycleRepeat",
] as const;
export type Controls = Pick<Player, (typeof REMOTE_KEYS)[number]>;
const remoteKeys = new Set<PropertyKey>(REMOTE_KEYS);

/** While this device steers another one, `remote` stands in for it. */
export const control = $state({ remote: null as Controls | null });

/** What the app shows and operates: this device's player, or while controlling another device
 * that one. Lock screen, media keys and the queue panel's visibility always stay local. */
export const player: Player = new Proxy(localPlayer, {
  get(target, key) {
    const src = control.remote && remoteKeys.has(key) ? control.remote : target;
    const value = Reflect.get(src, key, src);
    return typeof value === "function" ? value.bind(src) : value;
  },
  set(target, key, value) {
    return Reflect.set(target, key, value, target);
  },
});
