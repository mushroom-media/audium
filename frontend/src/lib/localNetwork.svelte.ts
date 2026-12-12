// Android 17 blocks an app's way into the local network (an audium server at http://192.168.…, a
// NAS name, Tailscale) until the app holds the permission ACCESS_LOCAL_NETWORK ("Nearby devices");
// the WebView inherits that, the phone's browser does not need it. Without it every request ends
// in a timeout and the app looks offline for good, while the browser works (ticket
// "audium-app-keine-verbindung"). So the app asks before it connects, and says what to do when it
// may not. Older Android versions need nothing: the plugin reports the permission as granted there
// (AudiumPlugin.kt).
// https://developer.android.com/privacy-and-security/local-network-permission

import { msg } from "./i18n.svelte";
import { nativePlayback } from "./native";

/** Where to allow it afterwards (the system's dialog comes only once or twice). */
export const LOCAL_NETWORK_HINT = msg(
  "audium darf dein Heimnetz nicht erreichen. Erlaube es in den Android-Einstellungen: Apps › audium › Berechtigungen › Geräte in der Nähe.",
);

export const localNetwork = $state({
  /** The user refused: the app says where to allow it (login page, offline notice). */
  denied: false,
});

/** Addresses Android counts as local network: RFC 1918, CGNAT (Tailscale), link-local, IPv6
 * unique and link-local; names a home network gives its devices. A name on the internet may point
 * into the home network too (split DNS): the caller asks after a failed try then. */
export function looksLocal(server: string): boolean {
  let host: string;
  try {
    host = new URL(server).hostname.toLowerCase();
  } catch {
    return false;
  }
  // The device itself is not the local network (the Android tests log in at localhost).
  if (host === "localhost") return false;
  const v4 = host.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127);
  }
  if (host.startsWith("[")) return /^\[(f[cd]|fe[89ab])/.test(host);
  return !host.includes(".") || /\.(local|lan|home|internal|localdomain|home\.arpa|fritz\.box)$/.test(host);
}

const ask = (command: string, args?: unknown) =>
  import("@tauri-apps/api/core")
    .then(({ invoke }) => invoke<Record<string, string>>(`plugin:audium|${command}`, args as Record<string, unknown>))
    .catch(() => ({}) as Record<string, string>);

/** May the app reach `server`? Asks for the permission (the system's dialog) when the address is
 * in the local network, or for any address with `always` (after a try that got no answer). True
 * outside the Android app, on Android before 17 and for addresses on the internet. */
export async function mayUseLocalNetwork(server: string, always = false): Promise<boolean> {
  if (!nativePlayback || (!always && !looksLocal(server))) return true;
  const status = await ask("check_permissions");
  if (status.localNetwork === "granted") return !(localNetwork.denied = false);
  const granted = (await ask("request_permissions", { permissions: ["localNetwork"] })).localNetwork === "granted";
  localNetwork.denied = !granted;
  return granted;
}
