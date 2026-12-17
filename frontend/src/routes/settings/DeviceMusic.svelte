<script lang="ts">
  // The folders of music on this device (app/src-tauri/src/local), in the app with or without a
  // server. Adding one scans it; the library fills while the scan runs. The folders are only read.
  // Below: switching between the device's music and the server (sourceSwitch.svelte.ts).
  import { onDestroy } from "svelte";
  import { folderError, local, mayReadMusic, setUsesDevice, usesDevice } from "../../lib/localSource";
  import { findSources, sources, switchTo } from "../../lib/sourceSwitch.svelte";
  import { msg, t } from "../../lib/i18n.svelte";
  import { readLast, writeLast } from "../../lib/lastKnown";
  import { player } from "../../lib/player.svelte";

  interface Root {
    id: number;
    path: string;
  }

  // The last known state is there at once, the device's answer replaces it.
  let roots = $state<Root[]>(readLast<Root[]>("device.roots") ?? []);
  let tracks = $state(readLast<number>("device.tracks") ?? 0);
  let scanning = $state(false);
  let busy = $state(false);
  /** A text to translate (kept untranslated, so it follows a change of the language). */
  let message = $state("");
  let timer: ReturnType<typeof setInterval> | undefined;

  const onDevice = usesDevice();

  async function refresh() {
    roots = await local<Root[]>("roots");
    writeLast("device.roots", roots);
    void findSources();
    const s = await local<{ tracks: number; scanning: boolean }>("status");
    tracks = s.tracks;
    writeLast("device.tracks", tracks);
    scanning = s.scanning;
    // While a scan runs, look again now and then: the numbers grow.
    if (scanning && !timer) timer = setInterval(() => void refresh(), 1500);
    if (!scanning && timer) {
      clearInterval(timer);
      timer = undefined;
    }
  }

  async function act(what: () => Promise<unknown>, done = "") {
    busy = true;
    message = "";
    try {
      await what();
      message = done;
    } catch (e) {
      message = folderError(e);
    } finally {
      busy = false;
      await refresh();
    }
  }

  /** The scan shows as running at once; the device's own answer follows (refresh in act). */
  function startScan() {
    scanning = true;
    void act(() => local("scan"), SCAN_STARTED);
  }

  async function add() {
    if (!(await mayReadMusic())) {
      message = msg("Ohne Zugriff auf Musik und Audio kann audium deine Musik nicht lesen.");
      return;
    }
    const folder = await local<string | null>("pick_folder");
    if (!folder) return;
    await act(async () => {
      await local("add_root", { path: folder });
      await local("scan");
    }, SCAN_STARTED);
  }

  const SCAN_STARTED = msg("Der Scan läuft. Die Bibliothek füllt sich nach und nach.");

  /** Back to the start: connect to a server instead. The folders and the library stay, for when
   * the device's music is chosen again. */
  function leave() {
    player.forgetQueue();
    setUsesDevice(false);
    location.reload();
  }

  void refresh();
  onDestroy(() => clearInterval(timer));
</script>

<section class="set-group">
  <div class="set-card">
    <div class="set-row">
      <span class="set-label">
        <strong>{t("{n} Titel", { n: tracks })}</strong>
        <small>{scanning || busy ? t("Scan läuft …") : t("audium liest die Ordner nur und ändert nichts an deinen Dateien.")}</small>
      </span>
      <button class="btn" disabled={busy || scanning} onclick={startScan}>{scanning || busy ? t("Scan läuft …") : t("Jetzt scannen")}</button>
    </div>
  </div>
</section>

<section class="set-group">
  <h2>{t("Ordner")}</h2>
  <div class="set-card">
    {#each roots as r (r.id)}
      <div class="set-row">
        <span class="set-label"><span class="set-mono">{r.path}</span></span>
        <button class="btn" disabled={busy || scanning} onclick={() => act(() => local("remove_root", { id: r.id }))}>{t("Entfernen")}</button>
      </div>
    {:else}
      <div class="set-row"><span class="set-label"><small>{t("Noch kein Ordner.")}</small></span></div>
    {/each}
  </div>
  <div class="set-actions">
    <button class="btn primary" disabled={busy} onclick={add}>{t("Ordner hinzufügen")}</button>
  </div>
  <p class="set-note" role="status">{message ? t(message) : ""}</p>
</section>

<section class="set-group">
  <h2>{onDevice ? t("Mit einem Server verbinden") : t("Quelle")}</h2>
  <div class="set-card">
    <div class="set-row">
      {#if onDevice && sources.server}
        <span class="set-label"><small>{t("Die Musik des Servers. Deine Ordner, Playlists und Favoriten hier bleiben auf dem Gerät.")}</small></span>
        <button class="btn" onclick={() => switchTo("server")}>{t("Zum Server wechseln")}</button>
      {:else if onDevice}
        <span class="set-label"><small>{t("Zurück zur Anmeldung. Deine Ordner bleiben hier gespeichert.")}</small></span>
        <button class="btn" onclick={leave}>{t("Gerätemodus verlassen")}</button>
      {:else}
        <span class="set-label">
          <small>
            {t("Spielt die Musik dieser Ordner statt der des Servers. Playlists und Favoriten bleiben getrennt, und nichts davon geht an den Server.")}
          </small>
        </span>
        <button class="btn" disabled={!roots.length} onclick={() => switchTo("local")}>{t("Zur Musik auf diesem Gerät wechseln")}</button>
      {/if}
    </div>
  </div>
</section>
