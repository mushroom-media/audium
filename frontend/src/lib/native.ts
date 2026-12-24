// The Android app plays through a native service (app/plugin: Media3 with a media session), not
// the WebView's <audio>: Android freezes or ends a WebView that is paused in the background, and
// then play on the headphones or in the notification reached nothing (ticket "Android: nach
// längerer Pause"). The service plays the current track and those after it by itself and resumes
// the saved queue when Android had ended the app. The player (player.svelte.ts) drives it through
// NativeAudio, which looks like an <audio> element to it.
//
// The service also needs the server and the token for itself (they are kept encrypted on the
// device), so a queue resumed hours later is not stuck with an expired media token in its URLs.

/** The Android app (Tauri with the audium plugin). A test at run time; the player's part of it is
 * in the app build only (Player.#setupNative). */
export const nativePlayback =
  import.meta.env.VITE_AUDIUM_APP === "1" &&
  typeof navigator !== "undefined" &&
  /Android/.test(navigator.userAgent) &&
  typeof window !== "undefined" &&
  "__TAURI_INTERNALS__" in window;

/** A track as the service gets it: the stream URL the player chose, and what the notification shows. */
export interface NativeTrack {
  id: number;
  url: string;
  title: string;
  artist: string;
  album: string;
  art: string | null;
  durationMs: number;
}

/** What the service reports (AudiumPlugin.kt): the events of an <audio> element, plus "advanced"
 * when it moved on to another track by itself (`auto`) or through the notification. */
export interface NativeState {
  type: "play" | "pause" | "playing" | "waiting" | "timeupdate" | "durationchange" | "ended" | "error" | "advanced";
  /** Missing without a track: the plugin's JSON object drops a key put as null. */
  id?: number | null;
  index: number;
  positionMs: number;
  durationMs: number;
  playing: boolean;
  auto?: boolean;
  /** network: the connection; source: the server refused the stream (gone, not allowed); decode */
  error?: "network" | "source" | "decode";
}

let core: Promise<typeof import("@tauri-apps/api/core")> | null = null;
// Only reached in the app build (nativePlayback and nativeConnect check the build constant first),
// so the web build leaves the Tauri API out: about 1.4 kB gzip and one chunk less.
const api = () => (core ??= import("@tauri-apps/api/core"));

function call<T = void>(command: string, args?: Record<string, unknown>): Promise<T> {
  return api().then(({ invoke }) => invoke<T>(`plugin:audium|${command}`, args));
}

/** The plugin's events, by name: "state" (the service) and "open" (a widget). */
const receivers = new Map<string, ((payload: never) => void)[]>();
const receive = (event: string, payload: never) => receivers.get(event)?.forEach((fn) => fn(payload));

/** Hears `event` of the plugin. The plugin calls `window.__AUDIUM_NATIVE__` of the page that is
 * loaded now (PageEvents.kt), not Tauri's plugin listeners (`addPluginListener`): Tauri keeps
 * those after the page reloaded, and each event went on to the callbacks of the page that was
 * gone ("Couldn't find callback id" in the console). A page has its own receiver, so a new page
 * starts with none and an old one hears nothing more. */
export function onNative<T>(event: "state" | "open", fn: (payload: T) => void) {
  (window as unknown as { __AUDIUM_NATIVE__: typeof receive }).__AUDIUM_NATIVE__ = receive;
  receivers.set(event, [...(receivers.get(event) ?? []), fn as (payload: never) => void]);
}

/** Errors of a command end up in the player's events; nothing to catch for each call. */
const quiet = (p: Promise<unknown>) => void p.catch(() => {});

/** Logged in to `server` with `token`, or logged out (null): the service forgets the token and
 * its queue. On its own, not in `native`: api.ts calls it in every build, and the rest of this
 * file is left out of the web build. */
export const nativeConnect = (server: string | null, token: string | null) => {
  if (import.meta.env.VITE_AUDIUM_APP === "1") quiet(call("connect", { server, token }));
};

