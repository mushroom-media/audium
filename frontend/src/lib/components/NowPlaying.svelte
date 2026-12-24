<script lang="ts">
  // Full-screen view of the current track: large cover, all transport controls. On phones it
  // replaces the hidden parts of the player bar (shuffle, repeat, volume); swipe down to close.
  import { coverUrl, streamUrl } from "../api";
  import { devices, others, target } from "../devices.svelte";
  import { duration } from "../format";
  import { player, REPEAT_LABELS } from "../player.svelte";
  import * as Q from "../queue";
  import { href } from "../router.svelte";
  import { losslessTag } from "../lossless";
  import { session } from "../session.svelte";
  import { toggleVisualizer, visualizer } from "../visualizer.svelte";
  import { activeSource } from "../source.svelte";
  import { resist } from "../swipe";
  import { closesOnEscape, focusQueueSoon, leaveDialog } from "../modalFocus";
  import { openTrackMenu, ui } from "../ui.svelte";
  import { fade } from "svelte/transition";
  import ArtistLinks from "./ArtistLinks.svelte";
  import Cover from "./Cover.svelte";
  import Heart from "./Heart.svelte";
  import BookTools from "./BookTools.svelte";
  import ChapterMarks from "./ChapterMarks.svelte";
  import SkipButton from "./SkipButton.svelte";
  import Icon from "./Icon.svelte";
  import { whenLoaded } from "../preload";
  import { t } from "../i18n.svelte";

  const CLOSE_SWIPE_PX = 110;

  const track = $derived(player.current);
  let dragging = $state<number | null>(null);
  const shown = $derived(dragging ?? player.position);
  const max = $derived(Math.max(1, player.duration));
  const progress = $derived(Math.min(100, (shown / max) * 100));
  const wanted = $derived(coverUrl(track?.cover ?? null, 256));
  // The backdrop swaps once the next cover has loaded: until then the one before stays, so skipping
  // quickly never shows empty layers fading in and out. A track without a cover has none.
  let backdrop = $state<string | null>(null);
  $effect(() => {
    const url = wanted;
    if (!url) {
      backdrop = null;
      return;
    }
    return whenLoaded(url, () => (backdrop = url));
  });
  // The backdrop's pace (a user setting): 0 stands still, 50 twice the base pace, 100 four times.
  const motion = $derived(session.settings.backdrop_motion / 25);

  // A touch first moves this far before it is decided whether it is a horizontal or a vertical gesture.
  const AXIS_LOCK_PX = 8;

  // The cover swipe is for the phone layout only; the desktop layout starts at 900 px.
  const phone = typeof matchMedia === "function" ? matchMedia("(max-width: 899px)") : null;
  const reducedMotion = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;

  type Gesture = { x: number; y: number; axis: "x" | "y" | null; onArt: boolean; dx: number; samples: { x: number; t: number }[] };
  let gesture: Gesture | null = null;
  let swipe = $state(0);
  let art = $state<HTMLElement>();
  let artBusy = false; // a skip animation is running
  // What lets go of the cover (artSwipe.ts) loads with the first touch of it.
  let artSwipe: Promise<typeof import("../artSwipe")> | null = null;

  // A new track's backdrop fades in over the old one.
  const BACKDROP_FADE_MS = 900;

  /** A new backdrop layer drifts on from where the fading one is, so nothing jumps. */
  function keepDrift(layer: HTMLElement) {
    const kind = layer.classList.contains("a") ? "a" : "b";
    const old = [...(layer.closest(".np")?.querySelectorAll<HTMLElement>(`.layer.${kind}`) ?? [])].find((l) => l !== layer);
    const time = old?.getAnimations()[0]?.currentTime;
    const anim = layer.getAnimations()[0];
    if (anim && time != null) anim.currentTime = time;
  }

  // Only what plays as it is: a conversion is lossy. Another device plays by its own choice.
  const lossless = $derived(
    track && !devices.target ? losslessTag(track.codec, player.streamFormat, activeSource().kind === "offline" ? streamUrl(track.id, "raw") : null) : null,
  );

  // The sound wave in place of the cover (a device setting, see visualizer.svelte.ts). It loads
  // on its own once it is shown first. Where the player cannot give a spectrum, the cover stays.
  const wave = $derived(visualizer.kind === "soundwave" && visualizer.shown && player.spectrumAvailable);
  const switchable = $derived(visualizer.kind === "soundwave" && player.spectrumAvailable);
  let SoundWave = $state<typeof import("./SoundWave.svelte").default>();
  $effect(() => {
    if (wave && !SoundWave) void import("./SoundWave.svelte").then((m) => (SoundWave = m.default));
  });

  const close = () => (player.nowPlayingOpen = false);

  /** Closing (button, swipe down, the system's back) mirrors the rise: down and fading out,
   * starting from wherever a swipe left the view. */
  function sink(_: Element) {
    const from = swipe;
    return {
      duration: reducedMotion?.matches ? 0 : 220,
      css: (t: number, u: number) => `transform: translateY(${from + u * 40}px); opacity: ${t}`,
    };
  }

  function onTouchStart(e: TouchEvent) {
    const target = e.target as HTMLElement;
    // Sliders and buttons keep their own gestures.
    if (e.touches.length !== 1 || target.closest("input, button, a")) {
      gesture = null;
      return;
    }
    const t = e.touches[0];
    const onArt = !artBusy && !!phone?.matches && !!art?.contains(target);
    if (onArt) artSwipe ??= import("../artSwipe");
    gesture = { x: t.clientX, y: t.clientY, axis: null, onArt, dx: 0, samples: [] };
  }
  function onTouchMove(e: TouchEvent) {
    if (!gesture) return;
    const t = e.touches[0];
    const dx = t.clientX - gesture.x;
    const dy = t.clientY - gesture.y;
    if (!gesture.axis) {
      if (Math.hypot(dx, dy) < AXIS_LOCK_PX) return;
      gesture.axis = Math.abs(dx) > Math.abs(dy) ? "x" : "y";
    }
    if (gesture.axis === "y") swipe = Math.max(0, dy);
    else if (gesture.onArt) dragArt(gesture, dx, e.timeStamp);
  }
  function onTouchEnd(e: TouchEvent) {
    const g = gesture;
    gesture = null;
    if (g?.axis === "x" && g.onArt) releaseArt(g, e.type === "touchcancel");
    // Closing leaves the view where the finger let go; the out transition takes it from there.
    if (g?.axis === "y" && swipe > CLOSE_SWIPE_PX) close();
    else swipe = 0;
  }

  // --- cover swipe: left plays the next track, right the previous one (no restart) ----------

  const canSkip = (dx: number) => (dx < 0 ? Q.next(player.queue, false) !== null : Q.prev(player.queue).pos !== player.queue.pos);

  const artTransform = (x: number, w: number) => (x ? `translateX(${x}px) rotate(${(x / w) * 5}deg)` : "");

  function dragArt(g: Gesture, dx: number, t: number) {
    if (!art) return;
    const w = art.offsetWidth;
    g.dx = canSkip(dx) ? dx : resist(dx, w);
    g.samples.push({ x: dx, t });
    while (g.samples.length > 2 && t - g.samples[0].t > 100) g.samples.shift();
    art.style.transform = artTransform(g.dx, w);
  }

  async function releaseArt(g: Gesture, cancelled: boolean) {
    const swipeArt = await artSwipe?.catch(() => null);
    if (!art) return;
    // Not loaded (offline since the page opened): the cover just goes back.
    if (!swipeArt) return void (art.style.transform = "");
    await swipeArt.releaseArt(art, g, cancelled, {
      canSkip,
      transform: artTransform,
      next: () => player.next(),
      previous: () => player.prev({ restart: false }),
      busy: (on) => (artBusy = on),
      reducedMotion: !!reducedMotion?.matches,
    });
  }

  function showQueue() {
    // On phones the queue page takes this view's place in the history; wide screens show it beside the page.
    player.queueOpen = true;
    if (player.nowPlayingOpen) close();
    // The focus goes into the queue; this view then does not hand it back to what opened it.
    void focusQueueSoon(document);
  }
  // WCAG 2.4.3 / 2.1.2: a modal view takes the focus when it opens, keeps Tab inside, and gives
  // the focus back to what opened it when it closes.
  let dialogEl = $state<HTMLElement>();
  $effect(() => {
    const opener = document.activeElement as HTMLElement | null;
    dialogEl?.focus();
    return () => {
      leaveDialog(opener, document, ui);
    };
  });

  function keepFocus(e: KeyboardEvent) {
    if (e.key !== "Tab" || !dialogEl) return;
    const items = [...dialogEl.querySelectorAll<HTMLElement>("a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex='-1'])")].filter(
      (el) => el.offsetParent !== null,
    );
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    const at = document.activeElement;
    if (e.shiftKey && (at === first || at === dialogEl)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && at === last) {
      e.preventDefault();
      first.focus();
    }
  }
