// Where the music comes from (product decision of 2026-11-03): an audium server with all its
// features, or this device's own music (app/README.md, "local music"), later more. The pages do not
// care: they ask for the REST API's paths (api.ts), and the active source answers them, the server
// over HTTP or the device from its own database with the same shapes. What a source cannot do
// (audio analysis, mixes, sharing, ...) its capabilities say, and the pages leave it out instead
// of showing errors (`can`).

import type { Params } from "./api";

/** The features a source may lack; everything else (library, search, playlists, favorites,
 * queue, history) every source has. */
export interface Capabilities {
  /** Audio analysis and all built on it: moods, tempo, mixes by sound, "similar". */
  analysis: boolean;
  /** Auto-playlists, mixes, charts and the Discover pages. */
  discover: boolean;
  /** Radio stations from a track, album or artist. */
  radio: boolean;
  /** Other users: sharing playlists, profiles, invites. */
  users: boolean;
  /** Steering this player from other devices and the other way round. */
  remote: boolean;
  /** Settings of the server (library folders on the server, users, apps). */
  admin: boolean;
  /** Converting a stream to another format or a lower quality (needs the server's ffmpeg):
   * without it every file plays as it is, and the quality setting is left out. */
  transcode: boolean;
  /** Own playlists, favorites and history kept by the source. */
  playlists: boolean;
  /** Changes are kept (playlists, favorites, settings): not offline, where they wait for the server. */
  edit: boolean;
}

export type Capability = keyof Capabilities;

export const ALL: Capabilities = {
  analysis: true,
  discover: true,
  radio: true,
  users: true,
  remote: true,
  admin: true,
  transcode: true,
  playlists: true,
  edit: true,
};

export interface Source {
  /** "offline": the server's downloads while the server is out of reach (offlineSource.ts). */
  kind: "server" | "local" | "offline";
  can: Capabilities;
  /** Answers a request in the REST API's shape (paths below /api/v1). Without it the request goes
   * to the server over HTTP. Fails like the server would: an ApiError with its status and code
   * (404, 409, 422, ...), which the pages check. A cancelled request (signal) is rejected by
   * api.ts, whenever the source answers. */
  /** Paths the source leaves to the server over HTTP all the same (they wait for it). */
  passes?(path: string): boolean;
  handle?(method: string, path: string, params: Params | undefined, body: unknown, signal?: AbortSignal): Promise<unknown>;
  /** The URL of a stream (/tracks/{id}/stream) or cover (/covers/{hash}/{size}), for sources that
   * serve them themselves. Not the server's live events: a source without a server has none. */
  mediaUrl?(path: string, params?: Params): string | undefined;
  /** A cover as a file address the Android service can read itself (it cannot load the web
   * view's asset URLs): its widget and notification show it without a connection. */
  coverFile?(hash: string): string | undefined;
}

/** The audium server: everything, over HTTP (api.ts does that itself). */
export const serverSource: Source = { kind: "server", can: ALL };

// Reactive: pages that ask `can` in their markup follow a switch of the source at once.
const state = $state<{ active: Source }>({ active: serverSource });

export function activeSource(): Source {
  return state.active;
}

/** The source of the server while it is reachable: the server itself, or the mixed library of the
 * server and the device's music (mixedSource.ts). What the app returns to after the downloads
 * were played offline. */
export const online: { source: Source } = { source: serverSource };

/** Switches the source the app plays from (the app's source switch, later). */
export function useSource(source: Source) {
  // The server's source stands for the server as the app reaches it: with the device's music too, the mixed library (mixedLibrary.svelte.ts).
  state.active = source === serverSource ? online.source : source;
}

/** Whether the user sets covers on the active source themself (the device's own music: albums
 * and playlists). On a server only an admin sets album covers, and playlist covers are the server's. */
export function ownCovers(): boolean {
  return state.active.kind === "local";
}

/** Whether the active source has a feature: pages leave out what it has not. */
export function can(feature: Capability): boolean {
  return state.active.can[feature];
}
