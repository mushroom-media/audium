<script lang="ts">
  // A strip above the player bar while the remote control is in use: here when this device
  // steers another one, and on the steered device itself. While this device plays nothing and
  // another one of the user's does, it points that one out, with a tap to steer it.
  import { controlDevice, devices, deviceId, self, stopControl, target } from "../devices.svelte";
  import { localPlayer, player } from "../player.svelte";
  import { pick, type Elsewhere } from "../playingElsewhere";
  import { tabs } from "../tabs.svelte";
  import { t } from "../i18n.svelte";

  const steering = $derived(target());
  const steeredBy = $derived(self()?.controllers.map((c) => c.name) ?? []);
  // In another tab of this browser the tap works too: the player then moves into that tab.
  const blocked = $derived(tabs.role === "follower" ? !!tabs.mirror?.status?.blocked : localPlayer.blocked);

  // Plain bookkeeping, brought up to date whenever the device list changes; `closed` counts the
  // × taps (read here, always truthy), so the notice goes away at once.
  const seen: Elsewhere = new Map();
  let closed = $state(0);
  const elsewhere = $derived(closed + 1 && pick(seen, devices.list, deviceId, player.playing));
</script>

{#if devices.target}
  <div class="strip on" role="status">
    <button class="what" onclick={() => (devices.picker = true)}>
      {t("Steuert:")} <strong>{steering?.name ?? t("Gerät")}</strong>
      {#if steering && !steering.online}<span> {t("· Verbindung unterbrochen …")}</span>
      {:else if steering?.status?.blocked}<span> {t("· Auf dem Gerät einmal tippen, damit es abspielen darf")}</span>{/if}
    </button>
    <button class="end" onclick={() => stopControl()}>{t("Trennen")}</button>
  </div>
{:else if steeredBy.length}
  <div class="strip" role="status">
    <span class="what">{t("Wird von")} <strong>{steeredBy.join(", ")}</strong> {t("gesteuert")}</span>
    {#if blocked}
      <button class="end" onclick={() => player.toggle()}>{t("Abspielen erlauben")}</button>
    {/if}
  </div>
{:else if elsewhere}
  {@const track = elsewhere.status?.track}
  <!-- Said once when it appears; it takes no focus. Like "Steuert:", the text opens the list of
       all devices. -->
  <div class="strip" role="status">
    <button class="what" onclick={() => (devices.picker = true)}>
      {t("Spielt auf")} <strong>{elsewhere.name}</strong>{track ? `: ${track.title} – ${track.artist}` : ""}
    </button>
    <button class="end" onclick={() => controlDevice(elsewhere.id)}>{t("Steuern")}</button>
    <button class="end close" aria-label={t("Schließen")} onclick={() => (seen.set(elsewhere.id, false), closed++)}>✕</button>
  </div>
{/if}

<style>
  .strip {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 100%;
    z-index: 1;
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 28px;
    padding: 3px 16px;
    font-size: 0.8rem;
    background: var(--surface-2);
    color: var(--text);
  }
  .strip.on {
    background: var(--accent);
    color: var(--accent-contrast);
  }
  .what {
    flex: 1;
    min-width: 0;
    padding: 0;
    border: 0;
    background: none;
    color: inherit;
    font: inherit;
    text-align: left;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  button.what {
    cursor: pointer;
  }
  .end {
    flex: none;
    min-height: 24px;
    padding: 2px 10px;
    border: 1px solid currentColor;
    border-radius: 12px;
    background: none;
    color: inherit;
    font: inherit;
    font-weight: 600;
    cursor: pointer;
  }
  .close {
    display: grid;
    place-items: center;
    min-width: 24px;
    padding: 0;
    border: 0;
  }
</style>