export const native = {
  load: (tracks: NativeTrack[], index: number, positionMs: number, play: boolean, repeatOne: boolean) =>
    quiet(call("load", { tracks, index, positionMs: Math.round(positionMs), play, repeatOne })),
  /** What follows `current` and the one track before it (null: none); the service ignores it once
   * it plays another track. */
  setUpcoming: (current: number, previous: NativeTrack | null, tracks: NativeTrack[], repeatOne: boolean) =>
    quiet(call("set_upcoming", { current, previous, tracks, repeatOne })),
  play: () => call("play"),
  pause: () => quiet(call("pause")),
  seek: (positionMs: number) => quiet(call("seek", { positionMs: Math.round(positionMs) })),
  setVolume: (volume: number) => quiet(call("set_volume", { volume })),
  stop: () => quiet(call("stop")),
  state: () => call<NativeState & { ids: number[] }>("state"),
  /** The equalizer (equalizer.ts): the service applies it in its playback and keeps it. */
  setEqualizer: (on: boolean, gains: number[]) => quiet(call("set_equalizer", { on, gains })),
  /** Shuffle as the app has it, for the playlist widget. */
  setPrefs: (shuffle: boolean) => quiet(call("set_prefs", { shuffle })),
  /** The phone's own name (its Bluetooth name), or null when the system gives none. */
  deviceName: () => call<{ name?: string | null }>("device_name").then((r) => r.name ?? null),
  listen: (fn: (s: NativeState) => void) => onNative("state", fn),
  /** The device's library changed (a playlist, a cover, the folders, a scan): the widgets that play
   * from the device draw again from the extract the app keeps for them (widgets.rs). */
  localChanged: () => quiet(call("local_changed")),
  /** The built-in cover designs for the widgets, kept on the device (presetCovers.ts). */
  presetCovers: {
    version: () => call<{ version?: string | null }>("preset_covers_version").then((r) => r.version ?? null),
    save: (version: string, images: string[]) => call("set_preset_covers", { version, images }),
  },
};

/** A home screen widget opened the app at a place ("/albums/5") or at the player ("nowPlaying"):
 * once at the start, and whenever one is tapped while the app runs. */
export function followWidgets(go: (path: string) => void) {
  call<{ path: string | null }>("take_open")
    .then((r) => r.path && go(r.path))
    .catch(() => {});
  onNative("open", (e: { path: string }) => go(e.path));
}

/** The service as the player's <audio> element: the same properties, methods and events, so the
 * player keeps its logic. `open` replaces setting `src` and play(): it hands over the queue ahead. */
export class NativeAudio extends EventTarget {
  preload = "auto";
  paused = true;
  duration = NaN;
  error: { code: number } | null = null;
  #src = "";
  #time = 0;
  #volume = 1;
  #muted = false;

  constructor() {
    super();
    native.listen((s) => this.receive(s));
  }

  get src() {
    return this.#src;
  }
  set src(v: string) {
    this.#src = v;
  }
  get currentTime() {
    return this.#time;
  }
  set currentTime(s: number) {
    this.#time = s;
    native.seek(s * 1000);
    this.dispatchEvent(new Event("seeking"));
  }
  get volume() {
    return this.#volume;
  }
  set volume(v: number) {
    if (v === this.#volume) return;
    this.#volume = v;
    native.setVolume(this.#muted ? 0 : v);
  }
  get muted() {
    return this.#muted;
  }
  set muted(m: boolean) {
    if (m === this.#muted) return;
    this.#muted = m;
    native.setVolume(m ? 0 : this.#volume);
  }

  /** Plays `tracks[index]` from `startAt` seconds (or waits paused there); the others follow. */
  open(tracks: NativeTrack[], index: number, startAt: number, play: boolean, repeatOne = false) {
    this.#src = tracks[index]?.url ?? "";
    this.#time = startAt;
    this.error = null;
    this.paused = !play;
    this.duration = NaN;
    native.load(tracks, index, startAt * 1000, play, repeatOne);
  }

  play(): Promise<void> {
    this.paused = false;
    this.error = null;
    return native.play();
  }
  pause() {
    this.paused = true;
    native.pause();
  }
  load() {}
  removeAttribute(name: string) {
    if (name !== "src") return;
    this.#src = "";
    native.stop();
  }

  /** An event of the service, passed on as the element's event. */
  receive(s: NativeState) {
    this.#time = s.positionMs / 1000;
    if (s.durationMs > 0) this.duration = s.durationMs / 1000;
    if (s.type === "play" || s.type === "playing") this.paused = false;
    if (s.type === "pause") this.paused = true;
    // MediaError: MEDIA_ERR_NETWORK 2, _DECODE 3, _SRC_NOT_SUPPORTED 4 (as <audio> reports a 404).
    if (s.type === "error") this.error = { code: { network: 2, decode: 3, source: 4 }[s.error ?? "network"] };
    // Which track the service plays, with every event: a queue the service got from elsewhere (a
    // widget) comes with no "advanced" event, so the player checks it against its own.
    if (s.id != null && s.type !== "advanced") this.dispatchEvent(new CustomEvent("servicetrack", { detail: { id: s.id } }));
    if (s.type === "advanced") {
      this.dispatchEvent(new CustomEvent("advanced", { detail: { id: s.id, auto: !!s.auto } }));
      return;
    }
    this.dispatchEvent(new Event(s.type));
  }
}
