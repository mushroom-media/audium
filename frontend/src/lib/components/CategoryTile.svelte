<script lang="ts">
  // A tile of Entdecken: a broad genre, a country or a decade. Its name on a picture of it (the
  // genre's blurred cover, the flag, the decade's cover) or, without one, on a gradient of its own,
  // the same for a name every time. A tile opens a page; the playlist cards stay for playlists.
  let {
    href,
    label,
    sub,
    image = null,
    title,
  }: { href: string; label: string; sub: string; image?: string | null; title?: string } = $props();
  const hue = $derived([...label].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7));
  const fallback = $derived(`linear-gradient(135deg, hsl(${hue} 55% 42%), hsl(${(hue + 40) % 360} 60% 24%))`);
</script>

<a class="tile" {href} {title} style:background={image ? undefined : fallback}>
  {#if image}<span class="bg" style:background-image="url({image})" aria-hidden="true"></span>{/if}
  <span class="name">{label}</span>
  <span class="count">{sub}</span>
</a>

<style>
  .tile {
    position: relative;
    display: flex;
    flex-direction: column;
    justify-content: flex-end;
    min-width: 0;
    aspect-ratio: 16 / 9;
    padding: 12px 14px;
    border-radius: var(--radius-sm);
    overflow: hidden;
    color: white;
    text-decoration: none;
    background: var(--surface-2);
    isolation: isolate;
  }
  /* A genre's cover carries its own big name: blurred, it is a colour and no text under the label.
     Larger than the tile, so the blur's soft edge stays outside. */
  .bg {
    position: absolute;
    inset: -16px;
    z-index: -2;
    background-size: cover;
    background-position: center;
    filter: blur(10px);
    transition: transform 0.3s ease;
  }
  /* Dark enough everywhere for white text on any picture, even a white one, and a label that
     wraps to the top of a narrow tile (≥ 4.5:1, categoryTile.test.ts). */
  .tile::after {
    content: "";
    position: absolute;
    inset: 0;
    z-index: -1;
    background: linear-gradient(rgb(0 0 0 / 0.6), rgb(0 0 0 / 0.72));
  }
  .tile:hover .bg {
    transform: scale(1.06);
  }
  .name {
    font-size: 1.15rem;
    font-weight: 700;
    line-height: 1.15;
    text-shadow: 0 1px 6px rgb(0 0 0 / 0.4);
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .count {
    font-size: 0.8rem;
    opacity: 0.9;
  }
</style>
