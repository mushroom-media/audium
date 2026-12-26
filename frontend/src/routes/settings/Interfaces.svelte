<script lang="ts">
  // Every way in and out of the server, each with a switch (server settings, backend
  // services/server_settings.py). ListenBrainz is the radio source "artists"; its switch here is
  // the same as under "Radio & Mixe". An AUDIUM_* variable that is off wins over the switch.
  import { ApiError, get, patch } from "../../lib/api";
  import { session } from "../../lib/session.svelte";
  import { toast } from "../../lib/ui.svelte";
  import { t } from "../../lib/i18n.svelte";
  import AlbumCovers from "./AlbumCovers.svelte";
  import ArtistImages from "./ArtistImages.svelte";
  import MusicBrainzArtists from "./MusicBrainzArtists.svelte";

  type Key =
    | "subsonic_api"
    | "app_access"
    | "model_download"
    | "musicbrainz_artists"
    | "listenbrainz_country"
    | "wikimedia_images"
    | "wikimedia_images_auto"
    | "album_covers_online"
    | "album_covers_online_auto";
  type ServerSettings = Record<Key, "on" | "off">;
  interface Env {
    subsonic_available: boolean;
    model_download_available: boolean;
    app_origins: string[];
    musicbrainz_artists_known: number;
    musicbrainz_artists_with_genres: number;
    musicbrainz_artists_with_country: number;
    musicbrainz_artists_pending: number;
    listenbrainz_country_known: number;
    listenbrainz_country_pending: number;
  }
  interface Sources {
    sources: { artists: { on: boolean } };
    artists_known: number;
  }

  let server = $state<ServerSettings | null>(null);
  let env = $state<Env | null>(null);
  let radio = $state<Sources | null>(null);

  $effect(() => {
    get<ServerSettings>("/admin/settings").then((s) => (server = s));
    get<Env>("/admin/interfaces").then((e) => (env = e));
    get<Sources>("/admin/radio/sources").then((r) => (radio = r));
  });

  async function saveServer(key: Key, on: boolean) {
    const before = server;
    server = server && { ...server, [key]: on ? "on" : "off" };
    try {
      server = await patch<ServerSettings>("/admin/settings", { [key]: on ? "on" : "off" });
      if (key === "subsonic_api") session.settings = { ...session.settings, subsonic_api: server.subsonic_api };
      if (key === "musicbrainz_artists" || key === "listenbrainz_country") get<Env>("/admin/interfaces").then((e) => (env = e));
    } catch (e) {
      server = before;
      toast(e instanceof ApiError ? e.message : t("Speichern fehlgeschlagen"));
    }
  }

  async function saveListenBrainz(on: boolean) {
    try {
      radio = await patch<Sources>("/admin/radio/sources", { artists: { on } });
    } catch (e) {
      toast(e instanceof ApiError ? e.message : t("Speichern fehlgeschlagen"));
    }
  }
</script>

