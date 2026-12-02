import { describe, expect, it } from "vitest";
import { installNativeMediaSession, NativeMediaSession, type NativeMessage } from "./nativeMedia";

function session() {
  const sent: NativeMessage[] = [];
  let now = 0;
  const s = new NativeMediaSession((m) => sent.push(m), () => now);
  return { s, sent, tick: (seconds: number) => (now += seconds * 1000) };
}

const metadata = (title: string) =>
  ({
    title,
    artist: "Artist",
    album: "Album",
    artwork: [
      { src: "http://server/cover/256", sizes: "256x256" },
      { src: "http://server/cover/600", sizes: "600x600" },
    ],
  }) as unknown as MediaMetadata;

describe("NativeMediaSession", () => {
  it("hands a new track to the app with its largest cover", () => {
    const { s, sent } = session();
    s.metadata = metadata("Song");
    expect(sent).toEqual([
      { kind: "metadata", title: "Song", artist: "Artist", album: "Album", artwork: "http://server/cover/600" },
    ]);
  });

  it("reports playing and paused once each, not on every repeat", () => {
    const { s, sent } = session();
    s.playbackState = "playing";
    s.playbackState = "playing";
    s.playbackState = "paused";
    expect(sent).toEqual([
      { kind: "state", state: "playing" },
      { kind: "state", state: "paused" },
    ]);
  });

  it("sends the position only when Android's own progress would be off", () => {
    const { s, sent, tick } = session();
    s.playbackState = "playing";
    sent.length = 0;
    s.setPositionState({ duration: 200, position: 10 });
    tick(4);
    s.setPositionState({ duration: 200, position: 14.2 }); // as Android expects: nothing to send
    tick(1);
    s.setPositionState({ duration: 200, position: 80 }); // a seek
    expect(sent).toEqual([
      { kind: "position", duration: 200, position: 10 },
      { kind: "position", duration: 200, position: 80 },
    ]);
  });

  it("sends the position again after a pause, because the bar stops there", () => {
    const { s, sent, tick } = session();
    s.playbackState = "playing";
    s.setPositionState({ duration: 200, position: 10 });
    s.playbackState = "paused";
    tick(30);
    s.setPositionState({ duration: 200, position: 10 });
    expect(sent.filter((m) => m.kind === "position")).toHaveLength(2);
  });

  it("ignores positions without a known duration", () => {
    const { s, sent } = session();
    s.setPositionState({ duration: NaN, position: 3 });
    s.setPositionState(undefined);
    expect(sent).toEqual([]);
  });

  it("passes buttons to the player's handlers, with the time for seekto", () => {
    const { s } = session();
    const calls: MediaSessionActionDetails[] = [];
    s.setActionHandler("nexttrack", (d) => calls.push(d));
    s.setActionHandler("seekto", (d) => calls.push(d));
    expect(s.dispatch("nexttrack")).toBe(true);
    expect(s.dispatch("seekto", 42)).toBe(true);
    expect(s.dispatch("pause")).toBe(false);
    s.setActionHandler("nexttrack", null);
    expect(s.dispatch("nexttrack")).toBe(false);
    expect(calls).toEqual([{ action: "nexttrack" }, { action: "seekto", seekTime: 42 }]);
  });
});

describe("installNativeMediaSession", () => {
  it("does nothing outside the Android app", () => {
    const win = { navigator: {} } as unknown as Window;
    expect(installNativeMediaSession(win)).toBeNull();
    expect("mediaSession" in win.navigator).toBe(false);
  });

  it("replaces navigator.mediaSession and wires both directions of the bridge", () => {
    const messages: string[] = [];
    const win = { navigator: {}, audiumAndroid: { update: (m: string) => messages.push(m) } } as unknown as Window & {
      __audiumMediaAction: (action: string) => boolean;
    };
    const s = installNativeMediaSession(win);
    expect(win.navigator.mediaSession).toBe(s);

    win.navigator.mediaSession.playbackState = "playing";
    expect(messages.map((m) => JSON.parse(m))).toEqual([{ kind: "state", state: "playing" }]);

    let paused = false;
    win.navigator.mediaSession.setActionHandler("pause", () => (paused = true));
    expect(win.__audiumMediaAction("pause")).toBe(true);
    expect(paused).toBe(true);
  });

  it("brings MediaMetadata along where the WebView has none, so the player can make one", () => {
    const messages: string[] = [];
    const win = { navigator: {}, audiumAndroid: { update: (m: string) => messages.push(m) } } as unknown as Window & {
      MediaMetadata: typeof MediaMetadata;
    };
    installNativeMediaSession(win);
    const metadata = new win.MediaMetadata({
      title: "Song",
      artist: "Artist",
      artwork: [{ src: "http://server/cover/256", sizes: "256x256" }],
    });
    win.navigator.mediaSession.metadata = metadata;
    expect(JSON.parse(messages[0])).toEqual({
      kind: "metadata",
      title: "Song",
      artist: "Artist",
      album: "",
      artwork: "http://server/cover/256",
    });
  });

  it("keeps the browser's own MediaMetadata where there is one", () => {
    class Own {}
    const win = { navigator: {}, MediaMetadata: Own, audiumAndroid: { update: () => {} } } as unknown as Window & {
      MediaMetadata: unknown;
    };
    installNativeMediaSession(win);
    expect(win.MediaMetadata).toBe(Own);
  });
});
