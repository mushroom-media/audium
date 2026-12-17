<script lang="ts">
  // Placeholders of the Entdecken pages while their lists load: the same grids and sizes as the
  // real sections, so nothing moves when the content arrives (and not section by section, as the
  // answers come in). `full` is the start page of Entdecken: the weekly card, tiles and card
  // sections; without it only a section of cards (the overview pages).
  import CardSkeleton from "./CardSkeleton.svelte";
  const placeholders = (n: number) => Array.from({ length: n }, (_, i) => i);

  let { full = false, tiles = false }: { full?: boolean; tiles?: boolean } = $props();
</script>

<div class="skeleton" aria-busy="true" aria-hidden="true">
  {#if full}
    <div class="head"><span class="bar"></span></div>
    <div class="weekly"></div>
  {/if}
  {#if full || tiles}
    <div class="head"><span class="bar"></span></div>
    <div class="tiles">
      {#each placeholders(6) as i (i)}<div class="tile"></div>{/each}
    </div>
  {/if}
  {#if !tiles}
    {#each placeholders(full ? 2 : 1) as s (s)}
      <div class="head"><span class="bar"></span></div>
      <div class="grid">
        {#each placeholders(6) as i (i)}<CardSkeleton />{/each}
      </div>
    {/each}
  {/if}
</div>

<style>
  .head {
    margin: 24px 24px 12px;
    font-size: 1.05rem;
  }
  .bar {
    display: inline-block;
    vertical-align: middle;
    height: 0.9em;
    width: 8em;
    border-radius: 4px;
    background: var(--surface-2);
  }
  .weekly {
    height: 120px;
    margin: 0 24px;
    max-width: 560px;
    border-radius: 12px;
    background: var(--surface-1);
  }
  .tiles {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
    gap: 14px;
    padding: 0 24px;
  }
  .tile {
    height: 72px;
    border-radius: 12px;
    background: var(--surface-1);
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(160px, 1fr));
    gap: 20px;
    padding: 0 24px;
  }
  @media (max-width: 560px) {
    .head {
      margin: 20px 16px 10px;
    }
    .weekly {
      margin: 0 16px;
    }
    .tiles {
      grid-template-columns: repeat(2, 1fr);
      gap: 10px;
      padding: 0 16px;
    }
    .grid {
      grid-template-columns: repeat(2, 1fr);
      gap: 14px;
      padding: 0 16px;
    }
  }
</style>
