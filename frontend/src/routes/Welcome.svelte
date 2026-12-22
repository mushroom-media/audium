<script lang="ts">
  // The welcome assistant of the apps: at the very first start it says what audium is and asks
  // whether the app plays the music on this device or connects to a server. At most three screens.
  // What happens at each tap is in lib/welcome.svelte.ts; the sign-in and the folder choice are the
  // same ones the sign-in page uses. Only the apps load this page (App.svelte).
  import { tick } from "svelte";
  import { currentConnection } from "../lib/api";
  import { LANGUAGES, i18n, setLanguage, t, type Lang } from "../lib/i18n.svelte";
  import { SERVER_GUIDE, STEP_TOTAL, previousStep, stepNumber, stepTitle } from "../lib/welcome";
  import { back, choose, chooseFolder, closeWelcome, connect, next, welcome } from "../lib/welcome.svelte";

  let server = $state(currentConnection()?.server ?? "");
  let username = $state("");
  let password = $state("");
  let heading: HTMLElement | undefined = $state();

  // A new step starts with its heading focused: a screen reader says where it is, and the keyboard
  // continues from there. Not at the first screen, where nothing has moved yet.
  let shown = welcome.step;
  $effect(() => {
    const step = welcome.step;
    if (step === shown) return;
    shown = step;
    void tick().then(() => heading?.focus());
  });

  const canGoBack = $derived(previousStep(welcome.step) !== null);

  /** Skip (first start: to the sign-in page) or close (opened again from the settings). */
  async function leave() {
    const reopened = welcome.reopened;
    closeWelcome();
    if (reopened) {
      await tick();
      document.getElementById("main")?.focus();
    }
  }
</script>

