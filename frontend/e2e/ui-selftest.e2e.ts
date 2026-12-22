// The checks of ui.ts find what they are for: faults planted in a page. Without this, a check that
// went blind (a selector that matches nothing any more) would pass every page quietly.
import { expect, test } from "@playwright/test";
import { ready } from "./axe";
import { layout, moving, structure, tabWalk, unreachable, watchErrors } from "./ui";

test.use({ reducedMotion: "reduce", viewport: { width: 320, height: 640 } });

test("the UI checks find planted faults", async ({ page }) => {
  await ready(page, "./", ".page h1");
  const errors = watchErrors(page);
  await page.addStyleTag({
    content: `.page a { outline-color: transparent !important }
      .page button:focus-visible { outline: 2px solid #fbfaf7 !important }
      @keyframes planted { to { opacity: 0.5 } } .page h1 { animation: planted 2s infinite !important }`,
  });
  await page.evaluate(() => {
    const pageEl = document.querySelector(".page")!;
    const add = (html: string, into: Element = pageEl) => into.insertAdjacentHTML("beforeend", html);
    add(`<div style="cursor: pointer">mouse only</div>`);
    add(`<span role="button" tabindex="-1">no tab stop</span>`);
    add(`<h1>second</h1>`);
    add(`<h2 style="width: 900px">too wide</h2>`);
    add(`<div style="overflow: hidden; width: 30px"><button style="width: 80px">cut</button></div>`, document.querySelector("footer")!);
    // not a card's play button: it is hidden until the card is pointed at, and the home page shows
    // cards once any earlier test has played something
    const target = document.querySelector(".page button:not(.play)")!.getBoundingClientRect();
    add(
      `<div style="position: fixed; left: ${target.left}px; top: ${target.top}px; width: ${target.width}px; height: ${target.height}px; z-index: 9"></div>`,
      document.body,
    );
    document.title = "";
    console.error("planted error");
    void fetch("/api/v1/no-such-thing");
  });

  expect(await structure(page)).toEqual([expect.stringContaining("2 h1"), expect.stringContaining("title")]);
  const found = await layout(page);
  expect(found).toContainEqual(expect.stringMatching(/^scrolls sideways: <div class="page">/));
  expect(found).toContainEqual(expect.stringMatching(/^sticks out of the window sideways: <h2.*"too wide"/));
  expect(found).toContainEqual(expect.stringMatching(/^cut off by .*"cut"$/));
  expect(found).toContainEqual(expect.stringMatching(/^under <div/));
  expect(await unreachable(page)).toEqual([expect.stringContaining('"no tab stop"'), expect.stringContaining('"mouse only"')]);
  expect(await moving(page)).toContainEqual(expect.stringContaining("planted"));
  const walk = await tabWalk(page, { max: 6 });
  expect(walk.findings).toContainEqual(expect.stringMatching(/<a .*no visible focus indicator/));
  expect(walk.findings).toContainEqual(expect.stringMatching(/<button .*contrast of 1\.\d\d:1/));
  await errors.settle();
  const logged = errors.stop();
  expect(logged).toContainEqual(expect.stringContaining("planted error"));
  expect(logged).toContainEqual(expect.stringMatching(/^HTTP 404: GET .*no-such-thing/));
});

test("layout is measured at rest, not in the step before a page has caught up with itself", async ({ page }) => {
  await ready(page, "./", ".page h1");
  // the heading comes before the buttons; plant the head only once a button is there to measure
  await expect(page.locator(".page button:not(.play)").first()).toBeVisible();
  await page.evaluate(() => {
    const button = document.querySelector<HTMLElement>(".page button:not(.play)")!;
    const box = button.getBoundingClientRect();
    const head = document.createElement("div");
    // only as wide as the button, so links beside it are not covered by the planted head
    head.style.cssText = `position: fixed; left: ${box.left}px; top: ${box.top - 2}px; width: ${box.width}px; height: 60px; z-index: 9; background: #fff`;
    document.body.append(head);
    // the page makes room below the head a rendering step later (a spacer that follows what a
    // ResizeObserver reports), pushing the button out from under it
    requestAnimationFrame(() => requestAnimationFrame(() => (button.style.marginTop = "80px")));
  });
  expect(await layout(page)).toEqual([]);
});
