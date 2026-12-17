<script lang="ts">
  import { can } from "../lib/source.svelte";
  import { byLine } from "../lib/owner";
  import { tick, untrack } from "svelte";
  import { ApiError, del, get, patch, post, put, type Page, type Playlist, type PlaylistItem, type Rule } from "../lib/api";
  import RuleEditor from "../lib/components/RuleEditor.svelte";
  import NewPlaylist from "../lib/components/NewPlaylist.svelte";
  import CoverPicker from "../lib/components/CoverPicker.svelte";
  import PlaylistCover from "../lib/components/PlaylistCover.svelte";
  import PlaylistHeader from "../lib/components/PlaylistHeader.svelte";
  import { playlistActions } from "../lib/playlistActions";
  import Icon from "../lib/components/Icon.svelte";
  import PlayToggle from "../lib/components/PlayToggle.svelte";
  import ShuffleToggle from "../lib/components/ShuffleToggle.svelte";
  import TrackRow from "../lib/components/TrackRow.svelte";
  import TrackListHead from "../lib/components/TrackListHead.svelte";
  import VirtualList from "../lib/components/VirtualList.svelte";
  import { longDuration, plural } from "../lib/format";
  import { reorderActions } from "../lib/reorder";
  import { hasFixedTracks, loadPlaylists, mine } from "../lib/mine.svelte";
  import { keptList } from "../lib/paged.svelte";
  import { player } from "../lib/player.svelte";
  import { navigate, recallEntry, rememberEntry } from "../lib/router.svelte";
  import { openMenu, promptText, toast, ui } from "../lib/ui.svelte";
  import DownloadStatusImpl from "../lib/components/DownloadStatus.svelte";
  // The app's only: the constant leaves it out of the web build.
  const DownloadStatus = import.meta.env.VITE_AUDIUM_APP === "1" ? DownloadStatusImpl : null;
  import { t } from "../lib/i18n.svelte";
  import { isDemo } from "../lib/session.svelte";

  let { id }: { id: string } = $props();
  const pid = $derived(Number(id));
  const PLAY_LIMIT = 2000;

  let meta = $state<Playlist | null>(untrack(() => recallEntry<Playlist>(`playlist:${id}`)) ?? null);
  let error = $state<string | null>(null);
  let loadedVersion = $state(0);
  let reloads = $state(0);
  let dragFrom = $state<number | null>(null);
  let dropAt = $state<{ index: number; below: boolean } | null>(null);

  const list = $derived.by(() => {
    void reloads;
    return keptList<PlaylistItem>(
      `playlist:${pid}:items`,
      (offset, limit, signal) =>
        get<{ items: PlaylistItem[]; total: number; version: number }>(`/playlists/${pid}/items`, { offset, limit }, signal).then((r): Page<PlaylistItem> => ({
          items: r.items,
          total: r.total,
          next_cursor: null,
        })),
      200,
    );
  });

  async function loadMeta() {
    try {
      meta = await get<Playlist>(`/playlists/${pid}`);
      rememberEntry(`playlist:${id}`, meta);
      loadedVersion = meta.version;
      error = null;
    } catch (e) {
      meta = null;
      error = e instanceof ApiError && e.status === 404 ? t("Diese Playlist gibt es nicht (mehr) oder sie ist nicht für dich freigegeben.") : String(e);
    }
  }

  function reload() {
    reloads++;
    loadMeta();
  }

  $effect(() => {
    void pid;
    loadMeta();
  });

  // Live updates: someone else (or this user in another tab) changed the playlist.
  // Only the announcement is tracked; reload() itself must not become a dependency.
  let seenResync = mine.resync;
  $effect(() => {
    const announced = mine.changed[pid] ?? 0;
    const resync = mine.resync;
    if (!loadedVersion) return; // first load still running
    if (announced > loadedVersion || resync !== seenResync) {
      seenResync = resync;
      untrack(reload);
    }
  });

  const isSmart = $derived(meta?.kind === "smart");
  // Smart playlists and Rewinds are filled by audium: no manual add/remove/reorder.
  const isFixed = $derived(!!meta && hasFixedTracks(meta));
  const canEdit = $derived((meta?.role === "owner" || meta?.role === "editor") && !isFixed && !isDemo());
  let editingRule = $state(false);
  let editing = $state(false);
  let pickingCover = $state(false);

  async function changeCover(request: Promise<Playlist>) {
    const p = await request;
    meta = p;
    loadedVersion = p.version;
    loadPlaylists();
  }

  async function saveRule(_name: string, rule: Rule) {
    await patch(`/playlists/${pid}`, { rule });
    editingRule = false;
    reload();
    loadPlaylists();
  }
  const isOwner = $derived(meta?.role === "owner" && !isDemo());

  // Each entry's place in the queue it was last played in (missing files are left out of it), so
  // the row that plays is the one animated even when the playlist holds the track twice.
  let queueIndex = $state(new Map<number, number>());

  /** `index` null: no particular track first (with `shuffle`, a random one). */
  async function play(index: number | null = null, shuffle: boolean | null = null) {
    const items = await list.slice(0, Math.min(list.total ?? PLAY_LIMIT, PLAY_LIMIT));
    const playable = items.filter((i) => i.available);
    if (!playable.length) return;
    const start =
      index === null
        ? null
        : Math.max(
            0,
            playable.findIndex((i) => i.item_id === items[index]?.item_id),
          );
    queueIndex = new Map(playable.map((item, i) => [item.item_id, i]));
    player.playTracks(
      playable.map((i) => i.track),
      start,
      shuffle,
      meta && { kind: "Playlist", name: meta.name, path: `/playlists/${pid}`, ref: `playlist:${pid}` },
    );
  }

  async function act(fn: () => Promise<unknown>, done?: string) {
    try {
      await fn();
      if (done) toast(done);
      reload();
      loadPlaylists();
    } catch (e) {
      toast(e instanceof ApiError ? e.message : t("Fehlgeschlagen"));
    }
  }

  async function rename() {
    const name = await promptText(t("Playlist umbenennen"), meta?.name ?? "", t("Speichern"));
    if (name) act(() => patch(`/playlists/${pid}`, { name }));
  }

  async function describe() {
    const description = await promptText(t("Beschreibung"), meta?.description ?? "", t("Speichern"));
    if (description !== null) act(() => patch(`/playlists/${pid}`, { description }));
  }

  async function remove() {
    if (!confirm(t("„{name}“ wirklich löschen? Das kann nicht rückgängig gemacht werden.", { name: meta?.name ?? "" }))) return;
    try {
      await del(`/playlists/${pid}`);
      await loadPlaylists();
      navigate("/", { replace: true });
      toast(t("Playlist gelöscht"));
    } catch (e) {
      toast(e instanceof ApiError ? e.message : t("Fehlgeschlagen"));
    }
  }

  async function leave() {
    await post(`/playlists/${pid}/leave`);
    await loadPlaylists();
    navigate("/", { replace: true });
  }

  const removeItem = (item: PlaylistItem) => act(() => post(`/playlists/${pid}/items/remove`, { item_ids: [item.item_id] }), "Entfernt");

  // What the header's "…" menu offers beyond playing and queueing.
  const headerActions = () =>
    playlistActions(
      {
        isOwner,
        isSmart,
        isFixed,
        canShare: can("users"),
        canFilter: can("analysis"),
        canLeave: !isDemo() && (meta?.role !== "viewer" || meta?.visibility !== "users"),
      },
      {
        share: () => (ui.share = { playlistId: pid }),
        rule: () => (editingRule = true),
        edit: () => (editing = true),
        rename,
        describe,
        remove,
        leave,
      },
    );

  // --- reordering from the menu (editors), the alternative to dragging ---------------------------

  /** Move the item at `from` so that it ends up at `to`. The neighbour it goes behind may be on a
   * page that is not loaded yet, so it is fetched. */
  async function moveTo(from: number, to: number) {
    const moving = list.get(from);
    if (!moving || from === to) return;
    // Behind the item before the target slot, counted without the moving one.
    const afterIndex = to < from ? to - 1 : to;
    const after = afterIndex >= 0 ? (await list.slice(afterIndex, 1))[0] : null;
    const said = t("„{title}“ auf Platz {n} verschoben", { title: moving.track.title, n: to + 1 });
    await act(() => post(`/playlists/${pid}/items/${moving.item_id}/move`, { after_item_id: after?.item_id ?? null }), said);
    await tick();
    document.querySelector<HTMLElement>(`[data-row="${to}"] [aria-haspopup="menu"]`)?.focus();
  }

  // --- drag & drop reordering (editors) -------------------------------------------------------

  function onDragStart(e: DragEvent, index: number) {
    if (!canEdit) return;
    dragFrom = index;
    e.dataTransfer!.effectAllowed = "move";
    e.dataTransfer!.setData("text/plain", String(index));
  }

  function onDragOver(e: DragEvent, index: number) {
    if (dragFrom === null) return;
    e.preventDefault();
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    dropAt = { index, below: e.clientY > r.top + r.height / 2 };
  }

  async function onDrop(e: DragEvent) {
    e.preventDefault();
    const from = dragFrom;
    const at = dropAt;
    dragFrom = null;
    dropAt = null;
    if (from === null || !at) return;
    const moving = list.get(from);
    // Target slot: behind the row we dropped below, or behind the one before the row we dropped above.
    let afterIndex = at.below ? at.index : at.index - 1;
    if (afterIndex === from) return; // dropped onto itself
    let after = afterIndex >= 0 ? list.get(afterIndex) : null;
    if (after?.item_id === moving?.item_id) after = afterIndex - 1 >= 0 ? list.get(afterIndex - 1) : null;
    if (!moving) return;
    if (!at.below && at.index === from + 1) return; // already there
    act(() => post(`/playlists/${pid}/items/${moving.item_id}/move`, { after_item_id: after?.item_id ?? null }));
  }
