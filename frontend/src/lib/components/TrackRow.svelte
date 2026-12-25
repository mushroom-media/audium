<script lang="ts">
  import type { Track } from "../api";
  import { duration } from "../format";
  import { player } from "../player.svelte";
  import { rowPlaying } from "../playingRow";
  import { href } from "../router.svelte";
  import { swipe } from "../swipe";
  import { openTrackMenu, toast, type MenuAction } from "../ui.svelte";
  import ArtistLinks from "./ArtistLinks.svelte";
  import Cover from "./Cover.svelte";
  import Heart from "./Heart.svelte";
  import Icon from "./Icon.svelte";
  import { downloadColumnShown, downloads } from "../downloadState.svelte";
  import { downloadColumnOn, narrowList } from "../narrowList.svelte";
  import DownloadIconImpl from "./DownloadIcon.svelte";
  import { locale, t } from "../i18n.svelte";

  let {
    track,
    number,
    showCover = true,
    showAlbum = true,
    onplay,
    onremove,
    removeLabel,
    ondislike,
    menuActions,
    dislikeSpace = false,
    unavailable = false,
    note,
    count,
    auto = false,
    source,
    index,
  }: {
    track: Track | undefined;
    number?: number | null;
    showCover?: boolean;
    showAlbum?: boolean;
    onplay: () => void;
    onremove?: () => void;
    /** Tooltip of the remove button; default "Aus Playlist entfernen". */
    removeLabel?: string;
    /** Radio stations: the track doesn't fit, take it out. */
    ondislike?: () => void;
    /** More menu entries, asked for when the menu opens (a playlist's move up/down). */
    menuActions?: () => MenuAction[];
    /** Without ondislike: keep its button's space empty, so the columns line up with rows that have one. */
    dislikeSpace?: boolean;
    unavailable?: boolean;
    /** Shown instead of the album, e.g. why the track is in an auto-playlist. */
    note?: string | null;
    /** A number in its own last column, e.g. how often the track was played. */
    count?: number | null;
    /** Playlists: the track was picked automatically, not added by hand. */
    auto?: boolean;
    /** The list's source as the player knows it (source.ref, else source.path): only there the
     * playing track is animated; elsewhere just its number is highlighted (playingRow.ts). */
    source?: string;
    /** The row's place in the list as it goes to the player (a track twice in a playlist). */
    index?: number;
  } = $props();

  const playing = $derived(
    rowPlaying({ current: player.current, sourceRef: player.source?.ref ?? player.source?.path, index: player.currentIndex }, track?.id, source, index),
  );
  const active = $derived(playing === "here");
  // Downloads are the app's: the constant leaves the symbol out of the web build.
  const DownloadIcon = import.meta.env.VITE_AUDIUM_APP === "1" ? DownloadIconImpl : null;
  const downloadColumn = $derived(downloadColumnOn(downloadColumnShown()));
  // Phone layout: no column, the symbol stands before the artist.
  const downloadBeforeArtist = $derived(downloadColumnShown() && narrowList.on && downloads.tracks[track?.id ?? -1] === "done");
  const touch = typeof matchMedia !== "undefined" && matchMedia("(hover: none)").matches;

  // Desktop: double-click plays (single click selects nothing, like other players).
  // Touch: a tap anywhere plays, also on the artist and the album: they are plain text there, and
  // the row's menu leads to them. Only the buttons inside the row do something else.
  function onRowClick(e: MouseEvent) {
    if (touch && !(e.target as Element).closest("a, button")) onplay();
  }

  // --- swipe left: into the queue, like the "archive" of a mail app ---------------------------

  // Far enough at a third of the row, but no more than this on wide phones and tablets.
  const QUEUE_SHARE = 1 / 3;
  const QUEUE_MAX_PX = 140;
  /** Past the threshold the row follows the finger only this much, so going further feels like an end. */
  const PAST_THRESHOLD = 0.3;

  let rowEl = $state<HTMLElement>();
  let pull = $state(0); // how far the row is moved, in px to the left
  let pastThreshold = $state(false);
  let settling = $state(false);

  const threshold = () => Math.min(QUEUE_MAX_PX, (rowEl?.offsetWidth ?? 0) * QUEUE_SHARE);

  // Not tied to `touch`: the Android app's WebView can report a touch screen as able to hover
  // (Samsung phones, display scaling), and the swipe was off there. swipe.ts follows fingers only.
  const queueSwipe = {
    enabled: () => !!track && !unavailable,
    onmove(dx: number) {
      const finger = Math.max(0, -dx);
      const t = threshold();
      settling = false;
      pull = finger > t ? t + (finger - t) * PAST_THRESHOLD : finger;
      const past = finger > t;
      if (past !== pastThreshold) navigator.vibrate?.(8);
      pastThreshold = past;
    },
    onend(dx: number, _velocity: number, cancelled: boolean) {
      // Where the finger is lifted, not the last move: a slow phone may send few moves for a long swipe.
      if (!cancelled && -dx > threshold() && track) {
        player.enqueue([track]);
        toast(t("Zur Warteschlange hinzugefügt"));
      }
      settling = pull > 0;
      pull = 0;
      pastThreshold = false;
    },
  };
