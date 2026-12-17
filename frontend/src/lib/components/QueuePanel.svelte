<script lang="ts">
  import { duration } from "../format";
  import { player } from "../player.svelte";
  import * as Q from "../queue";
  import Cover from "./Cover.svelte";
  import Icon from "./Icon.svelte";
  import VirtualList from "./VirtualList.svelte";
  import { navigate } from "../router.svelte";
  import { t } from "../i18n.svelte";
  import { openMenu, toast } from "../ui.svelte";
  import { tick } from "svelte";
  import { reorderActions } from "../reorder";

  const upcoming = $derived(Q.upcoming(player.queue));
  const current = $derived(player.current);
  const source = $derived(player.source);

  /** "Remove from queue" in the menu: the queue may have changed while the menu was open. */
  function removeLater(orderPos: number, trackId: number) {
    const at = Q.findUpcoming(player.queue, orderPos, trackId);
    if (at !== null) player.remove(at);
  }

  /** "Move up" and the like in the menu: the queue may have changed while the menu was open, so the
   * entry is looked up again, and the move goes by where it is now. */
  async function moveLater(orderPos: number, trackId: number, to: number) {
    const at = Q.findUpcoming(player.queue, orderPos, trackId);
    if (at === null) return;
    const first = player.queue.pos + 1;
    const target = Math.min(Math.max(to, first), player.queue.order.length - 1);
    // The title comes from the entry itself: another device's queue changes only once it reports back.
    const title = Q.upcoming(player.queue).find((u) => u.orderPos === at)?.track.title ?? "";
    player.move(at, target);
    toast(t("„{title}“ auf Platz {n} verschoben", { title, n: target - first + 1 }));
    // The menu gave the focus back to the button of the old row; it follows the track (on another
    // device's queue once the new order has arrived).
    await tick();
    await new Promise((r) => setTimeout(r, 300));
    document.querySelector<HTMLElement>(`.panel [data-more="${target - first}"]`)?.focus();
  }

  /** The row's menu (right-click, menu key or the "…" button). */
  function openRowMenu(e: MouseEvent, i: number) {
    const u = upcoming[i];
    // Positions are counted from the first upcoming entry; `to` is relative to it as well.
    const first = player.queue.pos + 1;
    openMenu(
      e,
      {
        kind: "tracks",
        tracks: [u.track],
        remove: () => removeLater(u.orderPos, u.track.id),
        actions: reorderActions(i, upcoming.length, (to) => moveLater(u.orderPos, u.track.id, first + to)),
      },
      u.track.title,
    );
  }

  /** To the page the queue was started from; on phones the queue covers it, so it closes. */
  function openSource() {
    if (!source?.path) return;
    if (matchMedia("(max-width: 860px)").matches) player.queueOpen = false;
    navigate(source.path);
  }
</script>

