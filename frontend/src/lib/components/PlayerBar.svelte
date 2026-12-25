<script lang="ts">
  import { tick } from "svelte";
  import type { Track } from "../api";
  import { devices, others } from "../devices.svelte";
  import { duration } from "../format";
  import { player, REPEAT_LABELS } from "../player.svelte";
  import * as Q from "../queue";
  import { href } from "../router.svelte";
  import { resist, swipe } from "../swipe";
  import ArtistLinks from "./ArtistLinks.svelte";
  import Cover from "./Cover.svelte";
  import Heart from "./Heart.svelte";
  import SkipButton from "./SkipButton.svelte";
  import Icon from "./Icon.svelte";
  import RemoteStrip from "./RemoteStrip.svelte";
  import { sideCover, toggleSideCover } from "../sideCover.svelte";
  import { t } from "../i18n.svelte";

  const track = $derived(player.current);
  let dragging = $state<number | null>(null);
  const shown = $derived(dragging ?? player.position);
  const max = $derived(Math.max(1, player.duration));
  const progress = $derived(Math.min(100, (shown / max) * 100));
  const openNowPlaying = () => (player.nowPlayingOpen = true);
  // Phones: the whole left part of the bar opens "Jetzt läuft", not just cover and title (the
  // heart keeps working). On wider screens the cover links to the album and the artist to the artist.
  const phone = typeof matchMedia === "function" ? matchMedia("(max-width: 720px)") : null;
  const reducedMotion = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;
  let isPhone = $state(!!phone?.matches);
  $effect(() => {
    const update = () => (isPhone = !!phone?.matches);
    phone?.addEventListener("change", update);
    return () => phone?.removeEventListener("change", update);
  });
  // With a mouse only the "Jetzt läuft" button opens it; a touch screen also opens it from the
  // title, in landscape and on tablets too, where the bar is laid out as on a computer.
  const mouseQuery = typeof matchMedia === "function" ? matchMedia("(hover: hover) and (pointer: fine)") : null;
  let mouse = $state(!!mouseQuery?.matches);
  $effect(() => {
    const update = () => (mouse = !!mouseQuery?.matches);
    mouseQuery?.addEventListener("change", update);
    return () => mouseQuery?.removeEventListener("change", update);
  });
  function tapNow(e: MouseEvent) {
    if (!track || !phone?.matches) return;
    e.preventDefault();
    openNowPlaying();
  }

  // --- swiping cover and title: the next or previous track comes in, the buttons stay ---------

  // Skips once dragged this share of the width, or flicked this fast (px/ms) over at least FLICK_MIN_PX.
  const SKIP_SHARE = 0.3;
  const SKIP_VELOCITY = 0.45;
  const FLICK_MIN_PX = 20;
  const SLIDE_GAP_PX = 16;

  /** Current track and, on phones, its neighbours lying ready left and right. Keyed by place in
   * the queue, so after a swipe the track that came in stays the same element, cover included. */
  const slides = $derived.by(() => {
    if (!track) return [];
    const q = player.queue;
    const out: { track: Track; key: string; offset: number }[] = [{ track, key: `${q.pos}`, offset: 0 }];
    if (!isPhone) return out;
    const n = Q.next(q, false);
    const nextTrack = n && n.pos !== q.pos ? Q.current(n) : null;
    if (nextTrack) out.push({ track: nextTrack, key: `${n!.pos}`, offset: 1 });
    const p = Q.prev(q);
    const prevTrack = p.pos !== q.pos ? Q.current(p) : null;
    if (prevTrack) out.push({ track: prevTrack, key: nextTrack && n!.pos === p.pos ? `prev${p.pos}` : `${p.pos}`, offset: -1 });
    return out;
  });
  let strip = $state<HTMLElement>();
  let busy = false; // the swipe's animation is running
  let sliding = $state(false); // edges fade while the tracks move
  const canSkip = (dx: number) => slides.some((s) => s.offset === (dx < 0 ? 1 : -1));

  const slideSwipe = {
    enabled: () => !!phone?.matches && !busy && !!track,
    onmove(dx: number) {
      sliding = true;
      if (strip) strip.style.transform = `translateX(${canSkip(dx) ? dx : resist(dx, strip.offsetWidth, 0.15)}px)`;
    },
    onend: release,
  };

  async function release(dx: number, velocity: number, cancelled: boolean) {
    if (!strip) return;
    const w = strip.offsetWidth;
    const shown = canSkip(dx) ? dx : resist(dx, w, 0.15);
    const flicked = Math.abs(velocity) > SKIP_VELOCITY && Math.sign(velocity) === Math.sign(dx) && Math.abs(dx) > FLICK_MIN_PX;
    const reduced = !!reducedMotion?.matches;
    const from = `translateX(${shown}px)`;
    busy = true;
    if (!cancelled && canSkip(dx) && (Math.abs(dx) > w * SKIP_SHARE || flicked)) {
      const out = Math.sign(dx) * (w + SLIDE_GAP_PX);
      const to = `translateX(${out}px)`;
      strip.style.transform = to;
      if (!reduced) {
        const duration = Math.min(240, Math.max(110, Math.abs(out - dx) / Math.max(Math.abs(velocity), 1.2)));
        await strip.animate([{ transform: from }, { transform: to }], { duration, easing: "cubic-bezier(0.25, 0.6, 0.35, 1)" }).finished.catch(() => {});
      }
      if (dx < 0) player.next();
      else player.prev({ restart: false });
      await tick();
      strip.style.transform = "";
    } else {
      strip.style.transform = "";
      await strip
        .animate([{ transform: from }, { transform: "none" }], { duration: reduced ? 80 : 240, easing: "cubic-bezier(0.2, 0.9, 0.3, 1)" })
        .finished.catch(() => {});
    }
    busy = false;
    sliding = false;
  }
