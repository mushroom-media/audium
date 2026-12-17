// The checks of ui.e2e.ts, run inside the page: console and network, structure, keyboard focus,
// layout and motion. Each returns a list of findings (empty = fine) that name the element, so a
// failing test says what to fix.
import { expect, type Page, type Request } from "@playwright/test";

/** The event stream stays open for good; nothing waits for it, and closing the page aborts it. */
const longLived = (url: string) => new URL(url).pathname.endsWith("/events");

/** Collects console errors, uncaught exceptions and failed requests (4xx, 5xx, aborted) from now
 * on. `stop()` returns them; call it before the page closes or navigates away, which aborts what
 * is still open. */
export function watchErrors(page: Page) {
  const found: string[] = [];
  const pending = new Set<Request>();
  const onConsole = (m: { type(): string; text(): string; location(): { url: string } }) => {
    if (m.type() === "error") found.push(`console: ${m.text()} (${m.location().url})`);
  };
  const onPageError = (e: Error) => found.push(`exception: ${e.message}`);
  // Audio streams load as long as they play: their errors count, but nothing waits for their end.
  const onRequest = (r: Request) => {
    if (!longLived(r.url()) && r.resourceType() !== "media") pending.add(r);
  };
  const onFinished = async (r: Request) => {
    pending.delete(r);
    const res = await r.response();
    if (res && res.status() >= 400) found.push(`HTTP ${res.status()}: ${r.method()} ${r.url()}`);
  };
  const onFailed = (r: Request) => {
    pending.delete(r);
    if (!longLived(r.url())) found.push(`request failed (${r.failure()?.errorText}): ${r.method()} ${r.url()}`);
  };
  page.on("console", onConsole);
  page.on("pageerror", onPageError);
  page.on("request", onRequest);
  page.on("requestfinished", onFinished);
  page.on("requestfailed", onFailed);
  return {
    /** Waits until no request is open any more (the page has loaded what it shows). */
    async settle() {
      await expect.poll(() => pending.size, { message: "requests still open", timeout: 30_000 }).toBe(0);
    },
    stop() {
      page.off("console", onConsole);
      page.off("pageerror", onPageError);
      page.off("request", onRequest);
      page.off("requestfinished", onFinished);
      page.off("requestfailed", onFailed);
      return found;
    },
  };
}

/** Exactly one h1, a title of the form "<page> – audium", one main landmark, navigation. Names of
 * buttons, links and fields are axe's (button-name, link-name, label), on every page already. */
export function structure(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    const shown = (el: Element) => el.checkVisibility({ visibilityProperty: true }) && !el.closest("[aria-hidden=true], [inert]");
    // a heading of level 1 for screen readers: an h1 not set to another level, or role=heading level 1
    const h1 = [...document.querySelectorAll('h1, [role=heading][aria-level="1"]')].filter((h) => shown(h) && (h.getAttribute("aria-level") ?? "1") === "1");
    if (h1.length !== 1) out.push(`${h1.length} h1 instead of one: ${h1.map((h) => JSON.stringify(h.textContent?.trim())).join(", ")}`);
    if (!/^\S.* – audium$/.test(document.title)) out.push(`title ${JSON.stringify(document.title)} does not name the page ("<page> – audium")`);
    const mains = [...document.querySelectorAll("main, [role=main]")].filter(shown);
    if (mains.length !== 1) out.push(`${mains.length} main landmarks instead of one`);
    if (![...document.querySelectorAll("nav, [role=navigation]")].some(shown)) out.push("no navigation landmark");
    return out;
  });
}

export interface Focus {
  /** Stays the same for the same element during a test. */
  key: number;
  /** Tag, name and classes, to find it. */
  what: string;
  /** null: no element in the page has the focus (it left the document). */
  findings: string[];
  inDialog: boolean;
}

/** Inspects the element that has the focus: a focus indicator (outline or box shadow, on it or on
 * an ancestor up to two levels, for :focus-within) with a contrast of 3:1 or more against what is
 * around it (WCAG 2.4.7, 1.4.11), and not hidden behind other content or outside the window
 * (2.4.11). Contrast over a picture is not measured (the ui-pruefer looks at that). */
