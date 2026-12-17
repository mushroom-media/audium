<script lang="ts">
  // Passwords for Subsonic apps (Symfonium, Amperfy, Feishin, ...). Each app gets its own, shown
  // once; the login password never leaves the browser. Guide: docs/apps.md.
  import { ApiError, del, get, isApp, post, serverUrl } from "../../lib/api";
  import { APP_DOWNLOADS, appUpdate, restartForUpdate } from "../../lib/appUpdate.svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import Modal from "../../lib/components/Modal.svelte";
  import { session } from "../../lib/session.svelte";
  import { confirmDialog, toast } from "../../lib/ui.svelte";
  import { fmtDate } from "./common";
  import { t } from "../../lib/i18n.svelte";

  interface AppPassword {
    id: number;
    name: string;
    prefix: string;
    created_at: number;
    last_used_at: number | null;
    last_client: string | null;
  }

  let entries = $state<AppPassword[]>([]);
  let loaded = $state(false);
  let reload = $state(0);
  let naming = $state(false);
  let name = $state("");
  let created = $state<{ name: string; password: string } | null>(null);

  // The system this page runs on, for the download hint and the app's own heading.
  const ua = navigator.userAgent;
  const desktopOs = /Android|iPhone|iPad/.test(ua) ? null : /Macintosh/.test(ua) ? "macOS" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : null;

  const server = serverUrl();
  const insecure = location.protocol === "http:" && !["localhost", "127.0.0.1"].includes(location.hostname);

  $effect(() => {
    void reload;
    get<AppPassword[]>("/auth/app-passwords").then((r) => {
      entries = r;
      loaded = true;
    });
  });

  async function create() {
    try {
      const r = await post<AppPassword & { password: string }>("/auth/app-passwords", { name });
      created = { name: r.name, password: r.password };
      naming = false;
      name = "";
      reload++;
    } catch (e) {
      toast(e instanceof ApiError ? e.message : t("Fehlgeschlagen"));
    }
  }

  async function revoke(e: AppPassword) {
    const question = t("„{name}“ widerrufen? Die App kann sich danach nicht mehr anmelden.", { name: e.name });
    if (!(await confirmDialog(t("App widerrufen"), question, t("Widerrufen")))) return;
    try {
      await del(`/auth/app-passwords/${e.id}`);
      toast(t("Widerrufen"));
      reload++;
    } catch (err) {
      toast(err instanceof ApiError ? err.message : t("Fehlgeschlagen"));
    }
  }

  async function updateNow() {
    try {
      await restartForUpdate();
    } catch {
      toast(
        appUpdate.mode === "next-start"
          ? t("audium ließ sich nicht neu starten. Die neue Version ist beim nächsten Start da.")
          : t("Das Update ließ sich nicht starten. audium versucht es beim Schließen noch einmal."),
      );
    }
  }

  async function copy(text: string, what: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast(`${what} kopiert`);
    } catch {
      toast(t("Kopieren geht nur über HTTPS – bitte von Hand übernehmen"));
    }
  }
</script>

