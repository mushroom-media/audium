// A long press marks no text in the Android app (ticket "Mobile App: Texte lassen sich nicht
// markieren"), except in text fields and in what people have to copy. What a finger held on the
// screen does is up to the WebView, so it is tried here, with Android's own touch.
import type { AndroidDevice, Locator, Page } from "@playwright/test";
import { expect, go, login, longPress, test } from "./app";

/** The marked text of the page. */
const marked = (page: Page) => page.evaluate(() => getSelection()!.toString());

/** Holds a finger on `target` and waits for audium's menu. If it stays away, the error lists the pointer, touch,
 * drag and contextmenu events the page got and the elements it showed, so a failure in the
 * emulator can be told apart (no event: Android took the press for something else). */
async function pressForMenu(device: AndroidDevice, page: Page, target: Locator) {
  const events = ["pointerdown", "pointermove", "pointerup", "pointercancel", "touchstart", "touchcancel", "dragstart", "contextmenu", "click"];
  await page.evaluate((names) => {
    const w = window as unknown as { e2eSeen?: string[]; e2eOn?: boolean };
    w.e2eSeen = [];
    if (w.e2eOn) return;
    w.e2eOn = true;
    for (const n of names) addEventListener(n, (e) => w.e2eSeen!.push(`${n}:${(e.target as Element).tagName}`), true);
  }, events);
  await longPress(device, target);
  try {
    await expect(page.getByRole("menu")).toBeVisible();
  } catch (e) {
    const seen = await page.evaluate(() => {
      const all = (window as unknown as { e2eSeen: string[] }).e2eSeen;
      const counts = all.reduce<Record<string, number>>((n, x) => ((n[x] = (n[x] ?? 0) + 1), n), {});
      return `events: ${JSON.stringify(counts)}; cards: ${[...document.querySelectorAll("main a.card")].map((c) => c.getAttribute("title")).join(" | ")}`;
    });
    // Where else does it work? (a probe for the cause, not part of the test)
    const probes: string[] = [];
    for (const [name, spot] of [
      ["title", target.locator(".title")],
      ["edge", target],
    ] as const) {
      if (!(await spot.count())) continue;
      await longPress(device, spot.first(), name === "edge" ? { x: 3, y: 3 } : undefined);
      probes.push(`${name}: ${(await page.getByRole("menu").isVisible()) ? "menu" : "none"}`);
      await page.keyboard.press("Escape");
    }
    throw new Error(`no menu after the long press (${seen}; probes ${probes.join(", ")})`, { cause: e });
  }
}

test("a long press marks no text, and still opens audium's menu", async ({ device, app: { page } }) => {
  await login(page);
  await go(page, "/library?tab=tracks");
  const title = page.locator("[role=listitem] .row .title").first();
  await expect(title).toHaveCSS("user-select", "none");
  await pressForMenu(device, page, title);
  expect(await marked(page)).toBe("");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);

  await go(page, "/library?tab=albums");
  const card = page.locator("main a.card").first();
  await expect(card).toHaveCSS("user-select", "none");
  await pressForMenu(device, page, card);
  expect(await marked(page)).toBe("");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);

  await go(page, "/settings/apps");
  const text = page.locator("main p.intro strong").first();
  await expect(text).toHaveCSS("user-select", "none");
  await longPress(device, text);
  expect(await marked(page)).toBe("");
  // The press does mark text where the page lets it: without this the checks above prove nothing.
  await page.evaluate(() => (document.documentElement.style.userSelect = "text"));
  await longPress(device, text);
  await expect.poll(() => marked(page)).not.toBe("");
});

test("text fields and what has to be copied stay markable", async ({ device, app: { page } }) => {
  await login(page);
  await go(page, "/search");
  const search = page.locator("input[type=search]").first();
  await expect(search).toHaveCSS("user-select", "text");
  await search.fill("markable ".repeat(12)); // text under the finger, in the middle of the field
  await longPress(device, search);
  await expect.poll(() => search.evaluate((i: HTMLInputElement) => i.value.slice(i.selectionStart!, i.selectionEnd!))).not.toBe("");

  await go(page, "/settings/apps");
  await page.getByRole("button", { name: "App verbinden" }).click();
  await page.getByLabel("Name").fill("e2e");
  await page.getByRole("button", { name: "Passwort erzeugen" }).click();
  const password = page.locator("code.pw");
  await expect(password).toHaveCSS("user-select", "text");
  await expect(page.locator(".creds code").first()).toHaveCSS("user-select", "text"); // the server's address
  // Whether audium leaves the press to the system, with its "Copy".
  await page.evaluate(() => addEventListener("contextmenu", (e) => (document.body.dataset.menuKept = String(!e.defaultPrevented))));
  await longPress(device, password, { x: 40, y: 18 }); // on its first line: it wraps
  await expect.poll(() => marked(page)).not.toBe("");
  await expect(page.locator("body")).toHaveAttribute("data-menu-kept", "true");

  // the class for new content of this kind
  const own = await page.evaluate(() => {
    const p = document.body.appendChild(document.createElement("p"));
    p.className = "selectable";
    return getComputedStyle(p).userSelect;
  });
  expect(own).toBe("text");
});