</script>

<footer class="bar" aria-label={t("Player")}>
  <RemoteStrip />
  <input
    class="seek"
    type="range"
    min="0"
    {max}
    step="0.1"
    value={shown}
    style:--p="{progress}%"
    aria-label={t("Position")}
    aria-valuetext={t("{pos} von {total}", { pos: duration(shown * 1000), total: duration(player.duration * 1000) })}
    disabled={!track}
    oninput={(e) => (dragging = Number(e.currentTarget.value))}
    onchange={(e) => {
      player.seek(Number(e.currentTarget.value));
      dragging = null;
    }}
  />
  <div class="now">
    {#if track}
      <!-- The cover link, the title button on touch screens and the "Jetzt läuft" button are the
           keyboard targets. -->
      <div class="slides" class:sliding use:swipe={slideSwipe} onclickcapture={tapNow}>
        <div class="strip" bind:this={strip}>
          {#each slides as s (s.key)}
            <div class="slide" style:--offset={s.offset} inert={s.offset !== 0}>
              <div class="art">
                <a href={href(`/albums/${s.track.album_id}`)} title={s.track.album} aria-label={t("Album {album} öffnen", { album: s.track.album ?? "" })}>
                  <Cover hash={s.track.cover} size={64} />
                </a>
                {#if !isPhone}
                  <button
                    class="cover-toggle"
                    onclick={toggleSideCover}
                    title={sideCover.open ? t("Großes Cover ausblenden") : t("Cover groß anzeigen")}
                    aria-label={sideCover.open ? t("Großes Cover ausblenden") : t("Cover groß anzeigen")}
                    aria-pressed={sideCover.open}
                  >
                    <Icon name={sideCover.open ? "chevron-down" : "chevron-up"} size={14} />
                  </button>
                {/if}
              </div>
              <div class="meta">
                {#if isPhone || !mouse}
                  <button class="title" title={s.track.title} onclick={openNowPlaying}>{s.track.title}</button>
                {:else}
                  <!-- With a mouse only the "Jetzt läuft" button opens it (N on the keyboard). -->
                  <span class="title" title={s.track.title}>{s.track.title}</span>
                {/if}
                <div class="artist"><ArtistLinks track={s.track} /></div>
              </div>
            </div>
          {/each}
        </div>
      </div>
      {#if !player.audiobook}<Heart {track} />{/if}
    {:else}
      <div class="meta idle">{t("Nichts in der Warteschlange")}</div>
    {/if}
  </div>

  <div class="controls">
    {#if player.audiobook}<SkipButton back />{:else}<button
        class="icon-btn side"
        class:on={player.queue.shuffle}
        onclick={() => player.toggleShuffle()}
        disabled={player.radio}
        title={player.radio ? t("Radio hat schon eine eigene Reihenfolge") : t("Zufallswiedergabe (S)")}
        aria-pressed={player.queue.shuffle}
        aria-label={t("Zufallswiedergabe")}
      >
        <Icon name="shuffle" size={18} />
      </button>{/if}
    <button class="icon-btn" onclick={() => player.prev()} title={t("Zurück (Shift+←)")} aria-label={t("Zurück")} disabled={!track}>
      <Icon name="prev" size={20} />
    </button>
    <button
      class="playpause"
      onclick={() => player.toggle()}
      title={t("Abspielen/Pause (Leertaste)")}
      aria-label={player.playing ? t("Pause") : t("Abspielen")}
      disabled={!track}
    >
      {#if player.buffering && player.playing}<span class="spin" aria-hidden="true"></span>{/if}
      <Icon name={player.playing ? "pause" : "play"} size={22} />
    </button>
    <button class="icon-btn" onclick={() => player.next()} title={t("Weiter (Shift+→)")} aria-label={t("Weiter")} disabled={!track}>
      <Icon name="next" size={20} />
    </button>
    {#if player.audiobook}<SkipButton />{:else}<button
        class="icon-btn side repeat"
        class:on={player.queue.repeat !== "off"}
        onclick={() => player.cycleRepeat()}
        title={t("Wiederholen (R)")}
        aria-label={t(REPEAT_LABELS[player.queue.repeat])}
      >
        <Icon name="repeat" size={18} />
        {#if player.queue.repeat === "one"}<span class="one">1</span>{/if}
      </button>{/if}
  </div>

  <div class="right">
    <span class="time">{duration(shown * 1000)} / {duration(player.duration * 1000)}</span>
    <button class="icon-btn" onclick={() => player.setMuted(!player.muted)} title={t("Stumm (M)")} aria-label={player.muted ? t("Ton an") : t("Stumm")}>
      <Icon name={player.muted || player.volume === 0 ? "mute" : "volume"} size={18} />
    </button>
    <input
      class="volume"
      type="range"
      min="0"
      max="1"
      step="0.01"
      value={player.muted ? 0 : player.volume}
      style:--p="{(player.muted ? 0 : player.volume) * 100}%"
      aria-label={t("Lautstärke")}
      aria-valuetext={t("{percent} Prozent", { percent: Math.round((player.muted ? 0 : player.volume) * 100) })}
      oninput={(e) => player.setVolume(Number(e.currentTarget.value))}
    />
    {#if others().length || devices.target}
      <button class="icon-btn" class:on={!!devices.target} onclick={() => (devices.picker = true)} title={t("Gerät steuern")} aria-label={t("Gerät steuern")}>
        <Icon name="devices" size={18} />
      </button>
    {/if}
    <button
      class="icon-btn"
      class:on={player.queueOpen}
      onclick={() => (player.queueOpen = !player.queueOpen)}
      title={t("Warteschlange (Q)")}
      aria-label={t("Warteschlange")}
      aria-pressed={player.queueOpen}
    >
      <Icon name="queue" size={18} />
    </button>
    <button class="icon-btn" onclick={openNowPlaying} disabled={!track} title={t("Jetzt läuft (N)")} aria-label={t("Jetzt läuft öffnen")}>
      <Icon name="expand" size={18} />
    </button>
  </div>
  {#if player.error}<div class="error" class:raised={devices.target} role="status">{player.error}</div>{/if}
</footer>

<style>
  .bar {
    position: relative;
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
    align-items: center;
    gap: 16px;
    height: var(--player-h);
    padding: 0 16px;
    background: var(--surface-0);
    border-top: 1px solid var(--line);
  }
  .seek {
    position: absolute;
    left: 0;
    right: 0;
    top: -7px;
    width: 100%;
    margin: 0;
  }
  /* Registered so the swipe's edge fade can transition. */
  @property --fade {
    syntax: "<length>";
    inherits: false;
    initial-value: 0px;
  }
  .now {
    display: flex;
    align-items: center;
    gap: 12px;
    min-width: 0;
  }
  .slides,
  .strip,
  .slide {
    display: flex;
    align-items: center;
    gap: 12px;
    min-width: 0;
  }
  .art {
    position: relative;
    display: block;
    width: 52px;
    flex: none;
  }
  .art > a {
    display: block;
  }
  /* Top right on the cover, only while the pointer is over it (or it has the focus). */
  .cover-toggle {
    position: absolute;
    top: 2px;
    right: 2px;
    width: 24px;
    height: 24px;
    padding: 0;
    border: 0;
    border-radius: 50%;
    display: grid;
    place-items: center;
    background: rgb(0 0 0 / 0.7);
    color: #fff;
    cursor: pointer;
    opacity: 0;
    transition:
      opacity 0.15s ease,
      transform 0.15s ease;
  }
  .cover-toggle:focus-visible {
    opacity: 1;
  }
  @media (hover: hover) {
    .art:hover .cover-toggle {
      opacity: 1;
    }
    .cover-toggle:hover {
      transform: scale(1.08);
    }
  }
  /* A touch screen cannot hover, so there it always shows. */
  @media (hover: none) {
    .cover-toggle {
      opacity: 1;
    }
  }
  .meta {
    min-width: 0;
  }
  .idle {
    color: var(--text-faint);
    font-size: 0.9rem;
  }
  .title {
    display: block;
    max-width: 100%;
    padding: 0;
    border: 0;
    background: none;
    color: inherit;
    text-align: left;
    font-weight: 550;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .artist {
    color: var(--text-muted);
    font-size: 0.86rem;
    text-decoration: none;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    display: block;
    width: fit-content;
    max-width: 100%;
  }
  .controls {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .playpause {
    position: relative;
    width: 46px;
    height: 46px;
    border-radius: 50%;
    border: 0;
    display: grid;
    place-items: center;
    background: var(--text);
    color: var(--bg);
    cursor: pointer;
    margin: 0 6px;
  }
  .playpause:disabled {
    opacity: 0.4;
    cursor: default;
  }
  .spin {
    position: absolute;
    inset: -4px;
    border-radius: 50%;
    border: 2px solid transparent;
    border-top-color: var(--accent);
    animation: spin 0.8s linear infinite;
  }
  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
  .repeat {
    position: relative;
  }
  .one {
    position: absolute;
    right: 3px;
    bottom: 2px;
    font-size: 0.6rem;
    font-weight: 700;
  }
  .right {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 6px;
  }
  .time {
    color: var(--text-muted);
    font-size: 0.82rem;
    font-variant-numeric: tabular-nums;
    margin-right: 6px;
    white-space: nowrap;
  }
  .volume {
    width: 96px;
  }
  .error {
    position: absolute;
    bottom: calc(100% + 12px);
    left: 50%;
    transform: translateX(-50%);
    background: var(--danger-fill);
    color: white;
    padding: 6px 12px;
    border-radius: var(--radius-sm);
    font-size: 0.85rem;
  }
  .error.raised {
    bottom: calc(100% + 40px);
  }
  @media (max-width: 720px) {
    .bar {
      grid-template-columns: minmax(0, 1fr) auto;
      gap: 8px;
      padding: 0 10px;
    }
    .right {
      display: none;
    }
    .side {
      display: none;
    }
    .art {
      width: 44px;
    }
    .now {
      align-self: stretch;
    }
    /* A tap opens "now playing": only with a track, empty it does nothing. */
    .now:has(.slides) {
      cursor: pointer;
    }
    .slides {
      position: relative;
      flex: 1;
      align-self: stretch;
      overflow: hidden;
      touch-action: pan-y;
      /* Tracks fade in and out at the edges while swiping; at rest the cover keeps a hard edge. */
      --fade: 0px;
      mask-image: linear-gradient(to right, transparent, #000 var(--fade), #000 calc(100% - var(--fade)), transparent);
      transition: --fade 200ms ease;
    }
    .slides.sliding {
      --fade: 28px;
      transition-duration: 120ms;
    }
    .strip {
      position: absolute;
      inset: 0;
    }
    .slide {
      position: absolute;
      inset: 0;
      transform: translateX(calc(var(--offset) * (100% + 16px)));
    }
    .meta {
      flex: 1;
    }
  }
</style>
