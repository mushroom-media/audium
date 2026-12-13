// What the ui-pruefer used to check by hand after each change to the web UI, on every page (the
// list in e2e/pages.ts) and screen (desktop light and dark, phone, 320 px):
//   console and network  no console error, no exception, no failed request while the page loads
//   structure            one h1, a page title, landmarks
//   keyboard             everything that looks like a control is in the tab order; each element
//                        Tab reaches shows a focus ring of 3:1 and is not hidden; no trap
//   layout               no sideways scrolling, nothing cut off or covered, landmarks apart
//   motion               with prefers-reduced-motion nothing moves
// Dialogs and menus: ui-dialogs.e2e.ts. axe (names, contrast, target size): a11y.e2e.ts.
// Animations are off (reduced motion, which the app follows), so nothing depends on timing.
import { expect, test, type BrowserContext } from "@playwright/test";
import { axeFindings, ready } from "./axe";
import { libraryIds, NARROW, otherDevice, PAGES, SCREENS } from "./pages";
import { focusFirst, layout, moving, structure, tabWalk, unreachable, watchErrors } from "./ui";

/** Tab presses per page: enough for the navigation, the header and the first rows of a list. A
 * virtual list of 100,000 tracks has no end to reach; what comes after it, Shift+Tab from the start
 * reaches. */
const FORWARD = 120;
const BACKWARD = 40;

let other: BrowserContext;
test.beforeAll(async ({ browser }, info) => {
  other = await otherDevice(browser, info.project.use.baseURL);
});
test.afterAll(() => other?.close());

for (const screen of [...SCREENS, NARROW]) {
  test.describe(`UI checks, ${screen.name}`, () => {
    test.use({ viewport: screen.viewport, colorScheme: screen.colorScheme, reducedMotion: "reduce" });

    for (const p of PAGES) {
      test(p.name, async ({ page }) => {
        const ids = await libraryIds(page);
        const errors = watchErrors(page);
        await p.fixed?.(page);
        await ready(page, p.path(ids), p.ready);
        await errors.settle();
        const problems: Record<string, string[]> = {
          structure: await structure(page),
          layout: await layout(page),
          motion: await moving(page),
          unreachable: await unreachable(page),
        };
        if (screen === NARROW) problems.axe = await axeFindings(page);

        const forward = await tabWalk(page, { max: FORWARD });
        // up again from there: what scrolls back into view must not end up under a sticky head
        const up = forward.left ? { findings: [] } : await tabWalk(page, { max: BACKWARD, back: true });
        // and from the end of the page backwards: the player and whatever a long list hides
        await focusFirst(page);
        const end = await tabWalk(page, { max: BACKWARD, back: true, fromStart: true });
        problems.keyboard = [...new Set([...forward.findings, ...up.findings, ...end.findings])];
        problems.console = errors.stop();
        expect(Object.fromEntries(Object.entries(problems).filter(([, v]) => v.length))).toEqual({});
      });
    }
  });
}