export function inspectFocus(page: Page): Promise<Focus | null> {
  return page.evaluate(async () => {
    // The focus ring may fade in (a transition, near zero with reduced motion): measure its end.
    const el = document.activeElement as HTMLElement | null;
    const onRing = (a: Animation) => {
      const target = (a.effect as KeyframeEffect | null)?.target;
      return !!target && !!el && (target === el || target === el.parentElement || target === el.parentElement?.parentElement);
    };
    // Only what ends within a second: a fade. (The position of a playing track moves for minutes.)
    const shortly = (a: Animation) => {
      const t = a.effect?.getComputedTiming();
      return !!t && t.iterations !== Infinity && typeof t.endTime === "number" && t.endTime - Number(a.currentTime ?? 0) <= 1000;
    };
    const fading = document.getAnimations().filter((a) => a.playState === "running" && shortly(a) && onRing(a));
    await Promise.all(fading.map((a) => a.finished.catch(() => undefined)));
    if (!el || el === document.body || el === document.documentElement) return null;
    const w = window as unknown as { __keys?: WeakMap<Element, number>; __next?: number };
    w.__keys ??= new WeakMap();
    if (!w.__keys.has(el)) w.__keys.set(el, (w.__next = (w.__next ?? 0) + 1));
    const name = (el.getAttribute("aria-label") ?? el.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 40);
    const what = `<${el.tagName.toLowerCase()}${el.className && typeof el.className === "string" ? ` class="${el.className}"` : ""}> "${name}"`;
    const findings: string[] = [];

    // Colours through a canvas: it understands every CSS colour syntax and gives sRGB bytes.
    const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
    const rgba = (css: string): [number, number, number, number] => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = "#000";
      ctx.fillStyle = css;
      ctx.fillRect(0, 0, 1, 1);
      const d = ctx.getImageData(0, 0, 1, 1).data;
      return [d[0], d[1], d[2], d[3] / 255];
    };
    const over = (top: number[], below: number[]) => [0, 1, 2].map((i) => top[i] * top[3] + below[i] * (1 - top[3]));
    const lum = (c: number[]) => {
      const l = c.map((v) => {
        const s = v / 255;
        return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2];
    };
    const contrast = (a: number[], b: number[]) => {
      const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
      return (x + 0.05) / (y + 0.05);
    };
    /** The colour behind `from` (itself included), or null over a picture or gradient. */
    const background = (from: Element | null): number[] | null => {
      const layers: number[][] = [];
      for (let n = from; n; n = n.parentElement) {
        const s = getComputedStyle(n);
        if (s.backgroundImage !== "none") return null;
        const c = rgba(s.backgroundColor);
        if (c[3] > 0) layers.push(c);
        if (c[3] >= 1) break;
      }
      let base = rgba(getComputedStyle(document.documentElement).backgroundColor);
      if (base[3] < 1) base = [255, 255, 255, 1];
      let result = base.slice(0, 3);
      for (const layer of layers.reverse()) result = over(layer, result);
      return result;
    };

    // The focus indicator: on the element, or on a wrapper that shows :focus-within.
    let ring: { on: Element; color: number[]; inside: boolean } | null = null;
    for (let n: Element | null = el, up = 0; n && up <= 2 && !ring; n = n.parentElement, up++) {
      const s = getComputedStyle(n);
      if (s.outlineStyle !== "none" && parseFloat(s.outlineWidth) >= 1) {
        const c = rgba(s.outlineColor);
        if (c[3] > 0) ring = { on: n, color: c, inside: parseFloat(s.outlineOffset) < 0 };
      } else if (s.boxShadow !== "none") {
        const m = s.boxShadow.match(/(rgba?\([^)]*\)|#[0-9a-f]+|[a-z]+\([^)]*\))/i);
        const c = m ? rgba(m[1]) : null;
        if (c && c[3] > 0) ring = { on: n, color: c, inside: s.boxShadow.includes("inset") };
      }
    }
    if (!ring) findings.push("no visible focus indicator (outline or box-shadow)");
    else {
      const behind = background(ring.inside ? ring.on : ring.on.parentElement);
      if (behind) {
        const ratio = contrast(over(ring.color, behind), behind);
        if (ratio < 3) findings.push(`focus indicator has a contrast of ${ratio.toFixed(2)}:1 against its background (3:1 needed)`);
      }
    }

    // Not hidden (2.4.11): some of it in the window, and not under other content there.
    const r = el.getBoundingClientRect();
    const vw = document.documentElement.clientWidth;
    const vh = document.documentElement.clientHeight;
    const left = Math.max(r.left, 0);
    const right = Math.min(r.right, vw);
    const top = Math.max(r.top, 0);
    const bottom = Math.min(r.bottom, vh);
    if (right - left < 1 || bottom - top < 1) findings.push("outside the window while focused");
    else {
      const points: [number, number][] = [];
      for (const fx of [0.5, 0.2, 0.8]) for (const fy of [0.5, 0.2, 0.8]) points.push([left + (right - left) * fx, top + (bottom - top) * fy]);
      const hits = points.map(([x, y]) => document.elementFromPoint(x, y));
      const seen = hits.some((h) => h && (el.contains(h) || h.contains(el)));
      if (!seen) {
        const by = hits.find((h) => h)!;
        findings.push(`hidden behind <${by?.tagName.toLowerCase()} class="${by?.getAttribute("class") ?? ""}"> while focused`);
      }
    }
    return { key: w.__keys.get(el)!, what, findings, inDialog: !!el.closest("dialog, [role=dialog], [aria-modal=true], [role=menu]") };
  });
}

/** Elements that look like controls but Tab never reaches (WCAG 2.1.1): an interactive role or a
 * native control taken out of the tab order without a roving tabindex in its group, and areas with
 * a pointer cursor that hold nothing focusable. `root`: only inside this element. */
export function unreachable(page: Page, root = "body"): Promise<string[]> {
  return page.evaluate((rootSel) => {
    const out: string[] = [];
    const scope = document.querySelector(rootSel);
    if (!scope) return [`${rootSel} not found`];
    const ROLES =
      "button, link, menuitem, menuitemcheckbox, menuitemradio, tab, checkbox, switch, radio, slider, option, treeitem, combobox, textbox, searchbox, spinbutton".split(
        ", ",
      );
    const NATIVE = "a[href], button, input:not([type=hidden]), select, textarea, summary";
    const GROUPS = "[role=menu], [role=menubar], [role=tablist], [role=listbox], [role=radiogroup], [role=toolbar], [role=grid], [role=tree], [role=treegrid]";
    const FOCUSABLE = `${NATIVE}, [tabindex]`;
    const shown = (el: Element) => {
      if (!el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) || el.closest("[aria-hidden=true], [inert]")) return false;
      const r = el.getBoundingClientRect();
      return r.width > 1 && r.height > 1;
    };
    const describe = (el: Element) =>
      `<${el.tagName.toLowerCase()} class="${el.getAttribute("class") ?? ""}"> "${(el.getAttribute("aria-label") ?? el.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 40)}"`;
    const inTabOrder = (el: Element) => (el as HTMLElement).tabIndex >= 0 && !(el as HTMLButtonElement).disabled;

    for (const el of scope.querySelectorAll<HTMLElement>(`${NATIVE}, [role]`)) {
      const role = el.getAttribute("role");
      if (!el.matches(NATIVE) && !(role && ROLES.includes(role))) continue;
      if (!shown(el) || (el as HTMLButtonElement).disabled || el.getAttribute("aria-disabled") === "true") continue;
      if (el.tabIndex >= 0) continue;
      // a roving tabindex: one item of the group is in the tab order, the arrow keys move inside
      const group = el.closest(GROUPS);
      if (group && [...group.querySelectorAll(FOCUSABLE)].some(inTabOrder)) continue;
      // radios share one tab stop per name
      if (el instanceof HTMLInputElement && el.type === "radio") continue;
      out.push(`not reachable with Tab: ${describe(el)}`);
    }
    for (const el of scope.querySelectorAll<HTMLElement>("*")) {
      if (getComputedStyle(el).cursor !== "pointer") continue;
      if (el.parentElement && getComputedStyle(el.parentElement).cursor === "pointer") continue; // only the top of an area
      if (!shown(el)) continue;
      if (inTabOrder(el) || el.closest("label") || el.closest(FOCUSABLE)?.matches(NATIVE)) continue;
      if ([...el.querySelectorAll(FOCUSABLE)].some((c) => inTabOrder(c) && shown(c))) continue;
      out.push(`clickable with the mouse only: ${describe(el)}`);
    }
    return out;
  }, root);
}