</script>

{#if error}
  <div class="page"><p class="empty">{error}</p></div>
{:else if meta}
  <VirtualList count={list.total ?? 0} rowHeight={56} onrange={(s, e) => list.ensure(s, e)} label={t("Titel der Playlist")} keep="playlist:{id}">
    {#snippet header()}
      <!-- Covers are kept by a server; the device's playlists show their first track's. -->
      <PlaylistHeader name={meta!.name} description={meta!.description} onCover={isOwner && can("users") ? () => (pickingCover = true) : undefined}>
        {#snippet cover()}<PlaylistCover playlist={meta!} />{/snippet}
        {#snippet kind()}
          {isSmart ? t("Smart-Playlist") : t("Playlist")}{#if meta!.visibility === "users"}
            {t("· für alle sichtbar")}{/if} · {byLine(meta!)}
        {/snippet}
        {#snippet by()}
          {plural(meta!.item_count, "Titel", "Titel")}{#if meta!.duration_ms}, {longDuration(meta!.duration_ms)}{/if}
          {#if meta!.role === "editor"}
            {t("· du kannst bearbeiten")}{:else if meta!.role === "viewer"}
            {t("· nur ansehen")}{/if}
        {/snippet}
        {#snippet actions()}
          <PlayToggle ref="playlist:{pid}" disabled={!meta!.item_count} start={() => play()} />
          <ShuffleToggle ref="playlist:{pid}" disabled={!meta!.item_count} start={() => play(null, true)} />
          <button
            class="icon-btn"
            title={t("Mehr")}
            aria-label={t("Mehr zu {title}", { title: meta!.name })}
            aria-haspopup="menu"
            aria-expanded="false"
            onclick={(e) => openMenu(e, { kind: "playlist", playlist: meta!, actions: headerActions() }, meta!.name)}
          >
            <Icon name="more" size={20} />
          </button>
          {#if DownloadStatus}<DownloadStatus subject={{ kind: "playlist", playlist: meta! }} key="playlist:{pid}" />{/if}
        {/snippet}
      </PlaylistHeader>
      {#if meta!.item_count === 0}
        <p class="empty">
          {t("Noch leer. Füge Titel über das")}
          <Icon name="more" size={14} />{t("-Menü bei einem Titel oder Album hinzu.")}
        </p>
      {/if}
    {/snippet}
    {#snippet columns()}
      {#if list.total}
        <!-- The rows start after the grip (16px) where the playlist can be edited. -->
        <TrackListHead inset={canEdit ? "0 16px 0 20px" : "0 16px 0 4px"} actions={canEdit ? 3 : 2} />
      {/if}
    {/snippet}
    {#snippet row(i)}
      {@const item = list.get(i)}
      <div
        class="pad"
        data-row={i}
        class:drop-above={dropAt?.index === i && !dropAt.below}
        class:drop-below={dropAt?.index === i && dropAt.below}
        class:dragging={dragFrom === i}
        draggable={canEdit && !!item}
        ondragstart={(e) => onDragStart(e, i)}
        ondragover={(e) => onDragOver(e, i)}
        ondragleave={() => dropAt?.index === i && (dropAt = null)}
        ondrop={onDrop}
        ondragend={() => ((dragFrom = null), (dropAt = null))}
        role="presentation"
      >
        {#if canEdit && item}<span class="grip" aria-hidden="true"><Icon name="drag" size={16} /></span>{/if}
        <div class="track">
          <TrackRow
            track={item?.track}
            source="playlist:{pid}"
            index={item ? queueIndex.get(item.item_id) : undefined}
            number={i + 1}
            unavailable={item ? !item.available : false}
            auto={!isFixed && !!item?.auto}
            onplay={() => play(i)}
            onremove={canEdit && item ? () => removeItem(item) : undefined}
            menuActions={canEdit && item && (list.total ?? 0) > 1 ? () => reorderActions(i, list.total ?? 0, (to) => moveTo(i, to)) : undefined}
          />
        </div>
      </div>
    {/snippet}
  </VirtualList>
{:else}
  <div class="page"></div>
{/if}

{#if pickingCover && meta}
  <CoverPicker
    preset={meta.cover_preset}
    custom={meta.cover_source !== "auto"}
    resetLabel={t("Cover des ersten Titels")}
    choosePreset={(n) => changeCover(put<Playlist>(`/playlists/${pid}/cover`, { preset: n }))}
    upload={(image) => changeCover(post<Playlist>(`/playlists/${pid}/cover`, image))}
    reset={() => changeCover(put<Playlist>(`/playlists/${pid}/cover`, { preset: null }))}
    onclose={() => (pickingCover = false)}
  />
{/if}

{#if editing && meta}
  <NewPlaylist
    playlist={meta}
    ondone={(pl) => {
      editing = false;
      if (pl && pl.version !== meta?.version) {
        reload();
        loadPlaylists();
      }
    }}
  />
{/if}

{#if editingRule && meta?.rule}
  <RuleEditor
    title={t("Regel von „{name}“", { name: meta.name })}
    initial={meta.rule as Rule}
    askName={false}
    onsave={saveRule}
    onclose={() => (editingRule = false)}
  />
{/if}

<style>
  .pad {
    position: relative;
    display: flex;
    align-items: center;
    height: 100%;
    padding: 0 16px 0 4px;
  }
  .grip {
    width: 16px;
    color: var(--text-faint);
    cursor: grab;
    opacity: 0;
  }
  .pad:hover .grip {
    opacity: 1;
  }
  .track {
    flex: 1;
    min-width: 0;
    height: 100%;
  }
  .dragging {
    opacity: 0.4;
  }
  .drop-above::before,
  .drop-below::after {
    content: "";
    position: absolute;
    left: 16px;
    right: 16px;
    height: 2px;
    background: var(--accent);
  }
  .drop-above::before {
    top: 0;
  }
  .drop-below::after {
    bottom: 0;
  }
</style>
