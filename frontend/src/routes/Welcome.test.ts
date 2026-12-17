// The welcome page's markup (routes/Welcome.svelte) in each step: the headline, the controls, the
// order a screen reader reads them in. What the taps do is tested in lib/welcome.flow.test.ts.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "svelte/server";

vi.mock("../lib/session.svelte", () => ({ login: async () => {} }));
vi.mock("../lib/deviceStart", () => ({ startDevice: async () => ({ started: true }) }));
vi.mock("../lib/router.svelte", () => ({ navigate: () => {} }));
vi.mock("../lib/sourceSwitch.svelte", () => ({ switchTo: () => {} }));
vi.mock("../lib/localSource", () => ({ usesDevice: () => false }));

const Welcome = (await import("./Welcome.svelte")).default;
const { welcome, reopenWelcome, closeWelcome } = await import("../lib/welcome.svelte");

const html = () => render(Welcome).body;
const at = (i: number, text: string, from = 0) => {
  const found = html().indexOf(text, from);
  expect(found, text).toBeGreaterThanOrEqual(i);
  return found;
};

beforeEach(() => {
  closeWelcome();
});

describe("the welcome step", () => {
  it("says what audium is, in a heading of level 1, with the step's number", () => {
    const body = html();
    expect(body).toContain("<h1");
    expect(body).toContain("Willkommen bei audium");
    expect(body).toContain("Schritt 1 von 3");
    expect(body).toContain("ohne Telemetrie");
  });

  it("offers Weiter and Überspringen, but no way back", () => {
    const body = html();
    expect(body).toContain("Weiter");
    expect(body).toContain("Überspringen");
    expect(body).not.toContain("Zurück");
  });

  it("reads in order: step, heading, text, Weiter, Überspringen", () => {
    const a = at(0, "Schritt 1 von 3");
    const b = at(a, "Willkommen bei audium", a);
    const c = at(b, "ohne Telemetrie", b);
    const d = at(c, "Weiter", c);
    at(d, "Überspringen", d);
  });

  it("has the language switch of the sign-in page", () => {
    expect(html()).toContain('aria-label="Sprache / Language"');
  });
});

describe("the choice", () => {
  beforeEach(() => {
    welcome.step = "choose";
  });

  it("has two equal cards with a sentence each, and Zurück", () => {
    const body = html();
    expect(body).toContain("Schritt 2 von 3");
    expect(body).toContain("Nur auf diesem Gerät");
    expect(body).toContain("Mit meinem Server verbinden");
    expect(body).toContain("Keine Anmeldung, keine Server-Adresse");
    expect(body).toContain("brauchst du einen audium-Server");
    expect(body).toContain("Zurück");
  });

  it("says that a server can come later, and links to how to set one up", () => {
    const body = html();
    expect(body).toContain("auch später dazu verbinden");
    expect(body).toMatch(/<a[^>]*href="https:\/\/github\.com\/mushroom-media\/audium#quickstart"[^>]*rel="noopener noreferrer"/);
  });
});

describe("the way on this device", () => {
  beforeEach(() => {
    welcome.step = "device";
  });

  it("explains the folder and the permission before asking", () => {
    const body = html();
    expect(body).toContain("Schritt 3 von 3");
    expect(body).toContain("ändert nichts an deinen Dateien");
    expect(body).toContain("ob audium Musik und Audio lesen darf");
    expect(body).toContain("Ordner wählen");
  });

  it("has a status region for progress, and an alert only with a problem", () => {
    expect(html()).toContain('role="status"');
    expect(html()).not.toContain('role="alert"');
    welcome.problem = "Dieser Ordner lässt sich nicht lesen.";
    expect(html()).toContain('role="alert"');
    expect(html()).toContain("Dieser Ordner lässt sich nicht lesen.");
  });

  it("says it is busy", () => {
    welcome.busy = true;
    expect(html()).toContain("startet den Scan");
    expect(html()).toMatch(/<button[^>]*disabled[^>]*>Ordner wählen/);
  });

  it("shows a hint that is no failure", () => {
    welcome.notice = "Es wurde kein Ordner gewählt. Wähle einen Ordner mit Musik, um zu beginnen.";
    expect(html()).toContain("kein Ordner gewählt");
    expect(html()).not.toContain('role="alert"');
  });
});

describe("the way with a server", () => {
  beforeEach(() => {
    welcome.step = "server";
  });

  it("asks for address, name and password, with an example and a hint for the address", () => {
    const body = html();
    expect(body).toContain("Schritt 3 von 3");
    expect(body).toContain("Mit deinem Server verbinden");
    expect(body).toContain('placeholder="z. B. 192.168.1.5:8091"');
    expect(body).toContain('aria-describedby="server-hint"');
    expect(body).toContain('id="server-hint"');
    expect(body).toContain('autocomplete="username"');
    expect(body).toContain('type="password"');
    expect(body).toContain("Verbinden");
  });

  it("shows what went wrong, as an alert", () => {
    welcome.problem = "Der Server antwortet nicht.";
    expect(html()).toMatch(/role="alert"[^>]*>Der Server antwortet nicht\./);
  });

  it("says it is connecting", () => {
    welcome.busy = true;
    expect(html()).toContain("Verbinde mit dem Server");
  });
});

describe("opened again from the settings", () => {
  it("closes instead of skipping", () => {
    reopenWelcome();
    const body = html();
    expect(body).toContain("Schließen");
    expect(body).not.toContain("Überspringen");
  });
});
