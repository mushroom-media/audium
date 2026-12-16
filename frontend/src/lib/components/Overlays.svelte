<script lang="ts">
  // Prompt, share dialog and toast; one instance in App.
  import { ApiError, del, get, patch, put, type Playlist, type Share, type UserRef } from "../api";
  import { loadPlaylists, mine } from "../mine.svelte";
  import { toast, ui } from "../ui.svelte";
  import Icon from "./Icon.svelte";
  import Modal from "./Modal.svelte";
  import { albumCoverDialog, newPlaylistDialog, trackInfoDialog } from "../dialogs.svelte";
  // Their styles now, their code when opened (see dialogs.css).
  import "./dialogs.css";
  import ContextMenu from "./ContextMenu.svelte";
  import { t } from "../i18n.svelte";
  import { tick, untrack } from "svelte";
  import { linkNotice } from "../linkNotice.svelte";
  import { router } from "../router.svelte";

  // The live region's text: emptied for a moment before each notice, so the same notice twice in a
  // row is said twice.
  let said = $state("");
  $effect(() => {
    const text = ui.toast?.text ?? "";
    void ui.toast?.id;
    said = "";
    if (text) void tick().then(() => (said = text));
  });
  // The messages about the connection (LinkNotice.svelte) are said by the same live region.
  let saidLink = "";
  $effect(() => {
    const text = linkNotice.said;
    untrack(() => {
      if (text || said === saidLink) said = text;
      saidLink = text;
    });
  });
  import { appReleaseUrl, appUpdate } from "../appUpdate.svelte";

  // A dialog whose file could not be loaded (offline before it was preloaded, say): said, and
  // the request let go, so the next try loads it again instead of waiting for nothing.
  $effect(() => {
    if (ui.info && trackInfoDialog.failed) {
      ui.info = null;
      toast(t("Die Infos konnten nicht geladen werden."));
      trackInfoDialog.retry();
    }
    if (ui.newPlaylist && newPlaylistDialog.failed) {
      const p = ui.newPlaylist;
      ui.newPlaylist = null;
      p.resolve(null);
      toast(t("Diese Seite konnte nicht geladen werden."));
      newPlaylistDialog.retry();
    }
  });

  // After an update of the desktop app: which version this is now, for a while or until closed.
  $effect(() => {
    if (!appUpdate.updatedTo) return;
    const timer = setTimeout(() => (appUpdate.updatedTo = null), 15000);
    return () => clearTimeout(timer);
  });

  let promptValue = $state("");
  $effect(() => {
    if (ui.prompt) promptValue = ui.prompt.value;
  });

  function answer(value: string | null) {
    const p = ui.prompt;
    ui.prompt = null;
    p?.resolve(value && value.trim() ? value.trim() : null);
  }

  function decide(ok: boolean) {
    const c = ui.confirm;
    ui.confirm = null;
    c?.resolve(ok);
  }

  $effect(() => {
    void router.route.path;
    untrack(() => decide(false));
  });

  // --- sharing -------------------------------------------------------------------------------
  let shares = $state<Share[]>([]);
  let people = $state<UserRef[]>([]);
  let addUser = $state<number | "">("");
  let addRole = $state<"viewer" | "editor">("viewer");
  const playlist = $derived(ui.share ? mine.playlists.find((p) => p.id === ui.share!.playlistId) : undefined);
  const candidates = $derived(people.filter((u) => !shares.some((s) => s.user.id === u.id)));

  $effect(() => {
    const id = ui.share?.playlistId;
    if (!id) return;
    Promise.all([get<Share[]>(`/playlists/${id}/shares`), get<UserRef[]>("/users")]).then(([s, u]) => {
      shares = s;
      people = u;
    });
  });

  async function guard(fn: () => Promise<void>) {
    try {
      await fn();
    } catch (e) {
      toast(e instanceof ApiError ? e.message : t("Fehlgeschlagen"));
    }
  }

  const setVisibility = (v: "private" | "users") =>
    guard(async () => {
      await patch<Playlist>(`/playlists/${ui.share!.playlistId}`, { visibility: v });
      await loadPlaylists();
    });
  const setRole = (userId: number, role: string) =>
    guard(async () => {
      shares = await put<Share[]>(`/playlists/${ui.share!.playlistId}/shares/${userId}`, { role });
    });
  const removeShare = (userId: number) =>
    guard(async () => {
      shares = await del<Share[]>(`/playlists/${ui.share!.playlistId}/shares/${userId}`);
    });
  const addShare = () =>
    guard(async () => {
      if (addUser === "") return;
      await setRole(addUser, addRole);
      addUser = "";
    });
