<script lang="ts">
  // A section of Entdecken, an overview page or the start page: the heading, "show all" on the
  // right (or other actions) and the content below, the same everywhere. A page does not build
  // its own heading line. Without a title (a page with only one section) there is no heading line.
  // `dense` is the start page's closer spacing; `plain` is "show all" without the arrow.
  import type { Snippet } from "svelte";
  import Icon from "./Icon.svelte";

  let {
    title = "",
    all,
    dense = false,
    plain = false,
    actions,
    children,
  }: {
    title?: string;
    all?: { href: string; label: string };
    dense?: boolean;
    plain?: boolean;
    actions?: Snippet;
    children: Snippet;
  } = $props();
</script>

<section class:dense>
  <!-- Only a title: the heading alone, without a line around it (fewer elements on the page). -->
  {#if all || actions}
    <div class="head">
      {#if title}<h2>{title}</h2>{/if}
      <span class="side">
        {#if all}<a href={all.href}>
            {all.label}{#if !plain}
              <Icon name="chevron" size={14} />{/if}
          </a>{/if}
        {#if actions}{@render actions()}{/if}
      </span>
    </div>
  {:else if title}
    <h2 class="head">{title}</h2>
  {/if}
  {@render children()}
</section>

<style>
  .head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    margin: 24px 24px 12px;
  }
  .dense .head {
    margin: 12px 24px 14px;
  }
  h2 {
    font-size: 1.05rem;
    margin: 0;
  }
  .dense h2 {
    font-size: 1.1rem;
  }
  .side {
    display: flex;
    gap: 14px;
    align-items: center;
    margin-left: auto;
  }
  a {
    display: inline-flex;
    align-items: center;
    min-height: 24px;
    gap: 2px;
    color: var(--text-muted);
    font-size: 0.88rem;
    text-decoration: none;
  }
  a:hover {
    color: var(--text);
  }
  @media (max-width: 560px) {
    .head {
      margin: 20px 16px 10px;
    }
    .dense .head {
      margin: 8px 16px 10px;
    }
  }
</style>
