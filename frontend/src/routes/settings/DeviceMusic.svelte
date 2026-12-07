<script lang="ts">
  // The app without a server: the folders of music on this device (app/src-tauri/src/local).
  // Adding one scans it; the library fills while the scan runs. The folders are only read.
  import { onDestroy } from "svelte";
  import { local } from "../../lib/localSource";
  import { msg, t } from "../../lib/i18n.svelte";

  interface Root {
    id: number;
    path: string;
  }

  let roots = $state<Root[]>([]);
  let tracks = $state(0);
  let scanning = $state(false);
  let busy = $state(false);
  let message = $state("");
  let timer: ReturnType<typeof setInterval> | undefined;

  async function refresh() {
    roots = await local<Root[]>("roots");
    const s = await local<{ tracks: number; scanning: boolean }>("status");
    tracks = s.tracks;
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
      const text = String(e);
      message = text.startsWith("overlaps:")
        ? t("Dieser Ordner liegt in einem anderen oder enthält einen, die du schon hast.")
        : text === "scanning"
          ? t("Gerade läuft ein Scan. Versuch es danach noch einmal.")
          : t("Dieser Ordner lässt sich nicht lesen.");
    } finally {
      busy = false;
      await refresh();
    }
  }

  async function add() {
    const folder = await local<string | null>("pick_folder");
    if (!folder) return;
    await act(async () => {
      await local("add_root", { path: folder });
      await local("scan");
    }, t(SCAN_STARTED));
  }

  const SCAN_STARTED = msg("Der Scan läuft. Die Bibliothek füllt sich nach und nach.");

  void refresh();
  onDestroy(() => clearInterval(timer));
</script>

<section class="set-group">
  <div class="set-card">
    <div class="set-row">
      <span class="set-label">
        <strong>{t("{n} Titel", { n: tracks })}</strong>
        <small>{scanning ? t("Scan läuft …") : t("audium liest die Ordner nur und ändert nichts an deinen Dateien.")}</small>
      </span>
      <button class="btn" disabled={busy || scanning} onclick={() => act(() => local("scan"), t(SCAN_STARTED))}>{t("Jetzt scannen")}</button>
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
  <p class="set-note" role="status">{message}</p>
</section>