</script>

{#if track}
  <div class="swipe" class:open={pull > 0 || settling} use:swipe={queueSwipe}>
    {#if pull > 0 || settling}
      <div class="to-queue" class:past={pastThreshold} class:settling style:width="{pull}px" aria-hidden="true">
        <Icon name="queue" size={20} />
      </div>
    {/if}
    <div
      bind:this={rowEl}
      class="row"
      class:settling
      style:transform={pull ? `translateX(${-pull}px)` : undefined}
      ontransitionend={() => (settling = false)}
      ontransitioncancel={() => (settling = false)}
      class:active
      class:elsewhere={playing === "elsewhere"}
      class:unavailable
      oncontextmenu={(e) => openTrackMenu(e, [track], "", ondislike, undefined, menuActions?.())}
      class:no-album={!showAlbum}
      class:has-count={count != null}
      role="presentation"
      ondblclick={onplay}
      onclick={onRowClick}
    >
      <!-- Not a button itself: it holds links and buttons, and nested controls confuse screen
         readers. Keyboard and screen readers play through the number button. -->
      <button
        class="num"
        aria-label="{number != null && !(active && player.playing) ? `${number}. ` : ''}{active && player.playing
          ? t('{title} pausieren', { title: track.title })
          : t('{title} abspielen', { title: track.title })}"
        onclick={() => (active ? player.toggle() : onplay())}
      >
        <span class="n" aria-hidden="true">
          {#if active && player.playing}<span class="eq" aria-hidden="true"><i></i><i></i><i></i></span>{:else}{number ?? ""}{/if}
        </span>
        <span class="p"><Icon name={active && player.playing ? "pause" : "play"} size={16} /></span>
      </button>
      {#if showCover}<div class="thumb"><Cover hash={track.cover} size={64} /></div>{/if}
      <div class="main">
        <div class="title">
          {track.title}{#if track.origin === "device"}<span
              class="auto"
              title={t("Liegt auf diesem Gerät")}
              aria-label={t("Liegt auf diesem Gerät")}
              role="img"
            >
              <Icon name="phone" size={13} />
            </span>{/if}{#if auto}<span class="auto" title={t("Automatisch hinzugefügt")} aria-label={t("Automatisch hinzugefügt")} role="img">
              <Icon name="spark" size={13} />
            </span>{/if}
        </div>
        <div class="artist">
          {#if downloadBeforeArtist}<span
              title={t("Heruntergeladen")}
              aria-label={t("Heruntergeladen")}
              role="img"
              style="display: inline-block; vertical-align: -3px; margin-right: 4px"
            >
              {#if DownloadIcon}<DownloadIcon phase="done" size={16} />{/if}
            </span>{/if}<ArtistLinks {track} link={!touch} />{#if unavailable}<span class="gone">{t("Datei fehlt")}</span>{/if}
        </div>
      </div>
      {#if showAlbum}
        {#if note}<span class="album note" title={note}>{note}</span>
        {:else if touch}<span class="album">{track.album}</span>
        {:else}<a class="album" href={href(`/albums/${track.album_id}`)}>{track.album}</a>{/if}
      {/if}
      {#if count != null}<div class="count">{count.toLocaleString(locale())}</div>{/if}
      {#if downloadColumn}
        <!-- A column of its own (trackColumns.ts), from the track's own state: the same whichever
           album or playlist downloaded it. Styled inline: only the apps have it. -->
        <div style="display: grid; place-items: center; color: var(--text-muted)">
          {#if downloads.tracks[track.id] === "done"}<span title={t("Heruntergeladen")} aria-label={t("Heruntergeladen")} role="img" style="display: grid">
              {#if DownloadIcon}<DownloadIcon phase="done" size={16} />{/if}
            </span>{/if}
        </div>
      {/if}
      <div class="dur">{duration(track.duration_ms)}</div>
      <div class="actions">
        {#if ondislike}
          <button
            class="icon-btn dislike"
            title={t("Mag ich nicht")}
            aria-label={t("{title}: Mag ich nicht", { title: track.title })}
            onclick={(e) => (e.stopPropagation(), ondislike())}
          >
            <Icon name="dislike" size={17} />
          </button>
        {:else if dislikeSpace}
          <span class="dislike space" aria-hidden="true"></span>
        {/if}
        <Heart {track} size={17} />
        {#if onremove}
          <button
            class="icon-btn"
            title={removeLabel ?? t("Aus Playlist entfernen")}
            aria-label={removeLabel ?? t("Aus Playlist entfernen")}
            onclick={(e) => (e.stopPropagation(), onremove())}
          >
            <Icon name="close" size={16} />
          </button>
        {/if}
        <button
          class="icon-btn"
          title={t("Mehr")}
          aria-label={t("Mehr zu {title}", { title: track.title })}
          aria-haspopup="menu"
          aria-expanded="false"
          onclick={(e) => openTrackMenu(e, [track], "", ondislike, undefined, menuActions?.())}
        >
          <Icon name="more" size={18} />
        </button>
      </div>
    </div>
  </div>
{:else}
  <div class="row skeleton" aria-hidden="true">
    <div class="num"></div>
    <div class="main"><div class="bar"></div></div>
  </div>
{/if}

<style>
  /* touch-action for every pointer kind, not only under (hover: none): without it a sideways finger
     is the browser's, which ends the swipe with a pointercancel. A mouse is not affected by it. */
  .swipe {
    position: relative;
    height: 100%;
    touch-action: pan-y;
  }
  .swipe.open {
    overflow: hidden;
    border-radius: var(--radius-sm);
  }
  .to-queue {
    position: absolute;
    top: 0;
    bottom: 0;
    right: 0;
    display: flex;
    align-items: center;
    justify-content: flex-end;
    overflow: hidden;
    background: var(--surface-2);
    color: var(--text-muted);
    transition:
      background-color 0.12s,
      color 0.12s;
  }
  .to-queue.past {
    background: var(--accent);
    color: var(--bg);
  }
  .to-queue :global(svg) {
    flex: none;
    margin-right: 20px;
    transition: transform 0.12s;
  }
  .to-queue.past :global(svg) {
    transform: scale(1.2);
  }
  .to-queue.settling {
    transition: width 0.22s cubic-bezier(0.2, 0.9, 0.3, 1);
  }
  .row.settling {
    transition: transform 0.22s cubic-bezier(0.2, 0.9, 0.3, 1);
  }
  @media (prefers-reduced-motion: reduce) {
    .to-queue.settling,
    .row.settling {
      transition-duration: 0.08s;
    }
    .to-queue.past :global(svg) {
      transform: none;
    }
  }
  .row {
    display: grid;
    grid-template-columns: 40px 44px minmax(0, 1fr) minmax(0, 0.8fr) var(--dl,) 56px auto;
    align-items: center;
    gap: 12px;
    height: 100%;
    padding: 0 16px 0 8px;
    border-radius: var(--radius-sm);
    outline: none;
    /* A double-click plays; it shouldn't also mark a word. */
    user-select: none;
    -webkit-user-select: none;
  }
  .row.no-album {
    grid-template-columns: 40px minmax(0, 1fr) var(--dl,) 56px auto;
  }
  .row.has-count {
    grid-template-columns: 40px 44px minmax(0, 1fr) minmax(0, 0.8fr) 56px var(--dl,) 56px auto;
  }
  .row:has(:focus-visible) {
    background: var(--surface-1);
  }
  @media (hover: hover) {
    .row:not(.skeleton):hover {
      background: var(--surface-1);
    }
  }
  .num {
    width: 40px;
    height: 40px;
    border: 0;
    background: none;
    color: var(--text-muted);
    font: inherit;
    font-variant-numeric: tabular-nums;
    cursor: pointer;
    display: grid;
    place-items: center;
  }
  .num .p {
    display: none;
    color: var(--text);
  }
  @media (hover: hover) {
    .row:hover .num .n {
      display: none;
    }
    .row:hover .num .p {
      display: grid;
    }
  }
  .thumb {
    width: 40px;
  }
  .main,
  .album {
    min-width: 0;
  }
  .title,
  .artist,
  .album {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .title {
    font-weight: 500;
  }
  .active .title {
    color: var(--accent);
  }
  /* The same track plays from another list: only its number says so (a click starts it from here). */
  .elsewhere .num .n {
    color: var(--accent);
    font-weight: 700;
  }
  .elsewhere .num .n:empty::before {
    content: "";
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--accent);
  }
  /* Picked automatically: a small spark after the title, quieter than the title itself. */
  .title .auto {
    display: inline-flex;
    vertical-align: -1px;
    margin-left: 5px;
    color: var(--text-muted);
  }
  .active .title .auto {
    color: inherit;
  }
  .artist,
  .album {
    color: var(--text-muted);
    font-size: 0.88rem;
    text-decoration: none;
    display: block;
    /* the album link 24 px high (WCAG 2.5.8); its cell is centred, the row does not change */
    padding-block: 3px;
    /* Only as wide as the text, so the empty space beside it isn't a link. */
    width: fit-content;
    max-width: 100%;
  }
  a.album:hover {
    color: var(--text);
    text-decoration: underline;
  }
  .count {
    font-variant-numeric: tabular-nums;
    text-align: right;
  }
  .dur {
    color: var(--text-muted);
    font-size: 0.88rem;
    font-variant-numeric: tabular-nums;
    text-align: right;
  }
  /* Always the last column, so the menu sits at the row's end in every list. */
  .actions {
    display: flex;
    align-items: center;
    justify-content: flex-end;
  }
  /* Actions appear on hover; a filled heart stays visible so favorites stand out. A touch
     screen cannot hover (a tap left them showing until the next one), so there they always show. */
  .actions > :global(*) {
    opacity: 0;
  }
  .row:focus-within .actions > :global(*),
  .actions > :global(.heart.on) {
    opacity: 1;
  }
  @media (hover: hover) {
    .row:hover .actions > :global(*) {
      opacity: 1;
    }
  }
  @media (hover: none) {
    .actions > :global(*) {
      opacity: 1;
    }
  }
  /* As wide as the .icon-btn it stands in for (app.css). */
  .space {
    width: 36px;
    flex: none;
  }
  .bar {
    height: 0.8em;
    width: 40%;
    border-radius: 4px;
    background: var(--surface-1);
  }
  .eq {
    display: inline-flex;
    gap: 2px;
    align-items: flex-end;
    height: 14px;
  }
  /* The bars scale instead of changing their height: a height animation lays the row out anew
     every frame and snaps to whole pixels, which jitters visibly in WebKitGTK (Linux app). */
  .eq i {
    width: 3px;
    height: 14px;
    background: var(--accent);
    transform-origin: bottom;
    animation: eq 0.9s ease-in-out infinite alternate;
    will-change: transform;
  }
  .eq i:nth-child(2) {
    animation-delay: -0.3s;
  }
  .eq i:nth-child(3) {
    animation-delay: -0.6s;
  }
  @keyframes eq {
    from {
      transform: scaleY(0.21);
    }
    to {
      transform: scaleY(1);
    }
  }
  /* Not just paler: the title is muted (4.5:1 and more) and the line says why, also without a tooltip. */
  .unavailable .title {
    color: var(--text-muted);
  }
  .gone {
    margin-left: 8px;
    font-weight: 600;
  }
  .note {
    color: var(--accent);
    font-size: 0.82rem;
  }
  @media (max-width: 720px) {
    .row {
      grid-template-columns: 44px minmax(0, 1fr) var(--dl,) auto;
      gap: 8px;
      padding: 0 4px 0 8px;
    }
    .row.no-album {
      grid-template-columns: 32px minmax(0, 1fr) var(--dl,) auto;
    }
    /* Heart + menu at a fixed width: the heart only shows when filled, and the count
       in front of it has to line up from row to row. */
    .row.has-count {
      grid-template-columns: 44px minmax(0, 1fr) 40px var(--dl,) 72px;
    }
    .album,
    .dur {
      display: none;
    }
    .actions > :global(*) {
      opacity: 1;
    }
    .actions :global(.heart:not(.on)),
    .actions .dislike {
      display: none;
    }
    .row.no-album .num {
      display: grid;
    }
    /* The tap on the row plays; the button lies on the cover (28 px, WCAG 2.5.8), so a keyboard's
       focus ring shows where it is. Its number and icon stay hidden there. Centred on the cover,
       not as wide: short artist links beside it keep their 24 px of space (axe target-offset). */
    .row:not(.no-album) .num {
      position: absolute;
      top: 50%;
      left: 16px;
      width: 28px;
      height: 28px;
      margin-top: -14px;
      /* above the cover, which comes later and would hide the focus ring (WCAG 2.4.7, 2.4.11) */
      z-index: 1;
    }
    .row:not(.no-album) .num > * {
      visibility: hidden;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .eq i {
      animation: none;
      transform: scaleY(0.7);
    }
  }
</style>
