<script lang="ts">
  // All the playlists in the user's collection on one page: Lieblingssongs, their own and shared
  // ones, and the lists audium made that they saved (mixes, charts). The start page and the sidebar
  // show only the first few; both link here.
  import "../lib/i18n/en.playlistImport";
  import { byAudium, byLine, subLine } from "../lib/owner";
  import ImportPlaylist from "../lib/components/ImportPlaylist.svelte";
  import { can } from "../lib/source.svelte";
  import CardPlay from "../lib/components/CardPlay.svelte";
  import Cover from "../lib/components/Cover.svelte";
  import Icon from "../lib/components/Icon.svelte";
  import PlaylistCover from "../lib/components/PlaylistCover.svelte";
  import { plural } from "../lib/format";
  import { pageTitle } from "../lib/headerTitle.svelte";
  import { keepScroll } from "../lib/keepScroll";
  import { loadPlaylists, mine, newPlaylistFlow } from "../lib/mine.svelte";
  import { peek } from "../lib/peek";
  import { playAuto, playFavorites, playPlaylist } from "../lib/playPlaylist";
  import { href, navigate } from "../lib/router.svelte";
  import { isDemo } from "../lib/session.svelte";
  import { openMenu, toast } from "../lib/ui.svelte";
  import { longPressMenu } from "../lib/longPress";
  import { t } from "../lib/i18n.svelte";
  import { fileDrop } from "../lib/playlistImport";

  // The card under the pointer or with the focus: only it has the play button (peek.ts).
  let pointed = $state<Record<string, boolean>>({});
  const point = (key: string, on: boolean) => (pointed[key] = on);
  const failed = () => toast(t("Fehlgeschlagen"));

  async function newPlaylist() {
    const pl = await newPlaylistFlow();
    if (pl) navigate(`/playlists/${pl.id}`);
  }

  // "Importieren": a playlist from a file (M3U8, CSV, XSPF), matched with the library first.
  let importing = $state(false);
  let dropped = $state<File | null>(null);
  let over = $state(false);
  const canImport = $derived(!isDemo() && can("users") && can("edit"));
  const zone = fileDrop({
    enabled: () => canImport,
    onactive: (on) => (over = on),
    onfile: (file) => {
      if (importing) return; // the dialog takes the file itself
      dropped = file;
      importing = true;
    },
  });
  async function imported(pl: { id: number } | null) {
    importing = false;
    dropped = null;
    if (!pl) return;
    await loadPlaylists();
    navigate(`/playlists/${pl.id}`);
  }
</script>

<svelte:window ondragenter={zone.enter} ondragleave={zone.leave} ondragover={zone.over} ondrop={zone.drop} />

<div class="page" use:keepScroll>
  <div class="head">
    <h1 use:pageTitle={t("Playlists")}>{t("Playlists")}</h1>
    {#if !isDemo()}
      <span class="actions">
        {#if can("users") && can("edit")}
          <button class="btn small" onclick={() => (importing = true)}><Icon name="upload" size={16} /> {t("Importieren")}</button>
        {/if}
        <button class="btn small" onclick={newPlaylist}><Icon name="plus" size={16} /> {t("Neu")}</button>
      </span>
    {/if}
  </div>

  <ul class="lists" aria-label={t("Playlists")}>
    <li>
      <a class="list" href={href("/favorites")} use:peek={(on) => point("favorites", on)}>
        <span class="art fav" style="position:relative">
          <Icon name="heart" size={22} filled />
          {#if pointed.favorites}<CardPlay cover ref="favorites" name={t("Lieblingssongs")} start={() => playFavorites().catch(failed)} />{/if}
        </span>
        <span class="meta"><strong>{t("Lieblingssongs")}</strong><small>{plural(mine.favoriteTracks.size, "Titel", "Titel")}</small></span>
      </a>
    </li>
    {#each mine.playlists as p (p.id)}
      <li>
        <a
          class="list"
          href={href(`/playlists/${p.id}`)}
          use:longPressMenu
          oncontextmenu={(e) => openMenu(e, { kind: "playlist", playlist: p }, p.name)}
          use:peek={(on) => point(`playlist:${p.id}`, on)}
        >
          <span class="art" style="position:relative">
            <PlaylistCover playlist={p} size={64} />
            {#if pointed[`playlist:${p.id}`]}<CardPlay cover ref="playlist:{p.id}" name={p.name} start={() => playPlaylist(p).catch(failed)} />{/if}
          </span>
          <span class="meta">
            <strong>{p.name}</strong>
            <small>{subLine(byLine(p), p.item_count)}</small>
          </span>
        </a>
      </li>
    {/each}
    <!-- Saved mixes and charts follow audium's list; one that is gone from the server has no page. -->
    {#each mine.subscriptions as s (s.key)}
      {#if s.auto_id !== null}
        {@const autoId = s.auto_id}
        <li>
          <a class="list" href={href(`/discover/${autoId}`)} use:peek={(on) => point(s.key, on)}>
            <span class="art" style="position:relative">
              <Cover hash={s.cover} size={64} />
              {#if pointed[s.key]}<CardPlay cover ref="auto:{autoId}" name={s.name} start={() => playAuto(autoId, s.name).catch(failed)} />{/if}
            </span>
            <span class="meta">
              <strong>{s.name}</strong>
              <small>{subLine(byAudium(), s.item_count)}</small>
            </span>
          </a>
        </li>
      {/if}
    {/each}
  </ul>
  {#if importing}<ImportPlaylist file={dropped} ondone={imported} />{/if}
  {#if over && !importing}
    <div class="drop-hint" aria-hidden="true"><Icon name="upload" size={36} /> {t("Zum Importieren loslassen")}</div>
  {/if}
  {#if mine.playlistsLoaded && !mine.playlists.length && !mine.subscriptions.length}
    <p class="empty">{t("Noch keine Playlists.")}</p>
  {/if}
</div>

<style>
  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px 12px;
    flex-wrap: wrap; /* the title and both buttons do not fit side by side in 320 px */
    margin: 12px 24px 14px;
  }
  h1 {
    font-size: 1.5rem;
    margin: 0;
  }
  .actions {
    display: flex;
    gap: 8px;
  }
  .drop-hint {
    position: fixed;
    inset: 12px;
    z-index: 50;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 10px;
    border: 3px dashed var(--accent);
    border-radius: 16px;
    background: color-mix(in srgb, var(--surface-0) 88%, transparent);
    font-size: 1.1rem;
    font-weight: 600;
    pointer-events: none;
  }
  .small {
    height: 32px;
    padding: 0 12px;
    font-size: 0.85rem;
  }
  .lists {
    list-style: none;
    margin: 0;
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
    gap: 10px;
    padding: 0 24px 24px;
  }
  .lists li {
    min-width: 0;
  }
  .list {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 8px;
    border-radius: var(--radius-sm);
    background: var(--surface-1);
    color: inherit;
    text-decoration: none;
    min-width: 0;
  }
  @media (hover: hover) {
    .list:hover {
      background: var(--surface-2);
    }
  }
  .art {
    width: 48px;
    flex: none;
  }
  .art.fav {
    height: 48px;
    border-radius: 6px;
    display: grid;
    place-items: center;
    background: var(--accent);
    color: var(--accent-contrast);
  }
  .meta {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  .meta strong,
  .meta small {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .meta strong {
    font-weight: 550;
  }
  .meta small {
    color: var(--text-muted);
  }
  @media (max-width: 560px) {
    .head {
      margin: 8px 16px 10px;
    }
    .lists {
      grid-template-columns: 1fr 1fr;
      padding: 0 16px 20px;
      gap: 8px;
    }
  }
</style>
