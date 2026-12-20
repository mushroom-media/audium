<script lang="ts">
  import { player } from "../lib/player.svelte";
  // Settings with subpages. Wide screens: the list on the left, the page beside it.
  // Phones: /settings is the list, /settings/<page> the page with a back button.
  import type { Component } from "svelte";
  import Icon from "../lib/components/Icon.svelte";
  import { keepScroll } from "../lib/keepScroll";
  import { pageTitle } from "../lib/headerTitle.svelte";
  import { href } from "../lib/router.svelte";
  import { isDemo, session } from "../lib/session.svelte";
  import { visibleSettingsPages } from "../lib/settingsPages";
  import { isApp } from "../lib/api";
  import About from "./settings/About.svelte";
  import Account from "./settings/Account.svelte";
  import Analysis from "./settings/Analysis.svelte";
  import Appearance from "./settings/Appearance.svelte";
  import Apps from "./settings/Apps.svelte";
  import AutoPlaylists from "./settings/AutoPlaylists.svelte";
  import Devices from "./settings/Devices.svelte";
  import DeviceMusic from "./settings/DeviceMusic.svelte";
  import Downloads from "./settings/Downloads.svelte";
  import { usesDevice } from "../lib/localSource";
  import Interfaces from "./settings/Interfaces.svelte";
  import Jobs from "./settings/Jobs.svelte";
  import Library from "./settings/Library.svelte";
  import LibraryOptions from "./settings/LibraryOptions.svelte";
  import Playback from "./settings/Playback.svelte";
  import RadioSources from "./settings/RadioSources.svelte";
  import Reset from "./settings/Reset.svelte";
  import Shortcuts from "./settings/Shortcuts.svelte";
  import Users from "./settings/Users.svelte";
  import { msg, t } from "../lib/i18n.svelte";

  let { section }: { section?: string } = $props();
  // On phones without a section the index is the page; otherwise the section is (its h1).
  const indexIsPage = $derived(player.phone && !section);

  // Which pages exist and who sees them: lib/settingsPages.ts.
  const COMPONENTS: Record<string, Component> = {
    playback: Playback,
    "library-options": LibraryOptions,
    appearance: Appearance,
    shortcuts: Shortcuts,
    devices: Devices,
    // Only the app has the device's own music; the web build leaves it out.
    ...(import.meta.env.VITE_AUDIUM_APP === "1" ? { device: DeviceMusic, downloads: Downloads } : {}),
    account: Account,
    apps: Apps,
    about: About,
    library: Library,
    analysis: Analysis,
    autoplaylists: AutoPlaylists,
    radio: RadioSources,
    interfaces: Interfaces,
    users: Users,
    jobs: Jobs,
    reset: Reset,
  };

  const visible = $derived(
    visibleSettingsPages(session.user?.role === "admin", isDemo(), usesDevice(), isApp).map((p) => ({ ...p, component: COMPONENTS[p.id] })),
  );
  const groups = $derived([
    { title: msg("Persönlich"), pages: visible.filter((p) => !p.admin) },
    { title: msg("Server"), pages: visible.filter((p) => p.admin) },
  ]);
  const page = $derived(visible.find((p) => p.id === section) ?? visible[0]);

  // Switching sections keeps this component (and the list where it was), so the page area
  // starts the new section at the top itself.
  let body = $state<HTMLElement>();
  let shownId = "";
  $effect(() => {
    const id = page.id;
    if (shownId && shownId !== id && body) body.scrollTop = 0;
    shownId = id;
  });
</script>