/** Presses Tab (or Shift+Tab) up to `max` times from where the focus is, and inspects each element
 * it reaches. Stops when the focus leaves the page or comes back to the first element. Findings:
 * those of each element, Tab that moves nothing, and a cycle that does not include the start (a
 * trap). `inside`: the focus has to stay in a dialog or menu. `key`: ArrowDown moves through a menu.
 * `fromStart`: Shift+Tab from the first element (`focusFirst`), to come in at the end of the page. */
export async function tabWalk(
  page: Page,
  {
    max,
    back = false,
    inside = false,
    key = "Tab",
    fromStart = false,
  }: { max: number; back?: boolean; inside?: boolean; key?: "Tab" | "ArrowDown"; fromStart?: boolean },
) {
  const findings: string[] = [];
  const keys: number[] = [];
  const reached: string[] = [];
  let left = false;
  let outside = false;
  for (let i = 0; i < max; i++) {
    await page.keyboard.press(!back ? key : key === "Tab" ? "Shift+Tab" : "ArrowUp");
    const focus = await inspectFocus(page);
    // Shift+Tab from the first element leaves the page once, the next one comes in at its end
    if (!focus && fromStart && i === 0) continue;
    if (!focus && inside) {
      // A modal <dialog> lets Tab go on to the browser itself after its last element, and the
      // next Tab comes back into the dialog. Twice in a row, the focus is lost.
      if (outside) {
        findings.push("the focus left the dialog");
        break;
      }
      outside = true;
      continue;
    }
    outside = false;
    if (!focus) {
      left = true;
      break;
    }
    if (inside && !focus.inDialog) findings.push(`the focus left the dialog to ${focus.what}`);
    if (keys.length && focus.key === keys[keys.length - 1]) {
      findings.push(`Tab does not move on from ${focus.what}`);
      break;
    }
    if (keys.includes(focus.key)) {
      if (focus.key !== keys[0]) findings.push(`focus trap: Tab goes round without the start, back to ${focus.what}`);
      break;
    }
    keys.push(focus.key);
    reached.push(focus.what);
    for (const f of focus.findings) findings.push(`${focus.what}: ${f}`);
    if (findings.length > 20) break;
  }
  return { findings, reached, left };
}

