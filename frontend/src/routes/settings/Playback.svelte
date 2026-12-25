<script lang="ts">
  import type { ReplayGainMode, StreamQuality } from "../../lib/api";
  import { localPlayer, player } from "../../lib/player.svelte";
  import { chooseVisualizer, visualizer, type VisualizerKind } from "../../lib/visualizer.svelte";
  import { EQ_BANDS, EQ_MAX_DB, EQ_PRESETS, presetOf, type EqPreset } from "../../lib/equalizer";
  import { saveSettings, session } from "../../lib/session.svelte";
  import { msg, t } from "../../lib/i18n.svelte";
  import { can } from "../../lib/source.svelte";
  import { booksToggle } from "../../lib/audiobookUi";

  const QUALITIES: Record<StreamQuality, string> = {
    auto: msg("Original (wenn möglich)"),
    high: msg("Hoch (≈ 192–256 kbit/s)"),
    medium: msg("Mittel (≈ 128–160 kbit/s)"),
    low: msg("Niedrig (≈ 64–96 kbit/s, mobile Daten)"),
  };
  const LEVELLING: Record<ReplayGainMode, string> = { off: msg("Aus"), track: msg("Pro Titel"), album: msg("Pro Album") };
  // The length while its slider is dragged; saved when it is let go.
  let fade = $state<number | null>(null);

  const PRESETS: Record<EqPreset, string> = {
    flat: msg("Flach"),
    bass: msg("Mehr Bass"),
    treble: msg("Mehr Höhen"),
    voice: msg("Sprache|Equalizer"),
    loudness: msg("Loudness"),
  };
  const VISUALS: Record<VisualizerKind, string> = { album: msg("Album-Cover"), soundwave: msg("Soundwave") };
  // The equalizer is this device's, not the account's: always the local player, also while
  // another device is steered.
  const eq = $derived(localPlayer.eq);
  const preset = $derived(presetOf(eq.gains));
  const hz = (f: number) => (f < 1000 ? `${f} Hz` : `${f / 1000} kHz`);
  const db = (g: number) => `${g > 0 ? "+" : g < 0 ? "−" : ""}${Math.abs(g)} dB`;
  const setGain = (i: number, g: number) => localPlayer.setEqualizer({ ...eq, gains: eq.gains.map((x, j) => (j === i ? g : x)) });
</script>

