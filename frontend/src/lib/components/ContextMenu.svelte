<script lang="ts">
  import { can, ownCovers } from "../source.svelte";
  import DownloadMenuEntry from "./DownloadMenuEntry.svelte";
  // Downloads are the app's: the constant leaves the entry (and what it loads) out of the web build.
  const DownloadEntry = import.meta.env.VITE_AUDIUM_APP === "1" ? DownloadMenuEntry : null;
  // The context menu of tracks, albums, artists and playlists, opened by a … button, a right-click
  // or the context menu key: play, queue, add to a playlist, favorite, go to. Rendered once in App.
  // Wide screens get a popover next to the mouse or button; phones a sheet that rises from the bottom.
  import { tick, untrack } from "svelte";
  import { cubicOut } from "svelte/easing";
  import { fade } from "svelte/transition";
  import type { Track } from "../api";
  import { moveFocus, placeMenu } from "../contextMenu";
  import { inModal } from "../modalFocus";
  import { swallowNextClick } from "../swallowClick";
  import { tracksOf } from "../menuTracks";
  import { addToPlaylistAndSay, createPlaylist, editable, mine, toggleFavorite, toggleFavoriteOf } from "../mine.svelte";
  import { isDemo, session } from "../session.svelte";
  import { player } from "../player.svelte";
  import { radioPath } from "../radio";
  import { navigate } from "../router.svelte";
  import { promptText, toast, ui, type MenuAction, type MenuSubject } from "../ui.svelte";
  import Cover from "./Cover.svelte";
  import Icon from "./Icon.svelte";
  import PlaylistCover from "./PlaylistCover.svelte";
  import { t } from "../i18n.svelte";

  const phone = typeof matchMedia === "function" ? matchMedia("(max-width: 860px)") : null;
  const reducedMotion = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;
  // A sheet pulled down this far, or flicked down this fast (px/ms), closes.
  // Admins only (the server checks it again): the others do not even see the entries for it.
  const isAdmin = () => can("admin") && session.user?.role === "admin" && !isDemo();
  const CLOSE_DRAG_PX = 90;
  const CLOSE_VELOCITY = 0.5;

  let el: HTMLDivElement | undefined = $state();
  let sub = $state(false);
  const menu = $derived(ui.menu);
  const open = $derived(!!ui.menu);
  // Decided when the menu opens.
  const sheet = $derived(open && !!phone?.matches);
  // A playlist's menu does not offer the playlist itself: that would double its tracks.
  const lists = $derived(menu ? editable().filter((p) => !(menu.subject.kind === "playlist" && menu.subject.playlist.id === p.id)) : []);
  const tracks = $derived(menu?.subject.kind === "tracks" ? menu.subject : null);
  const single = $derived(tracks && tracks.tracks.length === 1 ? tracks.tracks[0] : null);

  // Next to the mouse or button, on screen. The size is measured once the entries are there
  // (before the browser paints), so the menu can open upwards near the bottom edge.
  let size = $state({ width: 260, height: 440 });
  const pos = $derived(menu ? placeMenu(menu.anchor, size, { width: window.innerWidth, height: window.innerHeight }) : { left: 0, top: 0 });
  $effect(() => {
    void sub;
    if (menu && !sheet && el) size = { width: el.offsetWidth, height: el.offsetHeight };
  });

  function focusFirst() {
    el?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }

  /** Arrow keys, Home and End move through the entries; Tab leaves the menu; ArrowLeft leaves
   * the list of playlists (Escape too, see below). */
  function onKeydown(e: KeyboardEvent) {
    if (e.key === "Tab") {
      e.preventDefault();
      ui.menu = null;
      return;
    }
    if (e.key === "ArrowLeft" && sub) {
      e.preventDefault();
      showSub(false);
      return;
    }
    // Into the list of playlists, as menus do (Enter does too).
    if (e.key === "ArrowRight" && !sub && (document.activeElement as HTMLElement | null)?.getAttribute("aria-haspopup")) {
      e.preventDefault();
      (document.activeElement as HTMLElement).click();
      return;
    }
    const items = [...(el?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
    const next = moveFocus(e.key, items.indexOf(document.activeElement as HTMLElement), items.length);
    if (next === null) return;
    e.preventDefault();
    items[next].focus();
  }

  /** Into the list of playlists (focus on "back") and out again (focus on the entry that led there). */
  async function showSub(on: boolean) {
    sub = on;
    await tick();
    if (sheet && !menu?.keyboard) return;
    const entry = on ? null : el?.querySelector<HTMLElement>('[role="menuitem"][aria-haspopup]');
    if (entry) entry.focus();
    else focusFirst();
  }

  // Closed by "go to": the focus stays where the new page puts it. Closed by a click somewhere
  // else: the focus goes there, so the page does not scroll back to where the menu came from.
  let leftPage = false;
  let clickedAway = false;

  // The sheet has a history entry of its own, so "back" (the system's swipe back too) closes it
  // and leaves what is under it, the now playing view included, as it was.
  let inHistory = false;
  let leaving: Promise<void> = Promise.resolve();

  $effect(() => {
    if (!open) {
      sub = false;
      return;
    }
    drag = 0;
    if (sheet) {
      history.pushState({ ...(history.state ?? {}), sheet: true }, "", window.location.href);
      inHistory = true;
    }
    const { returnFocus, opener, keyboard } = untrack(() => ui.menu!);
    const node = untrack(() => el);
    leftPage = false;
    clickedAway = false;
    // A sheet opened by touch leaves the focus where it is; from the keyboard it takes it.
    if (!sheet || keyboard) untrack(focusFirst);
    opener?.setAttribute("aria-expanded", "true");
    const close = (e: Event) => {
      if (el && e.target instanceof Node && el.contains(e.target)) return;
      clickedAway = true;
      // The tap that closes the sheet is not a press on what is behind it (a track would start playing).
      if (sheet) swallowNextClick();
      ui.menu = null;
    };
    // Escape goes back from the list of playlists first, then closes.
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (sub) showSub(false);
      else ui.menu = null;
    };
    const back = () => {
      if (!inHistory || history.state?.sheet) return;
      inHistory = false;
      ui.menu = null;
    };
    setTimeout(() => {
      document.addEventListener("pointerdown", close);
    });
    // At once, not with the click-away listener: an Escape right after opening must close the menu too.
    document.addEventListener("keydown", esc);
    window.addEventListener("popstate", back);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", esc);
      window.removeEventListener("popstate", back);
      opener?.setAttribute("aria-expanded", "false");
      // Escape, Tab or an entry: the focus goes back to where the menu came from.
      const focused = document.activeElement;
      const lost = !focused || focused === document.body || !focused.isConnected || !!node?.contains(focused);
      if (!leftPage && !clickedAway && lost && returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
      // Closed some other way than "back": take its history entry away again.
      if (inHistory) {
        inHistory = false;
        leaving = new Promise((resolve) => window.addEventListener("popstate", () => resolve(), { once: true }));
        history.back();
      }
    };
  });

  /** Closes the menu; resolves once its history entry is gone, so a navigation lands after it. */
  async function done(text?: string) {
    ui.menu = null;
    if (text) toast(text);
    await tick();
    await leaving;
  }

  async function go(path: string) {
    leftPage = true;
    await done();
    navigate(path);
  }

  /** Closes the menu, then hands the subject's tracks to `use` and says `text`. */
  async function withTracks(use: (tracks: Track[]) => void, text?: string) {
    const s = menu!.subject;
    done();
    try {
      const list = await tracksOf(s);
      if (!list.length) return;
      use(list);
      if (text) toast(text);
    } catch {
      toast(t("Fehlgeschlagen"));
    }
  }

  /** Plays an album or a playlist from the top, an artist's tracks by year (like their page). */
  function play(s: MenuSubject, shuffle: boolean | null = null) {
    if (s.kind === "artist") {
      done();
      const { id, name } = s.artist;
      player.playPool({ artist_id: id, sort: "year", order: "asc" }, null, shuffle, { kind: t("Künstler|einzeln"), name, path: `/artists/${id}` });
    } else if (s.kind === "album") {
      const { id, title } = s.album;
      withTracks((list) =>
        player.playTracks(list, shuffle ? null : 0, shuffle ?? false, { kind: "Album", name: title, path: `/albums/${id}`, ref: `album:${id}` }),
      );
    } else if (s.kind === "playlist") {
      const { id, name } = s.playlist;
      withTracks((list) => player.playTracks(list, null, shuffle, { kind: "Playlist", name, path: `/playlists/${id}`, ref: `playlist:${id}` }));
    }
  }

  async function addTo(id: number, name: string) {
    const s = menu!.subject;
    done();
    try {
      const list = await tracksOf(s);
      if (list.length)
        await addToPlaylistAndSay(
          id,
          name,
          list.map((t) => t.id),
        );
    } catch {
      toast(t("Hinzufügen fehlgeschlagen"));
    }
  }

  async function addToNew() {
    const s = menu!.subject;
    await done();
    const name = await promptText(t("Neue Playlist"), "", t("Erstellen"));
    if (!name) return;
    try {
      await createPlaylist(
        name,
        (await tracksOf(s)).map((t) => t.id),
      );
      toast(t("Playlist „{name}“ erstellt", { name }));
    } catch {
      toast(t("Fehlgeschlagen"));
    }
  }

  // --- pulling the sheet down ------------------------------------------------------------------
  let drag = $state(0);
  let pull: { y: number; samples: { y: number; t: number }[]; active: boolean } | null = null;

  function onTouchStart(e: TouchEvent) {
    if (e.touches.length !== 1) return;
    const scroller = (e.target as HTMLElement).closest(".body");
    // Inside the list only from its top, so scrolling it stays scrolling.
    if (scroller && scroller.scrollTop > 0) return;
    pull = { y: e.touches[0].clientY, samples: [], active: false };
  }
  function onTouchMove(e: TouchEvent) {
    if (!pull) return;
    const dy = e.touches[0].clientY - pull.y;
    if (!pull.active) {
      if (dy < 6) {
        if (dy < -6) pull = null; // an upward move scrolls the list
        return;
      }
      pull.active = true;
      pull.y = e.touches[0].clientY;
    }
    if (e.cancelable) e.preventDefault();
    pull.samples.push({ y: e.touches[0].clientY, t: e.timeStamp });
    while (pull.samples.length > 2 && e.timeStamp - pull.samples[0].t > 100) pull.samples.shift();
    drag = Math.max(0, e.touches[0].clientY - pull.y);
  }
  function onTouchEnd(e: TouchEvent) {
    const p = pull;
    pull = null;
    if (!p?.active) return;
    const first = p.samples[0];
    const last = p.samples[p.samples.length - 1];
    const velocity = first && last.t > first.t ? (last.y - first.y) / (last.t - first.t) : 0;
    if (e.type !== "touchcancel" && (drag > CLOSE_DRAG_PX || velocity > CLOSE_VELOCITY)) done();
    else drag = 0;
  }

  /** The sheet rises from the bottom and sinks back from wherever a pull left it. */
  function rise(node: HTMLElement) {
    const from = open ? 0 : drag;
    const h = node.offsetHeight;
    return {
      duration: reducedMotion?.matches ? 0 : 260,
      easing: cubicOut,
      css: (_t: number, u: number) => `transform: translateY(${from + u * (h - from)}px)`,
    };
  }

  // Svelte 5 sets non-passive touch handlers through an action, so a pull can stop the page scrolling.
  function pullable(node: HTMLElement) {
    node.addEventListener("touchstart", onTouchStart, { passive: true });
    node.addEventListener("touchmove", onTouchMove, { passive: false });
    node.addEventListener("touchend", onTouchEnd);
    node.addEventListener("touchcancel", onTouchEnd);
    return {
      destroy() {
        node.removeEventListener("touchstart", onTouchStart);
        node.removeEventListener("touchmove", onTouchMove);
        node.removeEventListener("touchend", onTouchEnd);
        node.removeEventListener("touchcancel", onTouchEnd);
      },
    };
  }
</script>

{#snippet infoEntry(s: Extract<MenuSubject, { kind: "album" | "playlist" | "artist" }>, size: number)}
  <button
    role="menuitem"
    onclick={async () => {
      await done();
      ui.objectInfo = s;
    }}
  >
    <Icon name="info" {size} />
    {t("Info")}
  </button>
{/snippet}

{#snippet downloadEntry(size: number, key: string)}
  {#if DownloadEntry}<DownloadEntry subject={menu!.subject} {key} {size} done={() => void done()} />{/if}
{/snippet}

{#snippet queueEntries(size: number)}
  <button role="menuitem" onclick={() => withTracks((list) => player.playNext(list), t("Wird als Nächstes gespielt"))}>
    <Icon name="next" {size} />
    {t("Als Nächstes spielen")}
  </button>
  <button role="menuitem" onclick={() => withTracks((list) => player.enqueue(list), t("Zur Warteschlange hinzugefügt"))}>
    <Icon name="queue" {size} />
    {t("Zur Warteschlange")}
  </button>
  {#if !isDemo()}
    <button role="menuitem" aria-haspopup="menu" onclick={() => showSub(true)}>
      <Icon name="plus" {size} />
      {t("Zu Playlist hinzufügen")} <span class="chev" aria-hidden="true">›</span>
    </button>
  {/if}
{/snippet}

<!-- What the page adds, below a line: each closes the menu first, so a dialog it opens gets the focus. -->
{#snippet actionEntries(actions: MenuAction[] | undefined, size: number)}
  {#if actions?.length}
    <hr />
    {#each actions as action (action.label)}
      <button
        role="menuitem"
        onclick={async () => {
          await done();
          action.run();
        }}
      >
        <Icon name={action.icon} {size} />
        {action.label}
      </button>
    {/each}
  {/if}
{/snippet}

{#snippet items(m: NonNullable<typeof menu>, size: number)}
  {@const s = m.subject}
  {#if sub}
    <button role="menuitem" onclick={() => showSub(false)}><Icon name="back" {size} /> {t("Zurück")}</button>
    <button role="menuitem" onclick={addToNew}><Icon name="plus" {size} /> {t("Neue Playlist …")}</button>
    <div class="scroll" role="none">
      {#each lists as p (p.id)}
        <button role="menuitem" onclick={() => addTo(p.id, p.name)}>
          <span class="pl">{p.name}</span>{#if p.role === "editor"}<span class="tag">{t("geteilt")}</span>{/if}
        </button>
      {:else}
        <p class="empty" role="none">{t("Noch keine Playlists.")}</p>
      {/each}
    </div>
  {:else if s.kind === "tracks"}
    <!-- A list without a track to play (the "…" of an empty mix) has only its own entries. -->
    {#if s.tracks.length}{@render queueEntries(size)}{/if}
    {#if s.dislike}
      {@const dislike = s.dislike}
      <button
        role="menuitem"
        onclick={() => {
          dislike();
          done();
        }}
      >
        <Icon name="dislike" {size} />
        {t("Mag ich nicht")}
      </button>
    {/if}
    {#if s.remove}
      {@const remove = s.remove}
      <button
        role="menuitem"
        onclick={() => {
          remove();
          done();
        }}
      >
        <Icon name="close" {size} />
        {t("Aus der Warteschlange entfernen")}
      </button>
    {/if}
    {#if single}
      {#if can("radio")}
        <button role="menuitem" onclick={() => go(radioPath("track", single.id))}>
          <Icon name="radio" {size} />
          {t("Zum Radio")}
        </button>
      {/if}
      {#if can("analysis")}
        <button role="menuitem" onclick={() => go(`/tracks/${single.id}/similar`)}>
          <Icon name="spark" {size} />
          {t("Ähnliche Titel")}
        </button>
      {/if}
      {#if single.artists && single.artists.length > 1}
        {#each single.artists as a (a.id)}
          <button role="menuitem" onclick={() => go(`/artists/${a.id}`)}>
            <Icon name="artist" {size} />
            {t("Zu {name}", { name: a.name })}
          </button>
        {/each}
      {:else}
        <button role="menuitem" onclick={() => go(`/artists/${single.artist_id}`)}>
          <Icon name="artist" {size} />
          {t("Zum Künstler / zur Künstlerin")}
        </button>
      {/if}
      <button role="menuitem" onclick={() => go(`/albums/${single.album_id}`)}>
        <Icon name="album" {size} />
        {t("Zum Album")}
      </button>
      {@render downloadEntry(size, `track:${single.id}`)}
      <button
        role="menuitem"
        onclick={async () => {
          const id = single.id;
          await done();
          ui.info = { trackId: id };
        }}
      >
        <Icon name="info" {size} />
        {t("Info")}
      </button>
      {#if !isDemo()}
        <button
          role="menuitem"
          onclick={() => {
            toggleFavorite(single);
            done();
          }}
        >
          <Icon name="heart" {size} />
          {mine.favoriteTracks.has(single.id) ? t("Aus Lieblingssongs entfernen") : t("Zu Lieblingssongs")}
        </button>
      {/if}
    {/if}
    {#if s.download && s.tracks.length}{@render downloadEntry(size, `${s.download.kind}:${s.download.ref}`)}{/if}
    {@render actionEntries(s.actions, size)}
  {:else if s.kind === "album"}
    {@const album = s.album}
    <button role="menuitem" onclick={() => play(s)}><Icon name="play" {size} /> {t("Abspielen")}</button>
    {@render queueEntries(size)}
    {#if can("radio")}
      <button role="menuitem" onclick={() => go(radioPath("album", album.id))}>
        <Icon name="radio" {size} />
        {t("Zum Radio")}
      </button>
    {/if}
    <button role="menuitem" onclick={() => go(`/artists/${album.artist_id}`)}>
      <Icon name="artist" {size} />
      {t("Zum Künstler / zur Künstlerin")}
    </button>
    {@render downloadEntry(size, `album:${album.id}`)}
    {@render infoEntry(s, size)}
    {#if !isDemo()}
      <button
        role="menuitem"
        onclick={() => {
          toggleFavoriteOf("album", album.id);
          done();
        }}
      >
        <Icon name="heart" {size} />
        {mine.favoriteAlbums.has(album.id) ? t("Aus Lieblingsalben entfernen") : t("Zu Lieblingsalben")}
      </button>
    {/if}
    {#if isAdmin() || ownCovers()}
      <button
        role="menuitem"
        onclick={async () => {
          await done();
          ui.albumCover = album;
        }}
      >
        <Icon name="image" {size} />
        {t("Albumcover")}
      </button>
    {/if}
  {:else if s.kind === "artist"}
    {@const artist = s.artist}
    <button role="menuitem" onclick={() => play(s)}><Icon name="play" {size} /> {t("Alle abspielen")}</button>
    <button role="menuitem" onclick={() => play(s, true)}><Icon name="shuffle" {size} /> {t("Zufällig abspielen")}</button>
    {#if can("radio")}
      <button role="menuitem" onclick={() => go(radioPath("artist", artist.id))}>
        <Icon name="radio" {size} />
        {t("Zum Radio")}
      </button>
    {/if}
    <!-- The country and genres come from the server's MusicBrainz data: the device's own music and
         the downloads have none, and the dialog would only fail. -->
    {#if can("discover")}
      <button
        role="menuitem"
        onclick={async () => {
          const { id, name } = artist;
          await done();
          ui.artistInfo = { id, name };
        }}
      >
        <Icon name="info" {size} />
        {t("Info")}
      </button>
      {#if isAdmin()}
        <button
          role="menuitem"
          onclick={async () => {
            const { id, name } = artist;
            await done();
            ui.artistInfo = { id, name, image: true };
          }}
        >
          <Icon name="image" {size} />
          {t("Künstlerbild")}
        </button>
      {/if}
    {:else}
      <!-- Without the server's data (offline, own music) only what the app has itself. -->
      {@render infoEntry(s, size)}
    {/if}
  {:else if s.kind === "playlist"}
    <button role="menuitem" onclick={() => play(s)}><Icon name="play" {size} /> {t("Abspielen")}</button>
    {@render queueEntries(size)}
    {@render downloadEntry(size, `playlist:${s.playlist.id}`)}
    {@render infoEntry(s, size)}
    {@render actionEntries(s.actions, size)}
  {/if}
{/snippet}

{#if menu}
  <!-- A landmark of its own while open: everything on the page is in one (axe "region"). -->
  <aside aria-label={t("Kontextmenü")} use:inModal>
    {#if sheet}
      <div
        class="backdrop"
        transition:fade={{ duration: reducedMotion?.matches ? 0 : 200 }}
        style:opacity={drag ? Math.max(0.2, 1 - drag / 400) : undefined}
      ></div>
      <div
        class="sheet"
        class:dragging={drag > 0}
        bind:this={el}
        role="menu"
        tabindex="-1"
        aria-label={menu.label}
        style:transform={drag ? `translateY(${drag}px)` : undefined}
        transition:rise
        use:pullable
        onkeydown={onKeydown}
      >
        <div class="handle" aria-hidden="true"></div>
        <div class="head" role="none">
          {#if single}
            <span class="cover"><Cover hash={single.cover} size={64} /></span>
            <span class="who"><strong>{single.title}</strong><small>{single.artist}</small></span>
          {:else if menu.subject.kind === "album"}
            <span class="cover"><Cover hash={menu.subject.album.cover} size={64} /></span>
            <span class="who"><strong>{menu.subject.album.title}</strong><small>{menu.subject.album.artist}</small></span>
          {:else if menu.subject.kind === "artist"}
            <span class="cover"><Cover hash={menu.subject.artist.cover} size={64} round /></span>
            <span class="who"><strong>{menu.subject.artist.name}</strong></span>
          {:else if menu.subject.kind === "playlist"}
            <span class="cover"><PlaylistCover playlist={menu.subject.playlist} size={64} /></span>
            <span class="who"><strong>{menu.subject.playlist.name}</strong></span>
          {:else}
            <span class="who"><strong>{menu.label}</strong></span>
          {/if}
        </div>
        <div class="body" role="none">{@render items(menu, 20)}</div>
      </div>
    {:else}
      <div
        class="menu"
        bind:this={el}
        role="menu"
        tabindex="-1"
        style:left="{pos.left}px"
        style:top="{pos.top}px"
        aria-label={menu.label}
        onkeydown={onKeydown}
      >
        <div class="label" aria-hidden="true">{menu.label}</div>
        {@render items(menu, 16)}
      </div>
    {/if}
  </aside>
{/if}

<style>
  .menu {
    position: fixed;
    z-index: 50;
    width: 260px;
    /* A long menu (an admin's mix) on a low window scrolls. */
    max-height: 85dvh;
    overflow-y: auto;
    padding: 6px;
    border-radius: 12px;
    background: var(--surface-1);
    border: 1px solid var(--surface-2);
    box-shadow: 0 16px 40px rgb(0 0 0 / 0.4);
  }
  .label {
    padding: 6px 10px 8px;
    font-size: 0.78rem;
    color: var(--text-muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  /* :global: the entries of child components (DownloadMenuEntry) look like the menu's own. */
  [role="menu"] :global(button) {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    padding: 9px 10px;
    border: 0;
    border-radius: 8px;
    background: none;
    color: var(--text);
    text-align: left;
    cursor: pointer;
  }
  [role="menu"] :global(button:hover),
  [role="menu"] :global(button:focus-visible) {
    background: var(--surface-2);
  }
  /* The app's focus ring, inside the entry so the scrolling list does not cut it off. */
  [role="menu"] :global(button:focus-visible) {
    outline: 2px solid var(--accent);
    outline-offset: -2px;
  }
  .chev {
    margin-left: auto;
    color: var(--text-muted);
  }
  .scroll {
    max-height: 220px;
    overflow-y: auto;
  }
  .pl {
    flex: 1;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .tag {
    font-size: 0.7rem;
    color: var(--text-muted);
  }
  .empty {
    color: var(--text-muted);
    font-size: 0.85rem;
    padding: 6px 10px;
    margin: 0;
  }

  /* --- the phone sheet --- */
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 50;
    background: rgb(0 0 0 / 0.5);
  }
  .sheet {
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    z-index: 51;
    display: flex;
    flex-direction: column;
    max-height: 85dvh;
    padding: 0 8px env(safe-area-inset-bottom);
    border-radius: 16px 16px 0 0;
    background: var(--surface-1);
    box-shadow: 0 -8px 32px rgb(0 0 0 / 0.35);
    transition: transform 0.22s cubic-bezier(0.2, 0.9, 0.3, 1);
  }
  .sheet.dragging {
    transition: none;
  }
  .handle {
    flex: none;
    width: 36px;
    height: 5px;
    margin: 8px auto 4px;
    border-radius: 3px;
    background: var(--text-muted);
    opacity: 0.5;
  }
  .head {
    flex: none;
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 8px 12px 12px;
    border-bottom: 1px solid var(--surface-2);
  }
  .cover {
    width: 44px;
    flex: none;
  }
  .who {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  .who strong,
  .who small {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .who strong {
    font-weight: 600;
  }
  .who small {
    color: var(--text-muted);
  }
  .body {
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 6px 0 10px;
  }
  .sheet :global(button) {
    gap: 16px;
    min-height: 50px;
    padding: 12px;
    font-size: 1rem;
    border-radius: 10px;
  }
  .sheet :global(button:hover) {
    background: none;
  }
  .sheet :global(button:active) {
    background: var(--surface-2);
  }
  .sheet .scroll {
    max-height: none;
    overflow: visible;
  }
</style>