</script>

<!-- Capture: before an open menu (which closes on the same key) has closed, so only it closes. -->
<svelte:window onkeydowncapture={(e) => closesOnEscape(e, ui) && close()} />

<div
  bind:this={dialogEl}
  onkeydown={keepFocus}
  class="np"
  role="dialog"
  aria-modal="true"
  aria-label={t("Jetzt läuft")}
  tabindex="-1"
  style:transform={swipe ? `translateY(${swipe}px)` : undefined}
  class:swiping={swipe > 0}
  ontouchstart={onTouchStart}
  ontouchmove={onTouchMove}
  ontouchend={onTouchEnd}
  ontouchcancel={onTouchEnd}
  out:sink
>
  {#if backdrop}
    <!-- The wrapper holds the opacity: however many backdrops are fading, no more of a cover than
         this ever shows, which the text colours rely on. -->
    <div class="backdrops" class:off={wave} aria-hidden="true">
      {#key backdrop}
        <div
          class="backdrop"
          class:paused={!player.playing || !motion}
          style:--speed={motion || 1}
          transition:fade={{ duration: reducedMotion?.matches ? 0 : BACKDROP_FADE_MS }}
        >
          <div class="layer a" style:background-image="url({backdrop})" use:keepDrift></div>
          <div class="layer b" style:background-image="url({backdrop})" use:keepDrift></div>
        </div>
      {/key}
    </div>
  {/if}

  <!-- Not a <header>: inside the dialog it would be a second banner landmark of the page. -->
  <div class="top">
    <button class="icon-btn" onclick={close} aria-label={t("Schließen")} title={t("Schließen (Esc)")}><Icon name="down" size={24} /></button>
    <div class="source">
      {#if player.source && player.playsFromSource}
        <span class="label">{player.source.kind}</span>
        {#if player.source.path}<a class="name" href={href(player.source.path)}>{player.source.name}</a>
        {:else}<span class="name">{player.source.name}</span>{/if}
      {:else}
        <span class="label">
          {t("Jetzt läuft")}{#if player.radio}
            {t("· Radio")}{/if}
        </span>
      {/if}
      {#if devices.target}<span class="remote">{target()?.name ? t("Auf {device}", { device: target()!.name }) : t("Auf anderem Gerät")}</span>{/if}
    </div>
    {#if others().length || devices.target}
      <button class="icon-btn" class:on={!!devices.target} onclick={() => (devices.picker = true)} aria-label={t("Gerät steuern")} title={t("Gerät steuern")}>
        <Icon name="devices" size={20} />
      </button>
    {/if}
    <button class="icon-btn" onclick={showQueue} aria-label={t("Warteschlange")} title={t("Warteschlange")}><Icon name="queue" size={20} /></button>
  </div>

  {#if track}
    <div class="body">
      <div class="art" class:wave bind:this={art}>
        {#if switchable}
          <!-- Cover and sound wave take turns with a tap; the choice is kept (visualizer.svelte.ts). -->
          <button class="switch" onclick={toggleVisualizer} aria-label={wave ? t("Cover zeigen") : t("Soundwave zeigen")}>
            {#if wave}
              {#if SoundWave}<SoundWave />{/if}
            {:else}
              <Cover hash={track.cover} size={600} alt={t("Cover von {album}", { album: track.album ?? "" })} />
            {/if}
          </button>
        {:else}
          <Cover hash={track.cover} size={600} alt={t("Cover von {album}", { album: track.album ?? "" })} />
        {/if}
      </div>

      <div class="info">
        <div class="meta">
          <h2 title={track.title}>{track.title}</h2>
          <div class="artist"><ArtistLinks {track} /></div>
          <a class="album" href={href(`/albums/${track.album_id}`)}>{track.album}</a>
          {#if lossless}<span class="lossless">{t("Lossless")}</span>{/if}
        </div>
        {#if !player.audiobook}<Heart {track} size={22} />{/if}
        <button
          class="icon-btn"
          aria-label={t("Mehr zu {title}", { title: track.title })}
          title={t("Mehr")}
          aria-haspopup="menu"
          aria-expanded="false"
          onclick={(e) => openTrackMenu(e, [track])}
        >
          <Icon name="more" size={22} />
        </button>
      </div>

      <div class="transport">
        <div class="seek">
          <div class="seekbar">
            <input
              type="range"
              min="0"
              {max}
              step="0.1"
              value={shown}
              style:--p="{progress}%"
              aria-label={t("Position")}
              aria-valuetext={t("{pos} von {total}", { pos: duration(shown * 1000), total: duration(player.duration * 1000) })}
              oninput={(e) => (dragging = Number(e.currentTarget.value))}
              onchange={(e) => {
                player.seek(Number(e.currentTarget.value));
                dragging = null;
              }}
            />
            {#if player.audiobook}<ChapterMarks />{/if}
          </div>
          <div class="times"><span>{duration(shown * 1000)}</span><span>{duration(player.duration * 1000)}</span></div>
        </div>

        <div class="controls">
          {#if player.audiobook}<SkipButton back size={22} />{:else}<button
              class="icon-btn"
              class:on={player.queue.shuffle}
              onclick={() => player.toggleShuffle()}
              disabled={player.radio}
              title={player.radio ? t("Radio hat schon eine eigene Reihenfolge") : t("Zufallswiedergabe")}
              aria-pressed={player.queue.shuffle}
              aria-label={t("Zufallswiedergabe")}
            >
              <Icon name="shuffle" size={22} />
            </button>{/if}
          <button class="icon-btn big" onclick={() => player.prev()} aria-label={t("Zurück")}><Icon name="prev" size={28} /></button>
          <button class="playpause" onclick={() => player.toggle()} aria-label={player.playing ? t("Pause") : t("Abspielen")}>
            {#if player.buffering && player.playing}<span class="spin" aria-hidden="true"></span>{/if}
            <Icon name={player.playing ? "pause" : "play"} size={30} />
          </button>
          <button class="icon-btn big" onclick={() => player.next()} aria-label={t("Weiter")}><Icon name="next" size={28} /></button>
          {#if player.audiobook}<SkipButton size={22} />{:else}<button
              class="icon-btn repeat"
              class:on={player.queue.repeat !== "off"}
              onclick={() => player.cycleRepeat()}
              aria-label={t(REPEAT_LABELS[player.queue.repeat])}
              title={t("Wiederholen")}
            >
              <Icon name="repeat" size={22} />
              {#if player.queue.repeat === "one"}<span class="one">1</span>{/if}
            </button>{/if}
        </div>

        <div class="volume" class:remote={!!devices.target}>
          <button class="icon-btn" onclick={() => player.setMuted(!player.muted)} aria-label={player.muted ? t("Ton an") : t("Stumm")}>
            <Icon name={player.muted || player.volume === 0 ? "mute" : "volume"} size={18} />
          </button>
          <input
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
        </div>
      </div>
      {#if player.audiobook}<BookTools />{/if}
      {#if player.error}<p class="error" role="status">{player.error}</p>{/if}
    </div>
  {:else}
    <p class="idle">{t("Nichts in der Warteschlange")}</p>
  {/if}
</div>

<style>
  .np {
    position: fixed;
    inset: var(--frame-top, 0px) 0 0 0;
    z-index: 30;
    display: flex;
    flex-direction: column;
    background: var(--bg);
    overflow: hidden auto;
    /* The status bar is already above it: --frame-top in app.css. */
    padding: 0 0 env(safe-area-inset-bottom);
    animation: rise 0.22s ease-out;
    transition: transform 0.2s ease-out;
    /* Colours for what lies over the cover: see app.css. */
    --text-muted: var(--np-muted);
    --text-faint: var(--np-muted);
    --accent: var(--np-accent);
    --danger: var(--np-danger);
  }
  .np input {
    --surface-2: var(--np-rest);
  }
  .np.swiping {
    transition: none;
  }
  @keyframes rise {
    from {
      transform: translateY(40px);
      opacity: 0;
    }
  }
  /* Two blurred copies of the cover drift, turn and breathe against each other very slowly, so
     the colours flow like a calm visualisation. Only transforms animate, so the blur is not
     recomputed per frame. It rests while playback is paused. */
  .backdrops {
    transition: opacity 0.4s;
    /* WCAG 1.4.3 / 1.4.11 over any cover: more would need other colours (app.css, --np-*) */
    opacity: 0.18;
    pointer-events: none;
  }
  .backdrop {
    position: absolute;
    inset: 0;
    overflow: hidden;
  }
  .layer {
    position: absolute;
    inset: -25%;
    background-size: cover;
    background-position: center;
    filter: blur(56px) saturate(1.4);
    will-change: transform;
    animation: drift-a calc(30s / var(--speed, 1)) ease-in-out infinite alternate;
  }
  .layer.b {
    opacity: 0.6;
    animation: drift-b calc(39s / var(--speed, 1)) ease-in-out infinite alternate;
  }
  .paused .layer {
    animation-play-state: paused;
  }
  @keyframes drift-a {
    from {
      transform: translate(-4%, -3%) rotate(-6deg) scale(1.05);
    }
    to {
      transform: translate(4%, 3%) rotate(8deg) scale(1.2);
    }
  }
  /* Mirrored and turned, so its colours land in different places than layer a. */
  @keyframes drift-b {
    from {
      transform: translate(5%, 2%) rotate(180deg) scale(-1.2, 1.2);
    }
    to {
      transform: translate(-3%, -4%) rotate(160deg) scale(-1.05, 1.05);
    }
  }
  .top,
  .body,
  .idle {
    position: relative;
  }
  .top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 12px 16px;
  }
  .source {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
  }
  .label {
    color: var(--text-muted);
    font-size: 0.8rem;
    text-transform: uppercase;
    letter-spacing: 0.08em;
  }
  .name {
    max-width: 100%;
    color: var(--text);
    font-weight: 600;
    font-size: 0.92rem;
    text-decoration: none;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  a.name:hover {
    text-decoration: underline;
  }
  .remote {
    max-width: 100%;
    color: var(--accent);
    font-size: 0.8rem;
    font-weight: 600;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .body {
    flex: 1;
    width: min(440px, 100%);
    margin: 0 auto;
    padding: 8px 24px 28px;
    display: flex;
    flex-direction: column;
    gap: 22px;
  }
  /* Phones: title, seek bar and controls sit at the bottom within thumb reach; the cover is
     centred in the space above them (its auto margins take that space). */
  .art {
    width: min(100%, 46dvh);
    margin: auto;
    /* not wider: in the light theme it darkens what lies behind the title */
    box-shadow: 0 12px 32px rgb(0 0 0 / 0.3);
    border-radius: var(--radius-sm);
  }
  /* The sound wave lies directly on the view: no frame, no shadow, no backdrop behind it. */
  .art.wave {
    aspect-ratio: 1;
    box-shadow: none;
  }
  .backdrops.off {
    opacity: 0;
  }
  .switch {
    display: block;
    width: 100%;
    height: 100%;
    padding: 0;
    border: 0;
    background: none;
    color: inherit;
    border-radius: inherit;
    cursor: pointer;
  }
  .info {
    display: flex;
    align-items: center;
    gap: 4px;
  }
  .meta {
    flex: 1;
    min-width: 0;
  }
  h2 {
    margin: 0 0 4px;
    font-size: 1.4rem;
    letter-spacing: -0.01em;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .meta a,
  .artist {
    display: block;
    color: var(--text-muted);
    text-decoration: none;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .meta a:hover {
    color: var(--text);
  }
  .meta .album {
    font-size: 0.88rem;
    /* WCAG 2.5.8: 24 px to tap, also on a narrow phone where it lies close to the artist link */
    line-height: 24px;
    color: var(--text-faint);
  }
  /* Text in the muted colour with a frame, so the state is not told by colour alone. */
  .lossless {
    display: inline-block;
    margin-top: 4px;
    padding: 0 6px;
    border: 1px solid currentColor;
    border-radius: 4px;
    color: var(--text-muted);
    font-size: 0.75rem;
    font-weight: 600;
    line-height: 18px;
    letter-spacing: 0.04em;
  }
  .seekbar {
    position: relative;
  }
  .seek input {
    width: 100%;
    display: block;
  }
  .times {
    display: flex;
    justify-content: space-between;
    margin-top: 4px;
    color: var(--text-muted);
    font-size: 0.8rem;
    font-variant-numeric: tabular-nums;
  }
  .controls {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .icon-btn.big {
    width: 52px;
    height: 52px;
    color: var(--text);
  }
  .playpause {
    position: relative;
    width: 68px;
    height: 68px;
    border-radius: 50%;
    border: 0;
    display: grid;
    place-items: center;
    background: var(--text);
    color: var(--bg);
    cursor: pointer;
  }
  .spin {
    position: absolute;
    inset: -5px;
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
    right: 4px;
    bottom: 3px;
    font-size: 0.6rem;
    font-weight: 700;
  }
  .volume {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .volume input {
    flex: 1;
  }
  .error {
    margin: 0;
    text-align: center;
    color: var(--danger);
    font-size: 0.88rem;
  }
  .idle {
    margin: auto;
    color: var(--text-muted);
  }
  .transport {
    display: flex;
    flex-direction: column;
    gap: 22px;
  }
  /* Desktop: everything fits the window; the cover takes the height that is left, and seek bar,
     controls and volume share one row across the full width. */
  @media (min-width: 900px) {
    .np {
      overflow: hidden;
    }
    .body {
      width: 100%;
      min-height: 0;
      padding: 0 32px 24px;
      gap: 20px;
    }
    .art {
      flex: 1 1 0;
      min-height: 0;
      width: auto;
      max-width: 100%;
      aspect-ratio: 1;
    }
    .info {
      width: min(640px, 100%);
      margin: 0 auto;
    }
    .transport {
      flex-direction: row;
      align-items: center;
      gap: 28px;
    }
    .controls {
      order: -1;
      gap: 6px;
    }
    .playpause {
      width: 56px;
      height: 56px;
    }
    .seek {
      flex: 1;
      display: flex;
      align-items: center;
      gap: 12px;
    }
    .times {
      display: contents;
    }
    .times span:first-child {
      order: -1;
    }
    .volume {
      width: 180px;
    }
  }
  /* Phones set the volume with their own buttons, except while they steer another device:
     a web page cannot take over the volume buttons. */
  @media (hover: none) and (pointer: coarse) {
    .volume:not(.remote) {
      display: none;
    }
  }
  /* Phones swipe the cover sideways to skip; vertical scrolling stays with the browser. */
  @media (max-width: 899px) {
    .art {
      touch-action: pan-y;
    }
  }
</style>
