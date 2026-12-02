<script lang="ts">
  // Placeholder of a RecentCard while the start page loads: same size, so nothing jumps when the
  // real card arrives. `compact` matches RecentCard's row on phones.
  let { compact = false }: { compact?: boolean } = $props();
</script>

<div class="card" class:compact aria-hidden="true">
  <div class="art"></div>
  <div class="text">
    <div class="title"><span class="bar"></span></div>
    <div class="sub"><span class="bar short"></span></div>
  </div>
</div>

<style>
  .card {
    min-width: 0;
  }
  .art {
    aspect-ratio: 1;
    border-radius: var(--radius-sm);
    background: var(--surface-2);
  }
  /* Same font sizes and line heights as RecentCard: the bars sit inside a line of the same height. */
  .title {
    margin-top: 10px;
    font-size: 0.92rem;
  }
  .sub {
    font-size: 0.85rem;
    min-height: 1.2em;
  }
  .bar {
    display: inline-block;
    vertical-align: middle;
    height: 0.8em;
    width: 80%;
    border-radius: 4px;
    background: var(--surface-2);
  }
  .bar.short {
    width: 50%;
  }
  @media (max-width: 560px) {
    .compact {
      display: flex;
      align-items: center;
      gap: 12px;
      padding: 8px;
      border-radius: var(--radius-sm);
      background: var(--surface-1);
    }
    .compact .art {
      width: 48px;
      flex: none;
    }
    .compact .text {
      flex: 1;
      min-width: 0;
    }
    .compact .title {
      margin-top: 0;
      font-size: inherit;
    }
  }
</style>
