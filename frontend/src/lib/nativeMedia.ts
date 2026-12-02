// Android app: the WebView knows navigator.mediaSession, but shows nothing for it: no notification,
// no lock screen controls, no headset buttons. The app's MainActivity puts a bridge into the page
// (window.audiumAndroid) before it loads; this module puts a MediaSession of its own in place of
// the WebView's that hands what the player says to that bridge. The native side shows it with a
// MediaSession and a notification (app/src-tauri/gen/android, NowPlaying.kt) and sends the buttons
// back through window.__audiumMediaAction. The player keeps one way of talking to the system
// (player.svelte.ts, #setupMediaSession), the same as in browsers.

export interface AndroidMediaBridge {
  update(message: string): void;
}

export type NativeMessage =
  | { kind: "metadata"; title: string; artist: string; album: string; artwork: string | null }
  | { kind: "position"; duration: number; position: number }
  | { kind: "state"; state: MediaSessionPlaybackState };

type Handlers = Partial<Record<MediaSessionAction, MediaSessionActionHandler>>;

/** Android moves the progress bar on by itself; a new position only goes over when it is off by
 * more than this, so the bridge is not called four times a second. */
const POSITION_TOLERANCE_S = 1.5;

/** The parts of the MediaSession API the player uses. */
export class NativeMediaSession {
  #metadata: MediaMetadata | null = null;
  #state: MediaSessionPlaybackState = "none";
  #handlers: Handlers = {};
  #sent: { duration: number; position: number; at: number; playing: boolean } | null = null;

  constructor(
    private readonly send: (message: NativeMessage) => void,
    private readonly now: () => number = () => Date.now(),
  ) {}

  get metadata(): MediaMetadata | null {
    return this.#metadata;
  }

  set metadata(value: MediaMetadata | null) {
    this.#metadata = value;
    if (!value) return;
    this.#sent = null; // a new track: its position always goes over
    this.send({
      kind: "metadata",
      title: value.title,
      artist: value.artist,
      album: value.album,
      artwork: largestArtwork(value.artwork),
    });
  }

  get playbackState(): MediaSessionPlaybackState {
    return this.#state;
  }

  set playbackState(value: MediaSessionPlaybackState) {
    if (value === this.#state) return;
    this.#state = value;
    this.send({ kind: "state", state: value });
  }

  setActionHandler(action: MediaSessionAction, handler: MediaSessionActionHandler | null): void {
    if (handler) this.#handlers[action] = handler;
    else delete this.#handlers[action];
  }

  setPositionState(state?: MediaPositionState): void {
    const duration = state?.duration;
    if (!duration || !Number.isFinite(duration)) return;
    const position = Math.min(Math.max(state?.position ?? 0, 0), duration);
    const playing = this.#state === "playing";
    const at = this.now();
    const last = this.#sent;
    if (last && last.duration === duration && last.playing === playing) {
      const expected = last.position + (last.playing ? (at - last.at) / 1000 : 0);
      if (Math.abs(position - expected) <= POSITION_TOLERANCE_S) return;
    }
    this.#sent = { duration, position, at, playing };
    this.send({ kind: "position", duration, position });
  }

  /** A button of the notification, the lock screen or a headset. False if the player has no
   * handler for it (yet). */
  dispatch(action: string, seekTime?: number): boolean {
    const handler = this.#handlers[action as MediaSessionAction];
    if (!handler) return false;
    const details: MediaSessionActionDetails = { action: action as MediaSessionAction };
    if (seekTime !== undefined) details.seekTime = seekTime;
    handler(details);
    return true;
  }
}

/** MediaMetadata for where the browser has none: it only has to carry the values. */
class PlainMediaMetadata {
  title: string;
  artist: string;
  album: string;
  artwork: readonly MediaImage[];

  constructor(init: MediaMetadataInit = {}) {
    this.title = init.title ?? "";
    this.artist = init.artist ?? "";
    this.album = init.album ?? "";
    this.artwork = init.artwork ?? [];
  }
}

function largestArtwork(artwork: readonly MediaImage[] | undefined): string | null {
  const width = (image: MediaImage) => Number(image.sizes?.split("x")[0]) || 0;
  const largest = [...(artwork ?? [])].sort((a, b) => width(b) - width(a))[0];
  return largest?.src ?? null;
}

type BridgedWindow = Window & {
  audiumAndroid?: AndroidMediaBridge;
  __audiumMediaAction?: (action: string, seekTime?: number) => boolean;
};

/** Puts the bridged MediaSession in place, if the page runs in the Android app. Before the
 * player starts: it sets up its handlers once (player.init). */
export function installNativeMediaSession(win: Window = window): NativeMediaSession | null {
  const w = win as BridgedWindow;
  const bridge = w.audiumAndroid;
  if (!bridge) return null;
  const session = new NativeMediaSession((message) => bridge.update(JSON.stringify(message)));
  Object.defineProperty(w.navigator, "mediaSession", { value: session, configurable: true });
  // Android's WebView has navigator.mediaSession but no MediaMetadata: the player's
  // `new MediaMetadata(...)` would throw and break off playing the track.
  if (!("MediaMetadata" in w)) {
    Object.defineProperty(w, "MediaMetadata", { value: PlainMediaMetadata, configurable: true, writable: true });
  }
  w.__audiumMediaAction = (action, seekTime) => session.dispatch(action, seekTime);
  return session;
}
