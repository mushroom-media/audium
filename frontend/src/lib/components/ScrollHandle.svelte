<script lang="ts">
  import { untrack } from "svelte";
  import { gripTop, scrollForGrip } from "../scrollHandle";

  // A grip at the right edge of long lists (touch devices): drag it to run through the list fast.
  // It shows while the list scrolls and while it is held, then fades away. Like the A-Z strip it is
  // a touch-only shortcut for a list that scrolls anyway, so it is not offered to screen readers.
  let {
    scrollTop,
    total,
    viewport,
    onseek,
    clear = false,
  }: {
    scrollTop: number;
    /** The height of everything that scrolls. */
    total: number;
    viewport: number;
    onseek: (top: number) => void;
    /** Sit left of the A-Z strip instead of over it. */
    clear?: boolean;
  } = $props();

  const GRIP = 56;
  let track = $state(0);
  let held = $state<number | null>(null); // where on the grip the finger took hold
  let awake = $state(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lastTop = untrack(() => scrollTop);

  const top = $derived(gripTop(scrollTop, total, viewport, track, GRIP));

  // Any movement wakes the grip; a second of rest puts it away again (never while held).
  $effect(() => {
    if (scrollTop === lastTop) return;
    lastTop = scrollTop;
    awake = true;
    clearTimeout(timer);
    timer = setTimeout(() => (awake = false), 1200);
    return () => clearTimeout(timer);
  });

  let strip: HTMLDivElement;

  function seek(clientY: number) {
    const r = strip.getBoundingClientRect();
    onseek(scrollForGrip(clientY - r.top - (held ?? GRIP / 2), total, viewport, track, GRIP));
  }

  function down(e: PointerEvent) {
    e.preventDefault();
    strip.setPointerCapture(e.pointerId);
    const r = strip.getBoundingClientRect();
    held = Math.min(GRIP, Math.max(0, e.clientY - r.top - top));
    navigator.vibrate?.(5);
  }
</script>

<div class="strip" class:clear class:on={awake || held !== null} bind:this={strip} bind:clientHeight={track} aria-hidden="true">
  <div
    class="grip"
    role="presentation"
    class:held={held !== null}
    style:top="{top}px"
    style:height="{GRIP}px"
    onpointerdown={down}
    onpointermove={(e) => held !== null && seek(e.clientY)}
    onpointerup={() => (held = null)}
    onpointercancel={() => (held = null)}
  ></div>
</div>

<style>
  .strip {
    position: absolute;
    inset: 0 0 0 auto;
    width: 32px;
    z-index: 3;
    display: none;
    pointer-events: none;
    opacity: 0;
    transition: opacity 0.25s;
  }
  .strip.clear {
    right: 30px;
  }
  .strip.on {
    opacity: 1;
  }
  .grip {
    position: absolute;
    right: 0;
    width: 32px;
    /* The visible bar is thin; the whole 32 px wide area takes the finger (WCAG 2.5.8). */
    pointer-events: none;
    touch-action: none;
    user-select: none;
    -webkit-user-select: none;
  }
  .grip::after {
    content: "";
    position: absolute;
    inset: 4px 4px 4px auto;
    width: 6px;
    border-radius: 3px;
    background: var(--accent);
    transition: width 0.15s;
  }
  .grip.held::after {
    width: 12px;
  }
  /* Phones and tablets: there is no scrollbar to grab. With a mouse the scrollbar does the job. */
  @media (pointer: coarse) {
    .strip {
      display: block;
    }
    .strip.on .grip {
      pointer-events: auto;
    }
  }
</style>