{#if !isApp}
  <section class="set-group">
    <h2>{t("audium für Windows, macOS und Linux")}</h2>
    <div class="set-card">
      <div class="set-row">
        <div class="set-label">
          <strong>{t("Das Programm für den PC")}</strong>
          <small>
            {t(
              "Kann alles, was diese Seite kann, in einem eigenen Fenster. Installieren, starten und mit dieser Server-Adresse, deinem Benutzernamen und deinem normalen Passwort anmelden.",
            )}
          </small>
        </div>
        <a class="btn small" href={APP_DOWNLOADS} target="_blank" rel="noopener noreferrer"><Icon name="desktop" size={16} /> {t("Herunterladen")}</a>
      </div>
      <div class="set-row">
        <div class="set-label">
          <strong>{t("Server-Adresse")}</strong>
          <small class="set-mono">{server}</small>
        </div>
        <button class="btn small ghost" onclick={() => copy(server, "Server")}>{t("Kopieren")}</button>
      </div>
    </div>
    {#if desktopOs === "macOS"}
      <p class="set-note">
        {t(
          "Für den Mac die .dmg-Datei: öffnen und audium in „Programme“ ziehen. macOS blockiert den ersten Start, weil das Programm noch nicht von Apple geprüft ist: dann unter Systemeinstellungen > Datenschutz & Sicherheit „Dennoch öffnen“.",
        )}
      </p>
    {:else if desktopOs === "Linux"}
      <p class="set-note">
        {t("Für Linux das AppImage (aktualisiert sich selbst; ausführbar machen und starten) oder das .deb-Paket für Debian und Ubuntu (Updates von Hand).")}
      </p>
    {:else}
      <p class="set-note">
        {t("Windows warnt beim ersten Start, weil das Programm noch nicht signiert ist: „Weitere Informationen“ und dann „Trotzdem ausführen“.")}
      </p>
    {/if}
  </section>
{:else if appUpdate.mode && appUpdate.mode !== "manual" && appUpdate.current}
  <!-- The desktop app (app/src-tauri/src/update.rs): updates itself; here only the state. Without
       updates of its own (Mode::Manual) Settings > About says where new versions are. -->
  <section class="set-group">
    <h2>{t("audium für {os}", { os: desktopOs ?? "PC" })}</h2>
    <div class="set-card">
      <div class="set-row">
        <div class="set-label">
          {#if appUpdate.version}
            <strong>{t("Version {version} ist bereit", { version: appUpdate.version })}</strong>
            {#if appUpdate.mode === "next-start"}
              <small>{t("Ist da, sobald du audium das nächste Mal startest. Oder jetzt: audium startet dann kurz neu.")}</small>
            {:else}
              <small>{t("Wird installiert, wenn du audium schließt. Oder jetzt: audium startet dann kurz neu.")}</small>
            {/if}
          {:else}
            <strong>{t("Version {version}", { version: appUpdate.current })}</strong>
            {#if appUpdate.mode === "next-start"}
              <small>{t("Neue Versionen lädt und installiert audium von selbst im Hintergrund, für den nächsten Start.")}</small>
            {:else}
              <small>{t("Neue Versionen lädt audium von selbst im Hintergrund und installiert sie beim Schließen.")}</small>
            {/if}
          {/if}
        </div>
        {#if appUpdate.version}
          <button class="btn small" disabled={appUpdate.installing} onclick={updateNow}>{t("Jetzt neu starten")}</button>
        {/if}
      </div>
    </div>
  </section>
{/if}

<p class="intro">
  {t("Mit einer Subsonic-App wie")} <strong>{t("Symfonium")}</strong>
  {t("(Android),")} <strong>{t("Amperfy")}</strong>
  {t("(iPhone) oder")} <strong>{t("Feishin")}</strong>
  {t("(Desktop) hörst du deine Bibliothek auch offline.")}
</p>

{#if session.settings.subsonic_api === "off"}
  <p class="intro warn">
    {t(
      "Die Subsonic-API ist auf diesem Server gerade abgeschaltet. Verbundene Apps werden abgewiesen, bis ein Admin sie unter „Schnittstellen“ wieder einschaltet.",
    )}
  </p>
{/if}

<div class="top-actions">
  <button class="btn primary" onclick={() => (naming = true)}><Icon name="plus" size={16} /> {t("App verbinden")}</button>
</div>

<section class="set-group">
  <h2>{t("Verbundene Apps")}</h2>
  <div class="set-card">
    {#each entries as e (e.id)}
      <div class="set-row">
        <div class="set-label">
          <strong>{e.name} <span class="set-mono prefix">{e.prefix}…</span></strong>
          <small>
            {t("angelegt {date}", { date: fmtDate(e.created_at) })} ·
            {#if e.last_used_at}{e.last_client
                ? t("zuletzt benutzt {date} von {client}", { date: fmtDate(e.last_used_at), client: e.last_client })
                : t("zuletzt benutzt {date}", { date: fmtDate(e.last_used_at) })}{:else}{t("noch nie benutzt")}{/if}
          </small>
        </div>
        <button class="btn small ghost" onclick={() => revoke(e)}>{t("Widerrufen")}</button>
      </div>
    {:else}
      <div class="set-row">
        <div class="set-label"><small>{loaded ? t("Noch keine App verbunden.") : t("Lädt …")}</small></div>
      </div>
    {/each}
  </div>
  <p class="set-note">{t("Jede App mit Subsonic-Unterstützung funktioniert.")}</p>
</section>

{#if naming}
  <Modal title={t("App verbinden")} onclose={() => (naming = false)}>
    <form class="form" onsubmit={(ev) => (ev.preventDefault(), create())}>
      <label>
        {t("Name")}
        <input bind:value={name} required maxlength="64" placeholder={t("z. B. Symfonium Handy")} />
      </label>
      <p class="hint">{t("Damit du später erkennst, welches Gerät welches Passwort hat.")}</p>
      <div class="modal-buttons">
        <button type="button" class="btn ghost" onclick={() => (naming = false)}>{t("Abbrechen")}</button>
        <button class="btn primary">{t("Passwort erzeugen")}</button>
      </div>
    </form>
  </Modal>
{/if}

{#if created}
  <Modal title={t("„{name}“ verbinden", { name: created.name })} onclose={() => (created = null)}>
    <p class="hint">{t("Trage diese Daten in der App ein. Das Passwort wird")} <strong>{t("nur jetzt")}</strong> {t("angezeigt.")}</p>
    <dl class="creds">
      <dt>{t("Server")}</dt>
      <dd><code>{server}</code><button class="btn small ghost" onclick={() => copy(server, "Server")}>{t("Kopieren")}</button></dd>
      <dt>{t("Benutzername")}</dt>
      <dd>
        <code>{session.user?.username}</code><button class="btn small ghost" onclick={() => copy(session.user?.username ?? "", "Benutzername")}>
          {t("Kopieren")}
        </button>
      </dd>
      <dt>{t("Passwort")}</dt>
      <dd>
        <code class="pw">{created.password}</code><button class="btn small ghost" onclick={() => copy(created!.password, "Passwort")}>{t("Kopieren")}</button>
      </dd>
    </dl>
    {#if insecure}
      <p class="hint warn">{t("Die Verbindung ist unverschlüsselt (http). Für Apps außerhalb des Heimnetzes einen Reverse Proxy mit HTTPS verwenden.")}</p>
    {/if}
    <p class="hint">{t("In der App „Legacy-Anmeldung“ bzw. „Klartext-Passwort“ ausgeschaltet lassen.")}</p>
    <div class="modal-buttons">
      <button class="btn primary" onclick={() => (created = null)}>{t("Fertig")}</button>
    </div>
  </Modal>
{/if}

<style>
  .intro {
    margin: 0 4px 16px;
    color: var(--text-muted);
    font-size: 0.9rem;
    line-height: 1.5;
  }
  .top-actions,
  .modal-buttons {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
    align-items: center;
  }
  .top-actions {
    margin: 0 0 20px;
  }
  .modal-buttons {
    justify-content: flex-end;
    margin-top: 8px;
  }
  a.btn {
    text-decoration: none;
    flex-shrink: 0;
  }
  .prefix {
    color: var(--text-faint);
    font-weight: 400;
    margin-left: 4px;
  }
  .form {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .form label {
    display: flex;
    flex-direction: column;
    gap: 6px;
    color: var(--text-muted);
    font-size: 0.88rem;
  }
  .hint {
    margin: 0 0 12px;
    color: var(--text-muted);
    font-size: 0.86rem;
    line-height: 1.45;
  }
  .hint.warn,
  .intro.warn {
    color: var(--danger);
  }
  .creds {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    gap: 10px 14px;
    align-items: center;
    margin: 0 0 16px;
  }
  .creds dt {
    color: var(--text-muted);
    font-size: 0.85rem;
  }
  .creds dd {
    margin: 0;
    display: flex;
    gap: 8px;
    align-items: center;
    min-width: 0;
  }
  .creds code {
    flex: 1;
    min-width: 0;
    font-family: ui-monospace, monospace;
    font-size: 0.86rem;
    background: var(--surface-1);
    padding: 6px 8px;
    border-radius: 8px;
    word-break: break-all;
  }
  .creds code.pw {
    font-size: 0.95rem;
    letter-spacing: 0.02em;
  }
  @media (max-width: 520px) {
    .creds {
      grid-template-columns: minmax(0, 1fr);
      gap: 4px;
    }
    .creds dd {
      margin-bottom: 8px;
    }
  }
</style>
