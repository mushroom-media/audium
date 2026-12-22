<script lang="ts">
  // This device's name in "Gerät steuern", and all of the user's players: online ones (live over
  // the event connection, see devices.svelte.ts) with what they play and a button to steer them,
  // and those seen in the last 90 days as offline (stored by the server, GET /devices/known).
  import { ApiError, del, get } from "../../lib/api";
  import { autoDeviceName, controlDevice, customDeviceName, deviceId, devices, renameDevice, stopControl, type Device } from "../../lib/devices.svelte";
  import Icon, { type IconName } from "../../lib/components/Icon.svelte";
  import { ago } from "../../lib/format";
  import { confirmDialog, toast } from "../../lib/ui.svelte";
  import { t } from "../../lib/i18n.svelte";

  interface Known {
    id: string;
    name: string;
    kind: Device["kind"];
    online: boolean;
    last_seen: number;
  }

  let stored = $state(customDeviceName() ?? "");
  let name = $state(customDeviceName() ?? "");
  const saved = $derived(stored === name.trim());

  let known = $state<Known[]>([]);
  let loaded = $state(false);
  let now = $state(Date.now());

  async function load() {
    try {
      known = await get<Known[]>("/devices/known");
    } catch {
      /* offline: the live list below still shows what is connected */
    }
    loaded = true;
  }

  // Reload when a device comes or goes for good; online/offline and what it plays come live.
  const liveIds = $derived(
    devices.list
      .map((d) => d.id)
      .sort()
      .join(","),
  );
  $effect(() => {
    void liveIds;
    load();
  });
  $effect(() => {
    const timer = setInterval(() => (now = Date.now()), 30_000);
    return () => clearInterval(timer);
  });

  interface Row {
    id: string;
    name: string;
    kind: Device["kind"];
    online: boolean;
    lastSeen: number;
    live?: Device;
  }

  // Stored list + live state; a device that went offline since the list was loaded was there
  // until a moment ago.
  const rows = $derived.by(() => {
    const live = new Map(devices.list.map((d) => [d.id, d]));
    const out: Row[] = known.map((k) => {
      const d = live.get(k.id);
      live.delete(k.id);
      const online = d ? d.online : false;
      return { id: k.id, name: d?.name ?? k.name, kind: d?.kind ?? k.kind, online, lastSeen: k.online && !online ? now : k.last_seen, live: d };
    });
    for (const d of live.values()) out.push({ id: d.id, name: d.name, kind: d.kind, online: d.online, lastSeen: now, live: d });
    return out.sort((a, b) => Number(b.id === deviceId) - Number(a.id === deviceId) || Number(b.online) - Number(a.online) || b.lastSeen - a.lastSeen);
  });

  const ICON: Record<Device["kind"], IconName> = { desktop: "desktop", phone: "phone", tablet: "phone", other: "devices" };

  function lastSeen(ms: number): string {
    const min = Math.floor((now - ms) / 60_000);
    if (min < 1) return t("gerade eben");
    if (min < 60) return t("vor {n} Min.", { n: min });
    if (min < 24 * 60) return t("vor {n} Std.", { n: Math.floor(min / 60) });
    return ago(ms, now);
  }

  function line(r: Row): string {
    if (!r.online) return t("Offline · zuletzt online {when}", { when: lastSeen(r.lastSeen) });
    const s = r.live?.status;
    if (!s?.track) return t("Online · spielt nichts");
    return `${s.playing ? t("Spielt") : t("Pausiert")}: ${s.track.title} – ${s.track.artist}`;
  }

  async function save(e: SubmitEvent) {
    e.preventDefault();
    name = name.trim();
    await renameDevice(name);
    stored = name;
    toast(name ? t("Dieses Gerät heißt jetzt „{name}“", { name }) : t("Name zurückgesetzt"));
  }

  async function forget(r: Row) {
    const question = t("„{name}“ aus der Liste entfernen? Meldet es sich wieder an, erscheint es wieder.", { name: r.name });
    if (!(await confirmDialog(t("Gerät entfernen"), question, t("Entfernen")))) return;
    try {
      await del(`/devices/${r.id}`);
      known = known.filter((k) => k.id !== r.id);
    } catch (e) {
      toast(e instanceof ApiError && e.status === 409 ? t("Das Gerät ist gerade online") : t("Fehlgeschlagen"));
      load();
    }
  }
</script>

<section class="set-group">
  <h2>{t("Dieses Gerät")}</h2>
  <form class="set-card" onsubmit={save}>
    <div class="set-row">
      <label class="set-label" for="device-name">
        <strong>{t("Name")}</strong>
        <small>{t("So erscheint dieser Browser bei „Gerät steuern“ auf deinen anderen Geräten. Leer: „{name}“.", { name: autoDeviceName() })}</small>
      </label>
      <div class="name">
        <input id="device-name" bind:value={name} maxlength="60" placeholder={autoDeviceName()} autocomplete="off" />
        <button class="btn" disabled={saved}>{t("Speichern")}</button>
      </div>
    </div>
  </form>
</section>

<section class="set-group">
  <h2>{t("Deine Geräte")}</h2>
  <div class="set-card">
    {#each rows as r (r.id)}
      <div class="set-row dev" class:off={!r.online}>
        <span class="icon"><Icon name={ICON[r.kind] ?? "devices"} size={20} /></span>
        <div class="set-label">
          <strong>
            <span class="set-dot" class:ok={r.online} title={r.online ? t("Online") : t("Offline")}></span>
            {r.name}
            {#if r.id === deviceId}<span class="set-chip">{t("Dieses Gerät")}</span>{/if}
            {#if devices.target === r.id}<span class="set-chip">{t("wird gesteuert")}</span>{/if}
          </strong>
          <small>{r.id === deviceId ? t("Online · du bist hier") : line(r)}</small>
        </div>
        {#if r.id !== deviceId}
          {#if r.online}
            {#if devices.target === r.id}
              <button class="btn small ghost" onclick={() => stopControl()}>{t("Fernsteuerung beenden")}</button>
            {:else}
              <button class="btn small" onclick={() => controlDevice(r.id)}><Icon name="devices" size={16} /> {t("Steuern")}</button>
            {/if}
          {:else}
            <button class="btn small ghost" aria-label={t("{name} entfernen", { name: r.name })} onclick={() => forget(r)}>{t("Entfernen")}</button>
          {/if}
        {/if}
      </div>
    {:else}
      <div class="set-row">
        <div class="set-label"><small>{loaded ? t("Noch keine Geräte verbunden.") : t("Lädt …")}</small></div>
      </div>
    {/each}
  </div>
  <p class="set-note">
    {t(
      "Jeder Browser und jede audium-App, in der du angemeldet bist, ist ein Gerät. Steuern ist eine Fernbedienung: Dieses Gerät spielt weiter, was es gerade spielt. Geräte, die 90 Tage nicht online waren, verschwinden von selbst.",
    )}
  </p>
</section>

<style>
  .name {
    display: flex;
    gap: 8px;
    align-items: center;
  }
  .name input {
    width: min(240px, 50vw);
  }
  .dev {
    gap: 12px;
  }
  .dev .icon {
    color: var(--text-muted);
    display: flex;
    flex: none;
  }
  .dev.off .icon,
  .dev.off strong {
    color: var(--text-faint);
  }
  .dev strong {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .dev .set-label {
    flex: 1;
    min-width: 0;
  }
  .dev small {
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .dev .btn {
    flex: none;
  }
</style>
