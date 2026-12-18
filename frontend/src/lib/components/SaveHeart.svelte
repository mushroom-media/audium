<script lang="ts">
  // The heart that keeps a list audium made (an auto-playlist or mix) among one's own playlists. Looks
  // like the heart of an album; what it does is a subscription (the saved list follows the original).
  import { t } from "../i18n.svelte";

  let { saved, toggle, size = 22 }: { saved: boolean; toggle: () => void; size?: number } = $props();
  const label = $derived(saved ? t("Gespeichert") : t("In deiner Bibliothek speichern"));
</script>

<button class="icon-btn heart" class:on={saved} aria-pressed={saved} aria-label={t("In deiner Bibliothek speichern")} title={label} onclick={toggle}>
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    aria-hidden="true"
    fill={saved ? "currentColor" : "none"}
    stroke="currentColor"
    stroke-width="1.7"
    stroke-linejoin="round"
  >
    <path d="M12 20s-7.5-4.6-9.2-9.3C1.6 7.4 3.7 4.5 6.9 4.5c2 0 3.5 1.1 4.3 2.5h1.6c.8-1.4 2.3-2.5 4.3-2.5 3.2 0 5.3 2.9 4.1 6.2C19.5 15.4 12 20 12 20Z" />
  </svg>
</button>

<style>
  .heart.on {
    color: var(--accent);
  }
</style>
