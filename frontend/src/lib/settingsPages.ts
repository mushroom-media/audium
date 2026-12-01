// The settings pages and who sees them. Kept apart from routes/Settings.svelte so the rules can
// be tested without rendering the page.
import type { IconName } from "./components/Icon.svelte";
import { msg } from "./i18n.svelte";

export interface SettingsPage {
  id: string;
  title: string;
  icon: IconName;
  admin?: boolean;
  /** Hidden in demo mode: these pages only change things. */
  write?: boolean;
}

export const SETTINGS_PAGES: SettingsPage[] = [
  { id: "playback", title: msg("Wiedergabe"), icon: "play" },
  { id: "library-options", title: msg("Bibliothek"), icon: "album" },
  { id: "appearance", title: msg("Darstellung"), icon: "palette" },
  { id: "shortcuts", title: msg("Tastenkürzel"), icon: "keyboard" },
  { id: "devices", title: msg("Geräte"), icon: "devices", write: true },
  // Not `write`: logging out lives here. In demo mode the page shows only that (Account.svelte).
  { id: "account", title: msg("Konto"), icon: "user" },
  { id: "apps", title: msg("Apps verbinden"), icon: "phone", write: true },
  { id: "about", title: msg("Über"), icon: "info" },
  { id: "library", title: msg("Musikordner"), icon: "folder", admin: true },
  { id: "analysis", title: msg("Audioanalyse"), icon: "wave", admin: true },
  { id: "autoplaylists", title: msg("Auto-Playlists"), icon: "compass", admin: true },
  { id: "radio", title: msg("Radio & Mixe"), icon: "radio", admin: true },
  { id: "interfaces", title: msg("Schnittstellen"), icon: "plug", admin: true },
  { id: "users", title: msg("Nutzer"), icon: "users", admin: true },
  { id: "jobs", title: msg("Hintergrundjobs"), icon: "jobs", admin: true },
  { id: "reset", title: msg("Zurücksetzen"), icon: "trash", admin: true },
];

export function visibleSettingsPages(isAdmin: boolean, demo: boolean): SettingsPage[] {
  return SETTINGS_PAGES.filter((p) => (!p.admin || isAdmin) && !(p.write && demo));
}
