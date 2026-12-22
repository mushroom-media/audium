<script lang="ts">
  // The highlighted card of a section: one wide card with a cover, a small line above the name
  // (`kicker`, with an icon) and a line below. "Diese Woche" (Noch nie gehört) uses it; so do
  // other weekly or seasonal picks later.
  import type { Snippet } from "svelte";
  import Icon, { type IconName } from "./Icon.svelte";

  let { href, name, kicker, icon, sub, art }: { href: string; name: string; kicker: string; icon: IconName; sub: string; art: Snippet } = $props();
</script>

<a class="feature" {href}>
  <span class="art">{@render art()}</span>
  <span class="text">
    <span class="kicker"><Icon name={icon} size={13} /> {kicker}</span>
    <span class="name">{name}</span>
    <span class="sub">{sub}</span>
  </span>
</a>

<style>
  .feature {
    display: flex;
    gap: 16px;
    align-items: center;
    margin: 0 24px;
    padding: 12px;
    max-width: 560px;
    border-radius: 12px;
    background: var(--surface-1);
    color: inherit;
    text-decoration: none;
  }
  .feature:hover {
    background: var(--surface-2);
  }
  .art {
    width: 96px;
    flex: none;
  }
  .text {
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .kicker {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    color: var(--text-muted);
    font-size: 0.75rem;
    text-transform: uppercase;
    letter-spacing: 0.06em;
  }
  .kicker :global(svg) {
    color: var(--accent);
  }
  .name {
    font-weight: 650;
    font-size: 1.1rem;
  }
  .sub {
    color: var(--text-muted);
    font-size: 0.85rem;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  @media (max-width: 560px) {
    .feature {
      margin: 0 16px;
    }
    .art {
      width: 72px;
    }
  }
</style>
