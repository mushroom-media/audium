<script lang="ts">
  // The folders of music on this device (app/src-tauri/src/local), in the app with or without a
  // server. Adding one scans it; the library fills while the scan runs. The folders are only read.
  // Below: switching between the device's music and the server (sourceSwitch.svelte.ts).
  import { onDestroy } from "svelte";
  import { addAndScan } from "../../lib/deviceFolders";
  import { askForImages, folderError, local, musicAccess, setUsesDevice, unreachableHint, usesDevice, type MusicAccess } from "../../lib/localSource";
  import { findSources, sources, switchTo } from "../../lib/sourceSwitch.svelte";
  import { msg, t } from "../../lib/i18n.svelte";
  import { readLast, writeLast } from "../../lib/lastKnown";
  import { player } from "../../lib/player.svelte";
  import { mixedWanted, setMixedWanted } from "../../lib/mixedLibrary.svelte";

  let together = $state(mixedWanted());
  function setTogether(on: boolean) {
    together = on;
    setMixedWanted(on);
    void findSources(); // switches the mixed library on or off
  }

  interface Root {
    id: number;
    path: string;
    /** False while the folder is not there (a memory card taken out): its tracks stay. */
    reachable?: boolean;
  }

  // The last known state is there at once, the device's answer replaces it.
  let roots = $state<Root[]>(readLast<Root[]>("device.roots") ?? []);
  let tracks = $state(readLast<number>("device.tracks") ?? 0);
  let scanning = $state(false);
  /** What Android lets the app read; null elsewhere, where nothing is asked. */
  let access = $state<MusicAccess | null>(readLast<MusicAccess>("device.access") ?? null);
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
    access = await musicAccess();
    writeLast("device.access", access);
    // While a scan runs, look again now and then: the numbers grow.
    if (scanning && !timer) timer = setInterval(() => void refresh(), 1500);
    if (!scanning && timer) {
      clearInterval(timer);
      timer = undefined;
    }
  }

  /** `what` may answer with the text to show instead of `done` (a problem to translate, or empty). */
  async function act(what: () => Promise<unknown>, done = "") {
    busy = true;
    message = "";
    try {
      const answer = await what();
      message = typeof answer === "string" ? answer : done;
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
        <span class="set-label">
          <span class="set-mono">{r.path}</span>
          {#if r.reachable === false}<small class="set-warn">{t(unreachableHint(r.path))}</small>{/if}
        </span>
        <button class="btn" disabled={busy || scanning} onclick={() => act(() => local("remove_root", { id: r.id }))}>{t("Entfernen")}</button>
      </div>
    {:else}
      <div class="set-row"><span class="set-label"><small>{t("Noch kein Ordner.")}</small></span></div>
    {/each}
  </div>
  <div class="set-actions">
    <button class="btn primary" disabled={busy} onclick={() => act(() => addAndScan(() => local("scan")), SCAN_STARTED)}>{t("Ordner hinzufügen")}</button>
  </div>
  <p class="set-note" role="status">{message ? t(message) : ""}</p>
  {#if access && !access.audio}
    <!-- Before the system asks (add): what for, so the question is no surprise. -->
    <p class="set-note">
      {t(
        "Wenn du einen Ordner hinzufügst, fragt dein Gerät nach Zugriff auf Musik und Audio. Den braucht audium, um deine Dateien zu sehen. Auf Bilder fragt es noch einmal: Die brauchst du nur für ein cover.jpg im Ordner.",
      )}
    </p>
  {:else if access && !access.images}
    <p class="set-note">
      {t("Ohne Zugriff auf Bilder zeigt audium nur Cover, die in den Musikdateien stehen, kein cover.jpg oder folder.jpg aus den Ordnern.")}
    </p>
    <div class="set-actions"><button class="btn" onclick={() => act(askForImages)}>{t("Zugriff auf Bilder erlauben")}</button></div>
  {/if}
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
    {#if !onDevice && sources.server}
      <label class="set-row">
        <span class="set-label">
          <strong>{t("Gerät und Server zusammen zeigen")}</strong>
          <small>
            {t(
              "Bibliothek und Suche zeigen die Musik dieses Geräts und des Servers in einer Liste. Titel vom Gerät gehen nie zum Server; in einer Playlist des Servers steht nur ein Platzhalter ohne Titel und Namen.",
            )}
          </small>
        </span>
        <input type="checkbox" class="toggle" checked={together} disabled={!roots.length} onchange={(e) => setTogether(e.currentTarget.checked)} />
      </label>
    {/if}
  </div>
</section>