<aside class="panel" aria-label={t("Warteschlange")}>
  <header>
    <button class="icon-btn back" aria-label={t("Zurück")} onclick={() => (player.queueOpen = false)}><Icon name="back" /></button>
    <h2>{t("Warteschlange")}</h2>
    <button class="icon-btn close" aria-label={t("Schließen")} onclick={() => (player.queueOpen = false)}><Icon name="close" /></button>
  </header>
  {#if source}
    <div class="label">{t("Gestartet von")}</div>
    <div class="item now">
      <div class="meta">
        <div class="a">{source.kind}</div>
        <div class="t src">{source.name}</div>
      </div>
      {#if source.path}<button class="btn" onclick={openSource}>{t("Öffnen")}</button>{/if}
    </div>
  {/if}
  {#if current}
    <div class="label">{t("Läuft gerade")}</div>
    <div class="item now">
      <div class="thumb"><Cover hash={current.cover} size={64} /></div>
      <div class="meta">
        <div class="t">{current.title}</div>
        <div class="a">{current.artist}</div>
      </div>
      <span class="d">{duration(current.duration_ms)}</span>
    </div>
  {/if}
  <div class="label">{t("Als Nächstes")}{upcoming.length ? ` · ${upcoming.length}` : ""}</div>
  <div class="list">
    {#if upcoming.length}
      <VirtualList count={upcoming.length} rowHeight={56} label={t("Als Nächstes")}>
        {#snippet row(i)}
          {@const u = upcoming[i]}
          <div class="item">
            <button
              class="hit"
              onclick={() => player.jump(u.orderPos)}
              oncontextmenu={(e) => openRowMenu(e, i)}
              aria-label={t("{title} abspielen", { title: u.track.title })}
            >
              <div class="thumb"><Cover hash={u.track.cover} size={64} /></div>
              <div class="meta">
                <div class="t">{u.track.title}</div>
                <div class="a">{u.track.artist}</div>
              </div>
            </button>
            <button
              class="icon-btn rm"
              title={t("Mehr")}
              aria-label={t("Mehr zu {title}", { title: u.track.title })}
              aria-haspopup="menu"
              aria-expanded="false"
              data-more={i}
              onclick={(e) => openRowMenu(e, i)}
            >
              <Icon name="more" size={16} />
            </button>
            <button class="icon-btn rm" aria-label={t("Entfernen")} onclick={() => player.remove(u.orderPos)}><Icon name="close" size={16} /></button>
          </div>
        {/snippet}
      </VirtualList>
    {:else}
      <p class="empty">{t("Danach ist Schluss. Füge Titel mit")} <Icon name="plus" size={14} /> {t("hinzu.")}</p>
    {/if}
  </div>
</aside>

<style>
  .panel {
    display: flex;
    flex-direction: column;
    height: 100%;
    background: var(--surface-0);
    border-left: 1px solid var(--line);
    width: min(380px, 100vw);
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 16px 12px 8px 20px;
  }
  h2 {
    font-size: 1.05rem;
    margin: 0;
  }
  .label {
    padding: 12px 20px 6px;
    color: var(--text-muted);
    font-size: 0.78rem;
    text-transform: uppercase;
    letter-spacing: 0.06em;
  }
  .list {
    flex: 1;
    min-height: 0;
  }
  .item {
    display: flex;
    align-items: center;
    gap: 8px;
    height: 56px;
    padding: 0 8px 0 12px;
  }
  .item.now {
    padding: 0 20px;
    gap: 12px;
  }
  .hit {
    display: flex;
    align-items: center;
    gap: 12px;
    flex: 1;
    min-width: 0;
    border: 0;
    background: none;
    color: inherit;
    font: inherit;
    text-align: left;
    padding: 4px 8px;
    border-radius: var(--radius-sm);
    cursor: pointer;
  }
  @media (hover: hover) {
    .hit:hover {
      background: var(--surface-1);
    }
  }
  .thumb {
    width: 40px;
    flex: none;
  }
  .meta {
    min-width: 0;
    flex: 1;
  }
  .t,
  .a {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .now .t {
    color: var(--accent);
  }
  .now .t.src {
    color: var(--text);
    font-weight: 600;
  }
  .a,
  .d {
    color: var(--text-muted);
    font-size: 0.85rem;
  }
  .rm {
    opacity: 0;
  }
  .item:hover .rm,
  .rm:focus-visible {
    opacity: 1;
  }
  .empty {
    padding: 8px 20px;
    color: var(--text-faint);
    font-size: 0.9rem;
  }
  .back {
    display: none;
  }
  /* Phones: a page of its own over the current one, with a way back like the detail pages. */
  @media (max-width: 860px) {
    .panel {
      width: 100%;
      border-left: 0;
      background: var(--bg);
      animation: slide-in 0.22s cubic-bezier(0.2, 0.8, 0.25, 1);
    }
    header {
      justify-content: flex-start;
      gap: 8px;
      height: var(--top-h);
      padding: 0 16px 0 8px;
    }
    h2 {
      font-size: 1.15rem;
    }
    .back {
      display: grid;
    }
    .close {
      display: none;
    }
  }
  @keyframes slide-in {
    from {
      transform: translateX(40%);
      opacity: 0;
    }
  }
  /* No hover on touch screens: the remove buttons stay visible. */
  @media (hover: none) {
    .rm {
      opacity: 1;
    }
  }
</style>
