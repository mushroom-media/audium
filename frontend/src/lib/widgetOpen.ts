/** What a home screen widget of the Android app asks for ("nowPlaying" or a path like "/albums/5"),
 * with `current` the page in view (path and query). Now Playing opens over the page in view, as
 * an overlay in the history, so "back" closes it first. A page already in view gets no second
 * entry: the start page asked for at a cold start would otherwise need an extra "back". */
export type WidgetStep = { nowPlaying: true } | { navigate: string } | null;

export function widgetStep(path: string, current: string): WidgetStep {
  if (path === "nowPlaying") return { nowPlaying: true };
  return path === current ? null : { navigate: path };
}

/** The source a widget's album belongs to: the app plays from one source at a time, and the ids of
 * the other one mean other albums. The plugin adds it to the path of an album widget
 * (`/albums/5?source=device`); nothing else carries one. */
export type WidgetSource = "local" | "server";

export function widgetSource(raw: string): { path: string; source: WidgetSource | null } {
  const [path, query = ""] = raw.split("?");
  const rest = new URLSearchParams(query);
  const wanted = rest.get("source");
  rest.delete("source");
  const left = rest.toString();
  return { path: left ? `${path}?${left}` : path, source: wanted === "device" ? "local" : wanted === "server" ? "server" : null };
}

/** What a widget's request means for the app: where to go (widgetStep), or first to switch to the
 * source the widget belongs to (the page then starts again at `path`). `active`: the source the
 * app plays from now. */
export type WidgetMove = WidgetStep | { switchTo: WidgetSource; path: string };

export function widgetMove(raw: string, current: string, active: WidgetSource): WidgetMove {
  const { path, source } = widgetSource(raw);
  if (source && source !== active) return { switchTo: source, path };
  return widgetStep(path, current);
}

/** What the app does for a move: the places it can go to. */
export interface WidgetDoors {
  switchTo(source: WidgetSource, reload: () => void): void;
  nowPlaying(): void;
  navigate(path: string): void;
  /** Loads the app again at `path` (after a switch of the source). */
  reload(path: string): void;
}

export function followWidget(move: WidgetMove, doors: WidgetDoors) {
  if (!move) return;
  if ("switchTo" in move) doors.switchTo(move.switchTo, () => doors.reload(move.path));
  else if ("nowPlaying" in move) doors.nowPlaying();
  else doors.navigate(move.navigate);
}
