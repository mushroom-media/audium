// Which sections of the start page show while it loads. No layout shift (CLS): a section shows
// only once every section above it has its data, so placeholders stand only in the lowest section
// that still loads. Nothing is below them, so nothing moves however many entries arrive.

export type HomeState = {
  /** Recently played; null while loading. */
  played: readonly unknown[] | null;
  /** Radio suggestions; null while loading. */
  radios: readonly unknown[] | null;
  playlistsLoaded: boolean;
  /** SECTION_WAIT_MS have passed: what still loads counts as empty, the sections below show. */
  waited: boolean;
};

export type HomeSections = { played: boolean; radios: boolean; lists: boolean; recent: boolean };

/** A section with no entries does not show; one that still loads shows its placeholders. */
export function homeSections(state: HomeState): HomeSections {
  const empty = state.waited ? [] : null;
  const played = state.played ?? empty;
  const radios = state.radios ?? empty;
  const playlistsLoaded = state.playlistsLoaded || state.waited;
  const radiosReached = played !== null;
  const listsReached = radiosReached && radios !== null;
  return {
    played: played === null || played.length > 0,
    radios: radiosReached && (radios === null || radios.length > 0),
    lists: listsReached,
    recent: listsReached && playlistsLoaded,
  };
}

/** How long a section may load before it counts as empty: a request that hangs (a proxy, a slow
 * server) must not hold back the whole page. A late answer still shows. */
export const SECTION_WAIT_MS = 3000;