<div class="page settings" class:has-section={!!section} use:keepScroll>
  <nav class="index" aria-label={t("Einstellungen")} use:keepScroll={"settings-index"}>
    <!-- One h1 per page: the section's; the index is an h2. On phones without a section the index is the page (h1) and the section's heading, hidden then, an h2. -->
    <div class="toolbar">
      {#if indexIsPage}<h1>{t("Einstellungen")}</h1>{:else}<h2>{t("Einstellungen")}</h2>{/if}
    </div>
    {#each groups as g (g.title)}
      {#if g.pages.length}
        <section class="set-group">
          <h2>{t(g.title)}</h2>
          <div class="set-card">
            {#each g.pages as p (p.id)}
              <a class="entry" class:on={p.id === page.id} href={href(`/settings/${p.id}`)} aria-current={p.id === page.id && section ? "page" : undefined}>
                <span class="tile" aria-hidden="true"><Icon name={p.icon} size={18} /></span>
                <span class="text"><strong>{t(p.title)}</strong></span>
                <span class="chev" aria-hidden="true"><Icon name="chevron" size={16} /></span>
              </a>
            {/each}
          </div>
        </section>
      {/if}
    {/each}
  </nav>

  <div class="body" bind:this={body} use:keepScroll={"settings-body"}>
    <div class="toolbar">
      {#if indexIsPage}<h2 use:pageTitle={t("Einstellungen")}>{t(page.title)}</h2>{:else}<h1 use:pageTitle={t(page.title)}>{t(page.title)}</h1>{/if}
    </div>
    <div class="content">
      {#key page.id}<page.component />{/key}
    </div>
  </div>
</div>

<style>
  /* Wide screens: the list and the page scroll on their own, so a long page never moves the
     list away and a long list never moves the page. */
  .settings {
    display: grid;
    grid-template-columns: 280px minmax(0, 1fr);
    grid-template-rows: minmax(0, 1fr);
    overflow: hidden;
  }
  .index,
  .body {
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
  }
  .index {
    padding: 0 0 24px 24px;
  }
  .index .toolbar {
    padding-left: 4px;
  }
  /* The heading level changes (h1/h2), the look does not: same as .toolbar h1. */
  .toolbar h2 {
    margin: 0;
    font-size: 1.7rem;
    letter-spacing: -0.02em;
  }
  .index .set-card {
    background: transparent;
    border: 0;
  }
  .entry {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 8px 10px;
    border-radius: 12px;
    color: var(--text);
    text-decoration: none;
  }
  @media (hover: hover) {
    .entry:hover {
      background: var(--surface-1);
    }
  }
  .entry.on {
    background: var(--surface-1);
  }
  .entry.on .tile {
    background: var(--accent);
    color: var(--accent-contrast);
  }
  .tile {
    width: 34px;
    height: 34px;
    border-radius: 10px;
    display: grid;
    place-items: center;
    background: var(--surface-1);
    color: var(--accent);
    flex: none;
  }
  .text {
    display: flex;
    flex-direction: column;
    min-width: 0;
    flex: 1;
  }
  .text strong {
    font-weight: 550;
    font-size: 0.93rem;
  }
  .chev {
    display: none;
    color: var(--text-faint);
  }
  .body {
    min-width: 0;
  }
  .content {
    max-width: 760px;
    padding: 0 24px 40px;
  }

  @media (max-width: 860px) {
    /* Phones show either the list or the page, so the screen scrolls as one. */
    .settings {
      display: block;
      overflow-y: auto;
    }
    .index,
    .body {
      overflow: visible;
    }
    .settings:not(.has-section) .body,
    .settings.has-section .index {
      display: none;
    }
    .index {
      padding: 0 16px 24px;
    }
    .index .toolbar {
      padding-left: 0;
    }
    .toolbar h2 {
      font-size: 1.4rem;
    }
    /* On phones the list is a grouped card with chevrons, like system settings. */
    .index .set-card {
      background: var(--surface-0);
      border: 1px solid var(--line);
    }
    .entry {
      border-radius: 0;
      padding: 12px 14px;
      min-height: 60px;
    }
    .entry + .entry {
      border-top: 1px solid var(--line);
    }
    .entry.on:not([aria-current]) {
      background: none;
    }
    .entry.on:not([aria-current]) .tile {
      background: var(--surface-1);
      color: var(--accent);
    }
    .chev {
      display: block;
    }
    .content {
      padding: 0 16px 32px;
    }
  }
</style>
