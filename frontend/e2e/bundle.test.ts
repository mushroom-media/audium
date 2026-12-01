import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { bundle, startFiles } from "./bundle.mjs";

let dist = "";

function build(html: string, files: Record<string, string>) {
  dist = mkdtempSync(join(tmpdir(), "audium-bundle-"));
  mkdirSync(join(dist, "assets"));
  writeFileSync(join(dist, "index.html"), html);
  for (const [name, code] of Object.entries(files)) writeFileSync(join(dist, "assets", name), code);
  return dist;
}

afterEach(() => rmSync(dist, { recursive: true, force: true }));

const HTML = `<script type="module" crossorigin src="./assets/index-a.js"></script>
<link rel="modulepreload" crossorigin href="./assets/shared-b.js">
<link rel="stylesheet" crossorigin href="./assets/index-a.css">`;

describe("startFiles", () => {
  it("follows static imports, not the pages loaded later", () => {
    const d = build(HTML, {
      "index-a.js": `import{x}from"./shared-b.js";const p=()=>import("./Page-c.js");`,
      "shared-b.js": `import"./deep-d.js";export const x=1;`,
      "deep-d.js": `export{}`,
      "Page-c.js": `import{x}from"./shared-b.js";`,
      "index-a.css": `a{}`,
      "Page-c.css": `b{}`,
    });
    expect([...startFiles(d)].sort()).toEqual(["deep-d.js", "index-a.css", "index-a.js", "shared-b.js"]);
  });

  it("refuses to measure when a preloaded file is not found among the imports", () => {
    const d = build(HTML, { "index-a.js": `import{x}from'./shared-b.mjs-renamed';`, "shared-b.js": ``, "index-a.css": `` });
    expect(() => startFiles(d)).toThrow(/shared-b\.js/);
  });
});

describe("bundle", () => {
  it("counts the start and all files apart", () => {
    const d = build(HTML, {
      "index-a.js": `import"./shared-b.js";`,
      "shared-b.js": `export{}`,
      "Page-c.js": "x".repeat(5000),
      "index-a.css": `a{}`,
    });
    const b = bundle(d);
    expect(b.kind).toBe("bundle");
    expect(b.js_gzip_bytes).toBeGreaterThan(0);
    expect(b.all_js_gzip_bytes).toBeGreaterThan(b.js_gzip_bytes);
    expect(b.css_gzip_bytes).toBe(b.all_css_gzip_bytes);
  });

  it("is null without a build", () => {
    expect(bundle(join(tmpdir(), "audium-no-such-dist"))).toBeNull();
  });
});