<section class="set-group">
  <h2>{t("Wiedergabe")}</h2>
  <div class="set-card">
    {#if can("transcode")}
      <div class="set-row">
        <div class="set-label"><strong>{t("Streaming-Qualität")}</strong><small>{t("Niedriger spart Datenvolumen unterwegs.")}</small></div>
        <select
          aria-label={t("Streaming-Qualität")}
          value={session.settings.stream_quality}
          onchange={(e) =>
            saveSettings({ stream_quality: e.currentTarget.value as StreamQuality }).then(() => (player.quality = session.settings.stream_quality))}
        >
          {#each Object.entries(QUALITIES) as [k, v] (k)}<option value={k}>{t(v)}</option>{/each}
        </select>
      </div>
    {/if}
    <label class="set-row">
      <span class="set-label">
        <strong>{t("Endlose Wiedergabe")}</strong>
        <small>{t("Ist die Warteschlange zu Ende, läuft ein Radio weiter: vom Album, das lief, sonst vom letzten Titel.")}</small>
      </span>
      <input
        type="checkbox"
        class="toggle"
        checked={session.settings.endless === "on"}
        onchange={(e) => saveSettings({ endless: e.currentTarget.checked ? "on" : "off" })}
      />
    </label>
    {#if can("discover")}
      <label class="set-row">
        <span class="set-label">
          <strong>{t("Hörbücher anzeigen")}</strong>
          <small>
            {t("Der Menüpunkt Hörbücher und der Bereich Weiterhören auf der Startseite. Aus: Sie sind ausgeblendet, die Hörbücher bleiben in der Bibliothek.")}
          </small>
        </span>
        <input type="checkbox" class="toggle" checked={session.settings.audiobooks === "on"} onchange={booksToggle} />
      </label>
    {/if}
  </div>
  {#if can("transcode")}<p class="set-note">{t("Formate, die dein Browser nicht abspielen kann (z. B. WMA, APE), werden immer umgewandelt.")}</p>{/if}
</section>

<section class="set-group">
  <h2>{t("Übergang")}</h2>
  <div class="set-card">
    <label class="set-row">
      <span class="set-label">
        <strong>{t("Überblenden")}</strong>
        <small>{t("Der nächste Titel setzt ein, während der aktuelle leiser wird. Nur wenn ein Titel zu Ende läuft, nicht beim Überspringen.")}</small>
      </span>
      <input
        type="checkbox"
        class="toggle"
        checked={session.settings.crossfade === "on"}
        onchange={(e) => saveSettings({ crossfade: e.currentTarget.checked ? "on" : "off" })}
      />
    </label>
    <div class="set-row slider" class:off={session.settings.crossfade !== "on"}>
      <span class="set-label"><strong>{t("Dauer")}</strong></span>
      <input
        type="range"
        min="1"
        max="12"
        value={fade ?? session.settings.crossfade_s}
        disabled={session.settings.crossfade !== "on"}
        aria-label={t("Dauer der Überblendung")}
        style:--p="{(((fade ?? session.settings.crossfade_s) - 1) / 11) * 100}%"
        oninput={(e) => (fade = +e.currentTarget.value)}
        onchange={(e) => saveSettings({ crossfade_s: +e.currentTarget.value }).finally(() => (fade = null))}
      />
      <span class="value">{fade ?? session.settings.crossfade_s} s</span>
    </div>
  </div>
  <p class="set-note">{t("Auf iPhone und iPad lässt der Browser die Lautstärke nicht regeln; dort überlappen sich die Titel nur.")}</p>
</section>

<section class="set-group">
  <h2>{t("Lautstärkeausgleich")}</h2>
  <div class="set-card">
    <div class="set-row">
      <div class="set-label">
        <strong>ReplayGain</strong>
        <small>{t("Gleicht laute und leise Aufnahmen an. „Pro Album“ behält die Abstufungen innerhalb eines Albums.")}</small>
      </div>
      <div class="segmented" role="radiogroup" aria-label={t("Lautstärkeausgleich")}>
        {#each Object.entries(LEVELLING) as [k, v] (k)}
          <button
            role="radio"
            aria-checked={session.settings.replay_gain === k}
            class:on={session.settings.replay_gain === k}
            onclick={() => saveSettings({ replay_gain: k as ReplayGainMode })}
          >
            {t(v)}
          </button>
        {/each}
      </div>
    </div>
  </div>
  <p class="set-note">
    {t(
      "Nutzt die ReplayGain-Werte aus den Tags deiner Dateien (z. B. von foobar2000, beets oder MusicBrainz Picard); Titel ohne Werte bleiben unverändert. Laute Titel werden leiser, sehr leise nicht lauter als 100 %.",
    )}
  </p>
</section>

<section class="set-group">
  <h2>Equalizer</h2>
  <div class="set-card">
    <label class="set-row">
      <span class="set-label">
        <strong>Equalizer</strong>
        <small>{t("Gilt nur auf diesem Gerät. Hebst du Bänder an, wird alles etwas leiser, damit nichts übersteuert.")}</small>
      </span>
      <input
        type="checkbox"
        class="toggle"
        checked={eq.on}
        disabled={!localPlayer.eqAvailable}
        onchange={(e) => localPlayer.setEqualizer({ ...eq, on: e.currentTarget.checked })}
      />
    </label>
    <div class="set-row">
      <span class="set-label"><strong>{t("Voreinstellung")}</strong></span>
      <select
        aria-label={t("Voreinstellung")}
        value={preset ?? ""}
        disabled={!eq.on}
        onchange={(e) => localPlayer.setEqualizer({ ...eq, gains: [...EQ_PRESETS[e.currentTarget.value as EqPreset]] })}
      >
        {#each Object.entries(PRESETS) as [k, v] (k)}<option value={k}>{t(v)}</option>{/each}
        {#if !preset}<option value="">{t("Eigene")}</option>{/if}
      </select>
    </div>
    {#each EQ_BANDS as f, i (f)}
      <div class="set-row slider" class:off={!eq.on}>
        <span class="set-label"><strong>{hz(f)}</strong></span>
        <input
          type="range"
          min={-EQ_MAX_DB}
          max={EQ_MAX_DB}
          value={eq.gains[i]}
          disabled={!eq.on}
          aria-label="Equalizer {hz(f)}"
          aria-valuetext={db(eq.gains[i])}
          style:--p="{((eq.gains[i] + EQ_MAX_DB) / (2 * EQ_MAX_DB)) * 100}%"
          oninput={(e) => setGain(i, +e.currentTarget.value)}
        />
        <span class="value">{db(eq.gains[i])}</span>
      </div>
    {/each}
  </div>
  {#if !localPlayer.eqAvailable}<p class="set-note">{t("Im Browser auf iPhone und iPad nicht verfügbar.")}</p>{/if}
</section>

<section class="set-group">
  <h2>{t("Jetzt-läuft-Bild")}</h2>
  <div class="set-card">
    <div class="set-row">
      <div class="set-label">
        <strong>{t("Anzeige")}</strong>
        <small>{t("Gilt nur auf diesem Gerät. Bei Soundwave wechselt ein Tipp auf die Fläche zwischen Soundwave und Cover.")}</small>
      </div>
      <div class="segmented" role="radiogroup" aria-label={t("Anzeige")}>
        {#each Object.entries(VISUALS) as [k, v] (k)}
          <button
            role="radio"
            aria-checked={visualizer.kind === k}
            class:on={visualizer.kind === k}
            disabled={k === "soundwave" && !localPlayer.spectrumAvailable}
            onclick={() => chooseVisualizer(k as VisualizerKind)}
          >
            {t(v)}
          </button>
        {/each}
      </div>
    </div>
  </div>
  {#if !localPlayer.spectrumAvailable}<p class="set-note">
      {t("Soundwave gibt es nicht in der Android-App und im Browser auf iPhone und iPad; dort bleibt das Cover.")}
    </p>{/if}
</section>

<style>
  .slider input {
    flex: 1;
  }
  /* Unlike the seek bar, a setting shows where its knob is. */
  .slider input::-webkit-slider-thumb {
    opacity: 1;
  }
  .slider input::-moz-range-thumb {
    opacity: 1;
  }
  .slider .set-label {
    flex: none;
  }
  .value {
    width: 3.2em;
    text-align: right;
    font-variant-numeric: tabular-nums;
    color: var(--text-muted);
    font-size: 0.88rem;
  }
  .off input {
    opacity: 0.45;
  }
  /* text stays readable (contrast 4.5:1) while the slider is off */
  .off .value {
    color: var(--text-faint);
  }
</style>
