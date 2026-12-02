import { mount } from "svelte";
import App from "./App.svelte";
import "./app.css";
import { isApp } from "./lib/api";
import { keepNativeMenu } from "./lib/contextMenu";
import { browserLanguage, setLanguage } from "./lib/i18n.svelte";
import { installNativeMediaSession } from "./lib/nativeMedia";

// Until the session says otherwise (server or user language).
setLanguage(browserLanguage());

// Android app: lock screen, notification and headset buttons (nativeMedia.ts). Before the player
// sets up its media session handlers.
if (isApp) installNativeMediaSession();

mount(App, { target: document.getElementById("app")! });

// The desktop app is no browser: "Back", "Reload" or "Inspect" have no place on a right-click.
// Tracks, albums, artists and playlists open their own menu (they stop the event first); text
// fields and selected text keep the system menu for copy and paste. The web keeps the browser's.
if (isApp) {
  document.addEventListener("contextmenu", (e) => {
    const target = e.target instanceof Element ? e.target : null;
    if (!keepNativeMenu(target, window.getSelection()?.toString() ?? "")) e.preventDefault();
  });
}

// Installable app (PWA) + offline app shell. Only in production builds: during development the
// worker would cache files that Vite serves fresh. Not in the apps: their files are inside the app.
if (import.meta.env.PROD && !isApp && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("sw.js", { scope: "./" }).catch(() => {
      /* e.g. plain HTTP on a LAN IP: browsers allow service workers only on HTTPS and localhost */
    });
  });
}