<main class="welcome">
  <div class="card">
    <div class="brand">
      <svg aria-hidden="true" viewBox="0 0 64 64" width="44" height="44">
        <g fill="currentColor">
          <rect x="14" y="26" width="6" height="12" rx="3" /><rect x="24" y="18" width="6" height="28" rx="3" /><rect
            x="34"
            y="12"
            width="6"
            height="40"
            rx="3"
          /><rect x="44" y="22" width="6" height="20" rx="3" />
        </g>
      </svg>
      <select class="lang" aria-label="Sprache / Language" value={i18n.lang} onchange={(e) => setLanguage(e.currentTarget.value as Lang)}>
        {#each Object.entries(LANGUAGES) as [key, name] (key)}<option value={key}>{name}</option>{/each}
      </select>
    </div>

    <p class="progress">{t("Schritt {n} von {total}", { n: stepNumber(welcome.step), total: STEP_TOTAL })}</p>
    <h1 tabindex="-1" bind:this={heading}>{stepTitle(welcome.step)}</h1>

    {#if welcome.step === "welcome"}
      <p class="lead">
        {t("audium spielt deine eigene Musik: privat, ohne Konto bei anderen und ohne Telemetrie.")}
      </p>
      <p class="hint">{t("Du hörst sie direkt von diesem Gerät oder von deinem eigenen audium-Server.")}</p>
      <button class="btn primary wide" onclick={next}>{t("Weiter")}</button>
    {:else if welcome.step === "choose"}
      <div class="choices">
        <button class="choice" onclick={() => choose("device")}>
          <strong>{t("Nur auf diesem Gerät")}</strong>
          <span>{t("Du wählst einen Ordner mit Musik. Keine Anmeldung, keine Server-Adresse.")}</span>
        </button>
        <button class="choice" onclick={() => choose("server")}>
          <strong>{t("Mit meinem Server verbinden")}</strong>
          <span>{t("Du hörst die Musik deines audium-Servers, mit allen Funktionen. Dafür brauchst du einen audium-Server.")}</span>
        </button>
      </div>
      <p class="hint">
        {t("Einen Server kannst du auch später dazu verbinden, ohne die Musik auf diesem Gerät zu verlieren.")}
        <a href={SERVER_GUIDE} target="_blank" rel="noopener noreferrer">{t("So richtest du einen Server ein")}</a>
      </p>
    {:else if welcome.step === "device"}
      <p class="lead">{t("audium liest den Ordner nur und ändert nichts an deinen Dateien.")}</p>
      <p class="hint">
        {t(
          "Gleich fragt dich dein Gerät, ob audium Musik und Audio lesen darf. Ohne das kann audium deine Dateien nicht sehen. Danach fragt es nach Bildern: die brauchst du nur für ein cover.jpg im Ordner.",
        )}
      </p>
      <button class="btn primary wide" disabled={welcome.busy} onclick={chooseFolder}>{t("Ordner wählen")}</button>
    {:else}
      <form
        onsubmit={(e) => {
          e.preventDefault();
          void connect(server, username, password);
        }}
      >
        <label>
          {t("Server")}
          <input
            bind:value={server}
            required
            placeholder={t("z. B. {example}", { example: "192.168.1.5:8091" })}
            inputmode="url"
            autocomplete="url"
            autocapitalize="none"
            spellcheck="false"
            aria-describedby="server-hint"
          />
        </label>
        <p class="hint small" id="server-hint">
          {t("Die Adresse, unter der du audium im Browser öffnest, mit Port, z. B. 192.168.1.5:8091 oder https://musik.example.org.")}
        </p>
        <label>{t("Benutzername")}<input bind:value={username} required autocomplete="username" autocapitalize="none" spellcheck="false" /></label>
        <label>{t("Passwort")}<input type="password" bind:value={password} required autocomplete="current-password" /></label>
        <button class="btn primary wide" disabled={welcome.busy}>{t("Verbinden")}</button>
      </form>
    {/if}

    {#if welcome.step === "device" || welcome.step === "server"}
      <p class="status" role="status">
        {welcome.busy ? (welcome.step === "device" ? t("audium prüft den Zugriff und startet den Scan …") : t("Verbinde mit dem Server …")) : t(welcome.notice)}
      </p>
      {#if welcome.problem}<p class="error" role="alert">{t(welcome.problem)}</p>{/if}
    {/if}

    <div class="nav">
      {#if canGoBack}<button class="btn ghost" disabled={welcome.busy} onclick={back}>{t("Zurück")}</button>{/if}
      <button class="btn ghost skip" onclick={leave}>{welcome.reopened ? t("Schließen") : t("Überspringen")}</button>
    </div>
  </div>
</main>

<style>
  .welcome {
    min-height: calc(100dvh - var(--frame-top, 0px));
    display: grid;
    place-items: center;
    padding: 24px 16px;
  }
  /* Desktop app: the document does not scroll (app.css), so a screen taller than the window scrolls here. */
  :global(html.own-frame) .welcome {
    height: 100%;
    min-height: 0;
    overflow-y: auto;
  }
  .card {
    width: min(420px, 100%);
    display: flex;
    flex-direction: column;
    gap: 14px;
  }
  .brand {
    color: var(--text);
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
  }
  .brand .lang {
    width: auto;
  }
  .progress {
    margin: 0;
    font-size: 0.82rem;
    color: var(--text-muted);
  }
  h1 {
    font-size: 1.6rem;
    margin: 0;
    letter-spacing: -0.01em;
  }
  h1:focus {
    outline: none;
  }
  h1:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 4px;
  }
  .lead {
    margin: 0;
    line-height: 1.5;
  }
  .hint {
    color: var(--text-muted);
    font-size: 0.9rem;
    margin: 0;
    line-height: 1.5;
  }
  .hint.small {
    font-size: 0.82rem;
    margin-top: -6px;
  }
  .hint a {
    color: var(--accent);
    display: inline-block;
    padding: 2px 0;
  }
  form {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }
  label {
    display: flex;
    flex-direction: column;
    gap: 6px;
    font-size: 0.88rem;
    color: var(--text-muted);
  }
  .choices {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .choice {
    display: flex;
    flex-direction: column;
    gap: 6px;
    text-align: left;
    padding: 14px 16px;
    border-radius: 12px;
    border: 1px solid var(--control-line);
    background: var(--surface-1);
    color: var(--text);
    cursor: pointer;
  }
  .choice span {
    color: var(--text-muted);
    font-size: 0.9rem;
    line-height: 1.45;
  }
  @media (hover: hover) {
    .choice:hover {
      border-color: var(--accent);
    }
  }
  .status {
    margin: 0;
    min-height: 1.2em;
    font-size: 0.9rem;
    color: var(--text-muted);
  }
  .error {
    color: var(--danger);
    margin: 0;
    font-size: 0.9rem;
    line-height: 1.45;
  }
  .nav {
    display: flex;
    justify-content: space-between;
    gap: 8px;
    margin-top: 4px;
  }
  .skip {
    margin-left: auto;
  }
  .wide {
    width: 100%;
    justify-content: center;
  }
</style>
