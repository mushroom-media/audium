// The stylesheet names self-hosted fonts that are only used once their files are in
// public/assets/fonts. Without the file the browser still requests it, gets a 404 and logs a
// console error on every visit, so the build leaves out each @font-face whose file is missing.
const FONT_FACE = /@font-face\s*\{[^}]*\}\n?/g;
const SRC_URL = /url\(\s*["']?([^"')]+)["']?\s*\)/;

/** Returns `css` without the @font-face rules for which `exists(url)` is false. */
export function dropMissingFonts(css, exists) {
  return css.replace(FONT_FACE, (rule) => {
    const url = rule.match(SRC_URL)?.[1];
    return !url || exists(url) ? rule : "";
  });
}