</script>

<ContextMenu />
{#if ui.info}{@const TrackInfo = trackInfoDialog.component}{#if TrackInfo}<TrackInfo trackId={ui.info.trackId} onclose={() => (ui.info = null)} />{/if}{/if}

{#if ui.albumCover}{@const AlbumCover = albumCoverDialog.component}{#if AlbumCover}<AlbumCover
      album={ui.albumCover}
      onclose={() => (ui.albumCover = null)}
    />{/if}{/if}
{#if ui.newPlaylist}
  {@const NewPlaylist = newPlaylistDialog.component}
  {#if NewPlaylist}
    <NewPlaylist
      ondone={(pl) => {
        const p = ui.newPlaylist;
        ui.newPlaylist = null;
        p?.resolve(pl);
      }}
    />
  {/if}
{/if}

{#if ui.prompt}
  <Modal title={ui.prompt.title} onclose={() => answer(null)}>
    <form
      onsubmit={(e) => {
        e.preventDefault();
        answer(promptValue);
      }}
    >
      <!-- svelte-ignore a11y_autofocus -->
      <input class="full" bind:value={promptValue} autofocus maxlength="200" aria-label={ui.prompt.title} />
      <div class="buttons">
        <button type="button" class="btn ghost" onclick={() => answer(null)}>{t("Abbrechen")}</button>
        <button class="btn primary" disabled={!promptValue.trim()}>{ui.prompt.confirm}</button>
      </div>
    </form>
  </Modal>
{/if}

{#if ui.confirm}
  <Modal title={ui.confirm.title} onclose={() => decide(false)}>
    <p style="margin:0;line-height:1.5;overflow-wrap:anywhere">{ui.confirm.message}</p>
    <div class="buttons">
      <!-- The focus starts on cancel: Enter must not remove anything by accident. -->
      <!-- svelte-ignore a11y_autofocus -->
      <button type="button" class="btn ghost" autofocus onclick={() => decide(false)}>{t("Abbrechen")}</button>
      <button type="button" class="btn primary" onclick={() => decide(true)}>{ui.confirm.confirm}</button>
    </div>
  </Modal>
{/if}

{#if ui.share && playlist}
  <Modal title={t("„{name}“ teilen", { name: playlist.name })} width={520} onclose={() => (ui.share = null)}>
    <label class="switch">
      <input type="checkbox" checked={playlist.visibility === "users"} onchange={(e) => setVisibility(e.currentTarget.checked ? "users" : "private")} />
      <span>
        <strong>{t("Für alle Nutzer sichtbar")}</strong><br />
        <small>{t("Alle auf diesem Server können sie sehen und abspielen. Bearbeiten nur wer unten Editor ist.")}</small>
      </span>
    </label>

    <h3>{t("Mit einzelnen Personen")}</h3>
    <ul class="shares">
      {#each shares as s (s.user.id)}
        <li>
          <span class="who">{s.user.display_name} <small>@{s.user.username}</small></span>
          <select value={s.role} onchange={(e) => setRole(s.user.id, e.currentTarget.value)} aria-label={t("Rolle")}>
            <option value="viewer">{t("Kann ansehen")}</option>
            <option value="editor">{t("Kann bearbeiten")}</option>
          </select>
          <button class="icon-btn" aria-label={t("Freigabe entfernen")} onclick={() => removeShare(s.user.id)}><Icon name="close" size={16} /></button>
        </li>
      {:else}
        <li class="none">{t("Noch mit niemandem geteilt.")}</li>
      {/each}
    </ul>
    {#if candidates.length}
      <div class="add">
        <select bind:value={addUser} aria-label={t("Person")}>
          <option value="">{t("Person wählen …")}</option>
          {#each candidates as u (u.id)}<option value={u.id}>{u.display_name} (@{u.username})</option>{/each}
        </select>
        <select bind:value={addRole} aria-label={t("Rolle")}>
          <option value="viewer">{t("Kann ansehen")}</option>
          <option value="editor">{t("Kann bearbeiten")}</option>
        </select>
        <button class="btn" disabled={addUser === ""} onclick={addShare}>{t("Teilen")}</button>
      </div>
    {:else if !people.length}
      <p class="none">{t("Es gibt noch keine anderen Nutzer. Einladen kann der Admin.")}</p>
    {/if}
    <div class="buttons"><button class="btn primary" onclick={() => (ui.share = null)}>{t("Fertig")}</button></div>
  </Modal>
{/if}

<!-- WCAG 4.1.3: one live region that is always there, so screen readers say each notice; the
     toast below (and LinkNotice.svelte) only shows it. -->
<div class="sr-only" role="status">{said}</div>
{#if ui.toast}
  {#key ui.toast.id}<div class="toast" aria-hidden="true">{ui.toast.text}</div>{/key}
{:else if appUpdate.updatedTo}
  <div class="toast updated" role="status">
    <span>{t("audium wurde auf Version {version} aktualisiert", { version: appUpdate.updatedTo })}</span>
    <a href={appReleaseUrl(appUpdate.updatedTo)} target="_blank" rel="noopener noreferrer">{t("Was ist neu?")}</a>
    <button class="close" aria-label={t("Schließen")} onclick={() => (appUpdate.updatedTo = null)}><Icon name="close" size={16} /></button>
  </div>
{/if}

<style>
  .full {
    width: 100%;
  }
  .buttons {
    display: flex;
    justify-content: flex-end;
    gap: 10px;
    margin-top: 18px;
  }
  .switch {
    display: flex;
    gap: 12px;
    align-items: flex-start;
    cursor: pointer;
  }
  .switch input {
    margin-top: 4px;
    width: 18px;
    height: 18px;
    accent-color: var(--accent);
  }
  small {
    color: var(--text-muted);
  }
  h3 {
    font-size: 0.9rem;
    margin: 20px 0 8px;
  }
  .shares {
    list-style: none;
    padding: 0;
    margin: 0;
  }
  .shares li {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 4px 0;
  }
  .who {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .none {
    color: var(--text-muted);
    font-size: 0.9rem;
  }
  .add {
    display: flex;
    gap: 8px;
    margin-top: 10px;
    flex-wrap: wrap;
  }
  .add select:first-child {
    flex: 1;
    min-width: 0;
  }
  .toast {
    position: fixed;
    left: 50%;
    bottom: calc(var(--player-h) + 20px);
    transform: translateX(-50%);
    z-index: 60;
    padding: 10px 16px;
    border-radius: 10px;
    background: var(--text);
    color: var(--bg);
    font-weight: 500;
    font-size: 0.9rem;
    animation: pop 0.18s ease-out;
    max-width: calc(100vw - 32px);
  }
  .updated {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 8px 8px 8px 16px;
  }
  .updated a {
    color: inherit;
    font-weight: 600;
    text-decoration: underline;
    white-space: nowrap;
  }
  .updated .close {
    display: grid;
    place-items: center;
    padding: 4px;
    border: 0;
    border-radius: 6px;
    background: none;
    color: inherit;
    cursor: pointer;
    opacity: 0.7;
  }
  .updated .close:hover {
    opacity: 1;
  }
  @keyframes pop {
    from {
      opacity: 0;
      transform: translate(-50%, 8px);
    }
  }
  @media (max-width: 860px) {
    .toast {
      bottom: calc(var(--player-h) + var(--tabs-space) + 16px);
    }
  }
</style>
