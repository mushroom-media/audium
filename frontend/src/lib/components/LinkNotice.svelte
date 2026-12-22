<script lang="ts">
  // The messages about the connection (lib/linkNotice.svelte.ts), in a row of their own above the
  // player, so they cover no control. Screen readers hear them from the live region in
  // Overlays.svelte.
  import { onDestroy, untrack } from "svelte";
  import { t } from "../i18n.svelte";
  import { link } from "../link.svelte";
  import { dismissNotice, followLink, holdNotice, linkNotice, resetLinkNotice, sayNotice } from "../linkNotice.svelte";
  import { LOCAL_NETWORK_HINT, localNetwork } from "../localNetwork.svelte";
  import { activeSource } from "../source.svelte";
  import Icon from "./Icon.svelte";

  // Android refused the home network: the message says where to allow it, so it waits to be read.
  const refused = $derived(import.meta.env.VITE_AUDIUM_APP === "1" && localNetwork.denied);
  const text = $derived(
    linkNotice.shown === "back"
      ? t("Wieder verbunden")
      : refused
        ? t(LOCAL_NETWORK_HINT)
        : // The app with downloads plays them meanwhile (lib/offlineMode.svelte.ts).
          activeSource().kind === "offline"
          ? t("Du bist offline – es werden nur heruntergeladene Titel angezeigt und gespielt.")
          : t("Keine Verbindung zum Server. audium versucht es weiter …"),
  );

  $effect(() => {
    const offline = link.offline;
    const keep = refused;
    untrack(() => followLink(offline, keep));
  });
  $effect(() => {
    const said = linkNotice.shown ? text : "";
    untrack(() => sayNotice(said));
  });
  onDestroy(resetLinkNotice);

  function close(e: MouseEvent) {
    // The focus would be lost with the button: it goes to the page.
    if (document.activeElement === e.currentTarget) document.getElementById("main")?.focus({ preventScroll: true });
    dismissNotice();
  }
</script>

<!-- Only while there is something to show: no element more on every page (the quality gate). -->
{#if linkNotice.shown || linkNotice.down}
  <div class="link-row">
    {#if linkNotice.shown}
      <!-- All of it is the button, so a tap anywhere sends it away. -->
      <button class="link-note {linkNotice.shown}" onclick={close} onfocus={() => holdNotice(true)} onblur={() => holdNotice(false)}>
        <Icon name={linkNotice.shown === "back" ? "check" : "plug"} size={15} />
        <span>{text}</span>
        <Icon name="close" size={15} />
        <span class="sr-only">{t("Schließen")}</span>
      </button>
    {:else}
      <p class="link-mark"><Icon name="plug" size={13} /> {t("Offline")}</p>
    {/if}
  </div>
{/if}

<style>
  .link-row {
    grid-area: notice;
    min-width: 0;
    text-align: center;
    padding: 0 env(safe-area-inset-right) 0 env(safe-area-inset-left);
  }
  .link-note {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    max-width: calc(100% - 32px);
    min-height: 40px;
    margin: 6px 0;
    padding: 6px 14px;
    border: 1px solid var(--line);
    border-radius: 20px;
    background: var(--surface-2);
    color: var(--text);
    font: inherit;
    font-size: 0.88rem;
    text-align: left;
    cursor: pointer;
  }
  .link-note :global(svg) {
    flex: none;
  }
  .link-mark {
    display: flex;
    justify-content: center;
    align-items: center;
    gap: 5px;
    margin: 0;
    padding: 2px 0;
    font-size: 0.75rem;
    color: var(--text-muted);
  }
</style>
