<script lang="ts">
  // A strip above the player bar while the remote control is in use: here when this device
  // steers another one, and on the steered device itself. While this device plays nothing and
  // another one of the user's does, it points that one out, with a tap to steer it.
  import { controlDevice, devices, deviceId, self, stopControl, target } from "../devices.svelte";
  import { localPlayer, player } from "../player.svelte";
  import { newElsewhere, observe, pick } from "../playingElsewhere";
  import { tabs } from "../tabs.svelte";
  import { t } from "../i18n.svelte";
  import Icon from "./Icon.svelte";

  const steering = $derived(target());
  const steeredBy = $derived(self()?.controllers.map((c) => c.name) ?? []);
  // In another tab of this browser the tap works too: the player then moves into that tab.
  const blocked = $derived(tabs.role === "follower" ? !!tabs.mirror?.status?.blocked : localPlayer.blocked);

  // Plain bookkeeping, brought up to date whenever the device list changes; `closed` counts the
  // × taps, so the notice goes away at once.
  const seen = newElsewhere();
  let closed = $state(0);
  const elsewhere = $derived.by(() => {
    void closed;
    observe(seen, devices.list, deviceId, performance.now());
    return pick(seen, devices.list, deviceId, player.playing);
  });

  function dismiss(id: string) {
    seen.dismissed.add(id);
    closed++;
  }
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
  <!-- Said once when it appears; it takes no focus. The name opens the list of all devices. -->
  <div class="strip" role="status">
    <span class="what">
      {t("Spielt auf")} <button class="name" onclick={() => (devices.picker = true)}>{elsewhere.name}</button>{#if track}: {track.title} – {track.artist}{/if}
    </span>
    <button class="end" onclick={() => controlDevice(elsewhere.id)}>{t("Steuern")}</button>
    <button class="end close" aria-label={t("Hinweis schließen")} title={t("Hinweis schließen")} onclick={() => dismiss(elsewhere.id)}><Icon name="close" size={14} /></button>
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
  .name {
    padding: 0;
    border: 0;
    background: none;
    color: inherit;
    font: inherit;
    font-weight: 700;
    text-decoration: underline;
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