{#if !server || !env || !radio}
  <p class="set-note">{t("Lädt …")}</p>
{:else}
  <section class="set-group">
    <h2>{t("Von außen")}</h2>
    <div class="set-card">
      <label class="set-row">
        <span class="set-label">
          <strong>{t("Subsonic-API")}</strong>
          <small>
            {t("Für Apps wie Symfonium, Amperfy oder Feishin, unter")} <code>{t("/rest")}</code>{t(
              ". Sie melden sich mit App-Passwörtern an, die jeder Nutzer unter „Apps verbinden“ anlegt.",
            )}
            {#if !env.subsonic_available}<br /><b>{t("Abgeschaltet mit AUDIUM_SUBSONIC_ENABLED=false.")}</b>{/if}
          </small>
        </span>
        <input
          type="checkbox"
          class="toggle"
          disabled={!env.subsonic_available}
          checked={env.subsonic_available && server.subsonic_api === "on"}
          onchange={(e) => saveServer("subsonic_api", e.currentTarget.checked)}
        />
      </label>
      <label class="set-row">
        <span class="set-label">
          <strong>{t("audium-Apps und API-Tokens")}</strong>
          <small>
            {t(
              "Die audium-Apps für Desktop und Handy, außerdem eigene Skripte mit einem API-Token. Aus: Sie werden abgewiesen, auch bereits angemeldete. Der Browser ist nicht betroffen.",
            )}
            {#if !env.app_origins.length}<br /><b>{t("Die Apps können sich nicht verbinden: AUDIUM_APP_ORIGINS ist leer.")}</b>{/if}
          </small>
        </span>
        <input type="checkbox" class="toggle" checked={server.app_access === "on"} onchange={(e) => saveServer("app_access", e.currentTarget.checked)} />
      </label>
    </div>
  </section>

  <section class="set-group">
    <h2>{t("Nach außen")}</h2>
    <div class="set-card">
      <label class="set-row">
        <span class="set-label">
          <strong>{t("ListenBrainz und MusicBrainz")}</strong>
          <small>
            {t(
              "Holt ähnliche Künstler für Radios und Mixe und die weltweite Beliebtheit der Titel. Gesendet werden nur MusicBrainz-IDs oder der Name eines Künstlers, nichts über die Nutzer. Dasselbe wie die Quelle „Ähnliche Künstler“ unter „Radio & Mixe“.",
            )}
            {#if radio.artists_known}{t("Bisher für {n} Künstler geholt.", { n: radio.artists_known })}{/if}
          </small>
        </span>
        <input type="checkbox" class="toggle" checked={radio.sources.artists.on} onchange={(e) => saveListenBrainz(e.currentTarget.checked)} />
      </label>
      <MusicBrainzArtists
        on={server.musicbrainz_artists === "on"}
        known={env.musicbrainz_artists_known}
        withGenres={env.musicbrainz_artists_with_genres}
        withCountry={env.musicbrainz_artists_with_country}
        pending={env.musicbrainz_artists_pending}
        onchange={(on) => saveServer("musicbrainz_artists", on)}
        lbOn={server.listenbrainz_country === "on"}
        lbKnown={env.listenbrainz_country_known}
        lbPending={env.listenbrainz_country_pending}
        onlbchange={(on) => saveServer("listenbrainz_country", on)}
      />
      <ArtistImages
        on={server.wikimedia_images === "on"}
        auto={server.wikimedia_images_auto === "on"}
        musicbrainz={server.musicbrainz_artists === "on"}
        onchange={(key, on) => saveServer(key, on)}
      />
      <AlbumCovers on={server.album_covers_online === "on"} auto={server.album_covers_online_auto === "on"} onchange={(key, on) => saveServer(key, on)} />
      <label class="set-row">
        <span class="set-label">
          <strong>{t("Modelle für die Audioanalyse laden")}</strong>
          <small>
            {t(
              "Lädt einmalig rund 20 MB von essentia.upf.edu für Stilrichtungen und Klang-Fingerabdruck. Aus: Ohne die Modelle erkennt die Analyse Tempo, Tonart und Energie, aber keine Stile und keinen Klang.",
            )}
            {#if !env.model_download_available}<br /><b>{t("Abgeschaltet mit AUDIUM_ANALYSIS_DOWNLOAD_MODELS=false.")}</b>{/if}
          </small>
        </span>
        <input
          type="checkbox"
          class="toggle"
          disabled={!env.model_download_available}
          checked={env.model_download_available && server.model_download === "on"}
          onchange={(e) => saveServer("model_download", e.currentTarget.checked)}
        />
      </label>
    </div>
    <p class="set-note">
      {t(
        "Sonst nimmt audium keine Verbindung nach außen auf: keine Telemetrie, keine Update-Prüfung. Cover kommen aus den Musikordnern, fehlende auf Wunsch aus dem Cover Art Archive; Künstlerbilder auf Wunsch von Wikimedia Commons.",
      )}
    </p>
  </section>
{/if}

<style>
  code {
    font-size: 0.85em;
  }
</style>
