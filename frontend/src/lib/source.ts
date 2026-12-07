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
}

export type Capability = keyof Capabilities;

export const ALL: Capabilities = { analysis: true, discover: true, radio: true, users: true, remote: true, admin: true };

export interface Source {
  kind: "server" | "local";
  can: Capabilities;
  /** Answers a request in the REST API's shape (paths below /api/v1). Without it the request goes
   * to the server over HTTP. */
  handle?(method: string, path: string, params: Params | undefined, body: unknown): Promise<unknown>;
  /** The URL of a stream or cover, for sources that serve them themselves. */
  mediaUrl?(path: string, params?: Params): string;
}

/** The audium server: everything, over HTTP (api.ts does that itself). */
export const serverSource: Source = { kind: "server", can: ALL };

let active: Source = serverSource;

export function activeSource(): Source {
  return active;
}

/** Switches the source the app plays from (the app's source switch, later). */
export function useSource(source: Source) {
  active = source;
}

/** Whether the active source has a feature: pages leave out what it has not. */
export function can(feature: Capability): boolean {
  return active.can[feature];
}
