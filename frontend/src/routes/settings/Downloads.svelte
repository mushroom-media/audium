<script lang="ts">
  // Settings > Downloads (the app with a server): how much space the downloads take, deleting all
  // of them, the quality of new downloads and, on a phone, loading only over Wi-Fi
  // (lib/downloads.svelte.ts). The settings belong to this device.
  import { dl, downloadSettings, downloads, refreshDownloads, saveDownloadSettings, type DownloadQuality } from "../../lib/downloads.svelte";
  import { nativePlayback } from "../../lib/native";
  import { browserCanPlay, transcodeTarget } from "../../lib/playback";
  import { mine } from "../../lib/mine.svelte";
  import { locale, msg, t } from "../../lib/i18n.svelte";
  import { confirmDialog } from "../../lib/ui.svelte";
  import { AUTO_GB, applyAutoSettings, autoSettings, clearAutoDownloads } from "../../lib/autoDownloads";

  const QUALITIES: Record<DownloadQuality, string> = {
    original: msg("Original"),
    high: msg("Hoch ({format} 256 kbit/s)"),
    normal: msg("Normal ({format} 128 kbit/s)"),
    low: msg("Niedrig ({format} 64 kbit/s)"),
  };
  // What a conversion becomes here: Opus, or AAC/MP3 where the app does not play Opus.
  const FORMAT = { opus: "Opus", aac: "AAC", mp3: "MP3" }[transcodeTarget(browserCanPlay())];

  let settings = $state(downloadSettings());
  let auto = $state(autoSettings());
  /** A text to translate (kept untranslated, so it follows a change of the language). */
  let message = $state("");

  function save(changes: Partial<typeof settings>) {
    saveDownloadSettings(changes);
    settings = downloadSettings();
  }

  /** Bytes for people: "0 MB", "512 MB", "3.4 GB" in the page's language. */
  function size(bytes: number): string {
    const gb = bytes / 1e9;
    const fmt = (n: number, digits: number) => n.toLocaleString(locale(), { maximumFractionDigits: digits });
    return gb >= 1 ? `${fmt(gb, 1)} GB` : `${fmt(bytes / 1e6, 0)} MB`;
  }

  async function clearAll() {
    const question = t("Alle Downloads löschen? Sie lassen sich danach wieder herunterladen.");
    if (!(await confirmDialog(t("Downloads löschen"), question, t("Löschen")))) return;
    try {
      await dl("clear");
      message = msg("Alle Downloads sind gelöscht.");
    } catch {
      message = msg("Die Downloads ließen sich nicht löschen.");
    }
    await refreshDownloads().catch(() => {});
  }

  async function changeAuto(changes: Parameters<typeof applyAutoSettings>[0]) {
    auto = { ...auto, ...changes };
    const result = await applyAutoSettings(changes);
    auto = autoSettings();
    if (changes.enabled === false) {
      message =
        result === "off"
          ? msg("Die automatischen Downloads sind aus und gelöscht.")
          : msg("Die automatischen Downloads sind aus. Die geladenen Titel werden gelöscht, sobald der Server erreichbar ist.");
    }
  }

  async function emptyAuto() {
    const emptied = await clearAutoDownloads();
    message = emptied
      ? msg("Die automatischen Downloads sind geleert. Sie füllen sich mit dem nächsten Wochentausch wieder.")
      : msg("Die automatischen Downloads ließen sich nicht leeren.");
  }

  void refreshDownloads().catch(() => {});
</script>

<section class="set-group">
  <div class="set-card">
    <div class="set-row">
      <span class="set-label">
        <strong>{t("Speicherplatz: {size}", { size: size(downloads.bytes) })}</strong>
        <small>{t("Heruntergeladene Titel liegen in der App, nicht im Musikordner des Geräts.")}</small>
      </span>
      <button class="btn" disabled={!downloads.bytes && !Object.keys(downloads.tracks).length} onclick={clearAll}>{t("Alle Downloads löschen")}</button>
    </div>
  </div>
  <p class="set-note" role="status">{message ? t(message) : ""}</p>
</section>

<section class="set-group">
  <h2>{t("Neue Downloads")}</h2>
  <div class="set-card">
    <div class="set-row">
      <div class="set-label"><strong>{t("Qualität")}</strong><small>{t("Niedriger braucht weniger Platz. Gilt für neue Downloads.")}</small></div>
      <select aria-label={t("Qualität")} value={settings.quality} onchange={(e) => save({ quality: e.currentTarget.value as DownloadQuality })}>
        {#each Object.entries(QUALITIES) as [k, v] (k)}<option value={k}>{t(v, { format: FORMAT })}</option>{/each}
      </select>
    </div>
    <label class="set-row">
      <span class="set-label">
        <strong>{t("Lieblingssongs automatisch herunterladen")}</strong>
        <small>{t("Ein Herz lädt den Titel herunter, ohne Herz wird er wieder gelöscht.")}</small>
      </span>
      <input
        type="checkbox"
        class="toggle"
        checked={settings.favorites}
        onchange={(e) => {
          save({ favorites: e.currentTarget.checked });
          void import("../../lib/downloadActions").then((a) => a.syncFavorites(mine.favoriteTracks));
        }}
      />
    </label>
    {#if nativePlayback}
      <label class="set-row">
        <span class="set-label">
          <strong>{t("Nur über WLAN herunterladen")}</strong>
          <small>{t("Im Mobilfunknetz wartet der Download, bis wieder WLAN da ist.")}</small>
        </span>
        <input type="checkbox" class="toggle" checked={settings.wifiOnly} onchange={(e) => save({ wifiOnly: e.currentTarget.checked })} />
      </label>
    {/if}
  </div>
</section>

<section class="set-group">
  <h2>{t("Automatische Downloads")}</h2>
  <div class="set-card">
    <label class="set-row">
      <span class="set-label">
        <strong>{t("Musik automatisch laden")}</strong>
        <small>
          {t(
            "audium füllt den Platz im Hintergrund mit Musik, die dir wahrscheinlich gefällt, damit offline immer etwas da ist. Einmal pro Woche wird getauscht.",
          )}
        </small>
      </span>
      <input type="checkbox" class="toggle" checked={auto.enabled} onchange={(e) => changeAuto({ enabled: e.currentTarget.checked })} />
    </label>
    {#if auto.enabled}
      <div class="set-row">
        <div class="set-label">
          <strong>{t("Speicher dafür")}</strong><small>{t("Zählt nicht zu deinen eigenen Downloads, die nie gelöscht werden.")}</small>
        </div>
        <select aria-label={t("Speicher dafür")} value={auto.gb} onchange={(e) => changeAuto({ gb: Number(e.currentTarget.value) })}>
          {#each AUTO_GB as gb (gb)}<option value={gb}>{t("{gb} GB", { gb })}</option>{/each}
        </select>
      </div>
      <div class="set-row">
        <span class="set-label">
          <strong>{t("Belegt: {size} von {limit}", { size: size(downloads.autoBytes), limit: size(auto.gb * 1e9) })}</strong>
          <small>{t("Schon Gehörtes wird zuerst ersetzt. Geladen wird unter den Bedingungen der Einstellungen für neue Downloads.")}</small>
        </span>
        <button class="btn" disabled={!downloads.sets["autodl:tracks"]} onclick={emptyAuto}>{t("Leeren")}</button>
      </div>
    {/if}
  </div>
</section>
