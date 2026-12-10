/** What a home screen widget of the Android app asks for ("nowPlaying" or a path like "/albums/5"),
 * with `current` the page in view (path and query). Now Playing opens over the page in view, as
 * an overlay in the history, so "back" closes it first. A page already in view gets no second
 * entry: the start page asked for at a cold start would otherwise need an extra "back". */
export type WidgetStep = { nowPlaying: true } | { navigate: string } | null;

export function widgetStep(path: string, current: string): WidgetStep {
  if (path === "nowPlaying") return { nowPlaying: true };
  return path === current ? null : { navigate: path };
}
