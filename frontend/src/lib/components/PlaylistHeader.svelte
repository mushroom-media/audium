<script lang="ts">
  // The head of a playlist's page: cover, kind, name, description, count and buttons. One component,
  // so one's own playlists and the ones audium makes look the same.
  import type { Snippet } from "svelte";
  import { pageTitle } from "../headerTitle.svelte";
  import { t } from "../i18n.svelte";
  import Icon from "./Icon.svelte";

  let {
    name,
    description,
    cover,
    onCover,
    kind,
    by,
    actions,
  }: {
    name: string;
    description: string | null | undefined;
    cover: Snippet;
    /** The cover can be changed: it is a button then. */
    onCover?: () => void;
    kind: Snippet;
    by: Snippet;
    actions: Snippet;
  } = $props();
</script>

<header class="hero">
  {#if onCover}
    <button class="art edit" onclick={onCover} aria-label={t("Cover ändern")} title={t("Cover ändern")}>
      {@render cover()}
      <span class="edit-badge" aria-hidden="true"><Icon name="image" size={18} /></span>
    </button>
  {:else}
    <div class="art">{@render cover()}</div>
  {/if}
  <div class="info">
    <p class="kind">{@render kind()}</p>
    <h1 use:pageTitle={name}>{name}</h1>
    {#if description}<p class="desc">{description}</p>{/if}
    <p class="by">{@render by()}</p>
    <div class="actions">{@render actions()}</div>
  </div>
</header>

<style>
  .hero {
    display: flex;
    gap: 28px;
    align-items: flex-end;
    padding: 32px 24px 20px;
  }
  .art {
    width: min(220px, 36vw);
    flex: none;
    box-shadow: 0 18px 44px rgb(0 0 0 / 0.3);
    border-radius: var(--radius-sm);
  }
  .art.edit {
    position: relative;
    padding: 0;
    border: 0;
    background: none;
    cursor: pointer;
  }
  .edit-badge {
    position: absolute;
    right: 8px;
    bottom: 8px;
    width: 34px;
    height: 34px;
    border-radius: 50%;
    display: grid;
    place-items: center;
    background: rgb(0 0 0 / 0.6);
    color: #fff;
    opacity: 0;
    transition: opacity 0.15s;
  }
  .art.edit:hover .edit-badge,
  .art.edit:focus-visible .edit-badge {
    opacity: 1;
  }
  @media (hover: none) {
    .edit-badge {
      opacity: 1;
    }
  }
  .info {
    min-width: 0;
  }
  .kind {
    margin: 0;
    color: var(--text-muted);
    font-size: 0.8rem;
    text-transform: uppercase;
    letter-spacing: 0.08em;
  }
  .kind :global(svg) {
    vertical-align: -2px;
    margin-right: 6px;
  }
  h1 {
    font-size: clamp(1.6rem, 4vw, 2.8rem);
    line-height: 1.1;
    margin: 6px 0 8px;
    letter-spacing: -0.02em;
    word-break: break-word;
  }
  .desc {
    margin: 0 0 8px;
    color: var(--text-muted);
  }
  .by {
    color: var(--text-muted);
    margin: 0 0 18px;
  }
  .actions {
    display: flex;
    gap: 10px;
    align-items: center;
    flex-wrap: wrap;
  }
  @media (max-width: 640px) {
    .hero {
      flex-direction: column;
      align-items: flex-start;
      padding: 20px 16px 12px;
    }
    .art {
      width: min(200px, 60vw);
    }
  }
</style>
