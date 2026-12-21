// The heading line of Entdecken, the overview pages and the start page is one block: title,
// "show all" or other actions on the right, content below.
import { describe, expect, it } from "vitest";
import { createRawSnippet } from "svelte";
import { render } from "svelte/server";
import Section from "./Section.svelte";

const content = createRawSnippet(() => ({ render: () => '<p class="content">inside</p>' }));
const buttons = createRawSnippet(() => ({ render: () => '<button class="the-button">Neu</button>' }));
const html = (props: Record<string, unknown> = {}) => render(Section, { props: { children: content, ...props } }).body;

describe("Section", () => {
  it("is a section with a heading and its content", () => {
    const body = html({ title: "Genres" });
    expect(body).toMatch(/<section[^>]*>/);
    expect(body).toMatch(/<h2[^>]*>Genres<\/h2>/);
    expect(body.indexOf("<h2")).toBeLessThan(body.indexOf("content"));
  });

  it("shows 'show all' as a link with an arrow only when it is given", () => {
    expect(html({ title: "Genres" })).not.toContain("<a");
    const body = html({ title: "Genres", all: { href: "/genres", label: "Alle Genres" } });
    expect(body).toMatch(/<a href="\/genres"[^>]*>Alle Genres/);
    expect(body).toContain("<svg");
  });

  it("leaves the arrow out when plain", () => {
    const body = html({ title: "Playlists", all: { href: "/playlists", label: "Alle anzeigen" }, plain: true });
    expect(body).toContain("Alle anzeigen");
    expect(body).not.toContain("<svg");
  });

  it("shows other actions next to the link", () => {
    const body = html({ title: "Playlists", all: { href: "/playlists", label: "Alle anzeigen" }, actions: buttons });
    expect(body.indexOf("Alle anzeigen")).toBeLessThan(body.indexOf("the-button"));
  });

  it("is the bare heading when there is no link or action (no element around it)", () => {
    expect(html({ title: "Genres" })).not.toContain("<div");
  });

  it("has no heading line without a title, link or actions", () => {
    const body = html();
    expect(body).not.toContain("<h2");
    expect(body).not.toContain("head");
    expect(body).toContain("content");
  });

  it("marks the closer spacing of the start page", () => {
    expect(html({ title: "x", dense: true })).toMatch(/<section class="[^"]*dense/);
    expect(html({ title: "x" })).not.toContain("dense");
  });
});
