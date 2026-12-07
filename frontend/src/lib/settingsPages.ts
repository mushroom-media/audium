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
  /** Only with a server (accounts, other devices, apps): not for the device's own music. */
  server?: boolean;
  /** Only for the device's own music, without a server. */
  device?: boolean;
}

export const SETTINGS_PAGES: SettingsPage[] = [
  { id: "playback", title: msg("Wiedergabe"), icon: "play" },
  { id: "library-options", title: msg("Bibliothek"), icon: "album" },
  { id: "appearance", title: msg("Darstellung"), icon: "palette" },
  { id: "shortcuts", title: msg("Tastenkürzel"), icon: "keyboard" },
  { id: "device", title: msg("Musik auf diesem Gerät"), icon: "folder", device: true },
  { id: "devices", title: msg("Geräte"), icon: "devices", write: true, server: true },
  // Not `write`: logging out lives here. In demo mode the page shows only that (Account.svelte).
  { id: "account", title: msg("Konto"), icon: "user", server: true },
  { id: "apps", title: msg("Apps verbinden"), icon: "phone", write: true, server: true },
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

/** `onDevice`: the app plays the device's own music, without a server. */
export function visibleSettingsPages(isAdmin: boolean, demo: boolean, onDevice = false): SettingsPage[] {
  return SETTINGS_PAGES.filter(
    (p) => (!p.admin || isAdmin) && !(p.write && demo) && !(p.server && onDevice) && !(p.device && !onDevice),
  );
}