/** Waits until the geometry of the page has not changed for three polls. A page that sizes one part by
 * what it measures of another (the spacer under the floating head of the library on phones, which a
 * ResizeObserver reports) is one rendering step behind for a moment after its data arrives; a script
 * running in that moment sees rows under the head that no one sees painted. Polled from here with
 * real time, not with requestAnimationFrame in the page: a test with a paused fake clock has none. */
async function atRest(page: Page) {
  const geometry = () =>
    page.evaluate(() =>
      [
        document.documentElement.scrollHeight,
        ...[...document.querySelectorAll("main *, nav *, header *, aside *, [role=dialog] *")].map((e) => {
          const r = e.getBoundingClientRect();
          return `${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.width)},${Math.round(r.height)}`;
        }),
      ].join(";"),
    );
  let last = "";
  for (let still = 0, polls = 0; still < 3 && polls < 100; polls++) {
    const now = await geometry();
    still = now === last ? still + 1 : 0;
    last = now;
    if (still < 3) await new Promise((resolve) => setTimeout(resolve, 30));
    // A page that never comes to rest is a finding of its own, not a measurement to take anyway.
    if (still < 3 && polls === 99) throw new Error("layout: the geometry of the page keeps changing, it never came to rest");
  }
}

/** Layout (WCAG 1.4.10, 2.5.8 is axe's target-size): the page does not scroll sideways, no control
 * or heading is cut off by its container or sticks out of the window, and none lies under other
 * content (its middle can be clicked). The landmarks (navigation, page, player, queue) do not
 * overlap (only for the whole page, `root` body). Scroll areas may hide what is scrolled away; areas made to scroll sideways
 * (`overflow-x: auto`, not vertically) may be wider than the window. */
export async function layout(page: Page, root = "body"): Promise<string[]> {
  await atRest(page);
  return page.evaluate((rootSel) => {
    const out: string[] = [];
    const scope = document.querySelector(rootSel);
    if (!scope) return [`${rootSel} not found`];
    const root = document.scrollingElement ?? document.documentElement;
    if (root.scrollWidth > root.clientWidth + 1) out.push(`the page scrolls sideways: ${root.scrollWidth} px wide in ${root.clientWidth} px`);
    const describe = (el: Element) =>
      `<${el.tagName.toLowerCase()} class="${el.getAttribute("class") ?? ""}"> "${(el.getAttribute("aria-label") ?? el.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 40)}"`;
    const shown = (el: Element) => el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && !el.closest("[aria-hidden=true], [inert]");
    const scrolls = (v: string) => v === "auto" || v === "scroll";
    /** A row made to scroll sideways (a shelf of covers): low, not a page or a panel. (Its
     * overflow-y computes to auto too, so the style does not tell.) */
    const sidewaysRow = (el: Element) => scrolls(getComputedStyle(el).overflowX) && el.clientHeight < innerHeight / 2;

    // areas that scroll sideways although that is not what they are for
    for (const el of document.querySelectorAll<HTMLElement>("*")) {
      const s = getComputedStyle(el);
      if (!scrolls(s.overflowX) || el.scrollWidth <= el.clientWidth + 1 || !shown(el)) continue;
      if (sidewaysRow(el)) continue;
      out.push(`scrolls sideways: ${describe(el)} (${el.scrollWidth} px in ${el.clientWidth} px)`);
    }

    const vw = document.documentElement.clientWidth;
    const vh = document.documentElement.clientHeight;
    const controls = [
      ...scope.querySelectorAll<HTMLElement>(
        "a[href], button, input:not([type=hidden]), select, textarea, [role=button], [role=link], [role=menuitem], [role=tab], [role=slider], [role=switch], [role=checkbox], h1, h2, h3",
      ),
    ];
    for (const el of controls) {
      if (!shown(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.width <= 1 || r.height <= 1) continue; // visually hidden on purpose (sr-only)
      // cut off by a container that does not scroll, or out of the window sideways
      let inScroller = false;
      let sideways = false;
      let cut: Element | null = null;
      for (let n = el.parentElement; n && n !== document.body; n = n.parentElement) {
        const s = getComputedStyle(n);
        if (sidewaysRow(n)) sideways = true;
        if (scrolls(s.overflowX) || scrolls(s.overflowY)) {
          inScroller = true;
          continue;
        }
        if (s.overflowX === "visible" && s.overflowY === "visible") continue;
        if (s.textOverflow === "ellipsis") continue; // shortened on purpose, with "…"
        const c = n.getBoundingClientRect();
        const clipX = s.overflowX !== "visible";
        const clipY = s.overflowY !== "visible";
        if ((clipX && (r.left < c.left - 1 || r.right > c.right + 1)) || (clipY && (r.top < c.top - 1 || r.bottom > c.bottom + 1))) {
          cut = n;
          break;
        }
      }
      // a container that scrolls hides what is scrolled away: not cut off, and not checked further
      if (cut && !inScroller) out.push(`cut off by ${describe(cut)}: ${describe(el)}`);
      if (!sideways && (r.left < -1 || r.right > vw + 1))
        out.push(`sticks out of the window sideways: ${describe(el)} (${Math.round(r.left)}..${Math.round(r.right)} of ${vw})`);
      if (cut || (inScroller && (r.top < 0 || r.bottom > vh || r.left < 0 || r.right > vw))) continue;
      if (el.matches("h1, h2, h3") || getComputedStyle(el).pointerEvents === "none") continue;
      // fully in view: its middle belongs to it, nothing lies on top
      const x = Math.min(Math.max((r.left + r.right) / 2, 0), vw - 1);
      const y = Math.min(Math.max((r.top + r.bottom) / 2, 0), vh - 1);
      const hit = document.elementFromPoint(x, y);
      if (hit && !el.contains(hit) && !hit.contains(el) && !(hit.closest("label") && hit.closest("label")!.contains(el))) {
        // still in a scroll area: checked only where the scroll area shows it
        let visible = true;
        for (let n = el.parentElement; n && n !== document.body; n = n.parentElement) {
          const s = getComputedStyle(n);
          if (!scrolls(s.overflowX) && !scrolls(s.overflowY)) continue;
          const c = n.getBoundingClientRect();
          if (r.top < c.top || r.bottom > c.bottom || r.left < c.left || r.right > c.right) visible = false;
        }
        if (visible) out.push(`under ${describe(hit)}: ${describe(el)}`);
      }
    }

    /** The part of an element its containers let show (what scrolls away is not there). */
    const visibleRect = (el: Element) => {
      const r = el.getBoundingClientRect();
      let { left, top, right, bottom } = r;
      for (let n = el.parentElement; n && n !== document.body; n = n.parentElement) {
        const s = getComputedStyle(n);
        if (s.overflowX === "visible" && s.overflowY === "visible") continue;
        const c = n.getBoundingClientRect();
        left = Math.max(left, c.left);
        top = Math.max(top, c.top);
        right = Math.min(right, c.right);
        bottom = Math.min(bottom, c.bottom);
      }
      return { left, top, right, bottom };
    };
    // the landmarks side by side, not on top of each other (not the top bar: on phones it lies over
    // the page on purpose, which scrolls under it; what it covers, the checks above find)
    const regions = scope === document.body ? [...document.querySelectorAll("main, nav, footer, aside")].filter(shown) : [];
    for (const a of regions)
      for (const b of regions) {
        if (a === b || a.contains(b) || b.contains(a) || a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_PRECEDING) continue;
        const ra = visibleRect(a);
        const rb = visibleRect(b);
        const w = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
        const h = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
        if (w > 1 && h > 1) out.push(`${describe(a).slice(0, 60)} and ${describe(b).slice(0, 60)} overlap (${Math.round(w)} x ${Math.round(h)} px)`);
      }
    return out;
  }, root);
}

/** With prefers-reduced-motion: reduce, nothing moves (WCAG 2.3.3): no animation or transition
 * that runs longer than a moment, apart from the bar of a task without a known end. */
export function moving(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    document
      .getAnimations()
      .filter((a) => {
        const t = a.effect?.getComputedTiming();
        const target = (a.effect as KeyframeEffect | null)?.target;
        if (!t || a.playState === "finished" || (target && target.closest(".indeterminate"))) return false;
        return (typeof t.duration === "number" && t.duration > 1) || t.iterations === Infinity;
      })
      .map((a) => {
        const target = (a.effect as KeyframeEffect | null)?.target;
        const name = (a as CSSAnimation).animationName ?? (a as CSSTransition).transitionProperty ?? "script";
        return `moves: ${name} on <${target?.tagName.toLowerCase()} class="${target?.getAttribute("class") ?? ""}">`;
      }),
  );
}

/** Focuses the first element of the page in the tab order (the link to skip to the content). */
export async function focusFirst(page: Page) {
  await page.evaluate(() => {
    const first = [...document.querySelectorAll<HTMLElement>("a[href], button, input, select, textarea, [tabindex]")].find(
      (el) => el.tabIndex >= 0 && !(el as HTMLButtonElement).disabled && !el.closest("[inert]") && el.checkVisibility({ visibilityProperty: true }),
    );
    first?.focus();
  });
}
