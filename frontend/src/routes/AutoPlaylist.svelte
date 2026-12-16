<script lang="ts">
  import { byAudium } from "../lib/owner";
  import { untrack } from "svelte";
  import { ApiError, del, get, patch, post, type AutoItem, type AutoPlaylist, type Rule, type Track, type UserRef } from "../lib/api";
  import Cover from "../lib/components/Cover.svelte";
  import PlaylistHeader from "../lib/components/PlaylistHeader.svelte";
  import { autoPlaylistActions } from "../lib/playlistActions";
  import CoverPicker from "../lib/components/CoverPicker.svelte";
  import { presetImage } from "../lib/presetImage";
  import Icon from "../lib/components/Icon.svelte";
  import PlayToggle from "../lib/components/PlayToggle.svelte";
  import ShuffleToggle from "../lib/components/ShuffleToggle.svelte";
  import MissingRow from "../lib/components/MissingRow.svelte";
  import Modal from "../lib/components/Modal.svelte";
  import RuleEditor from "../lib/components/RuleEditor.svelte";
  import TrackRow from "../lib/components/TrackRow.svelte";
  import TrackListHead from "../lib/components/TrackListHead.svelte";
  import VirtualList from "../lib/components/VirtualList.svelte";
  import { longDuration, plural } from "../lib/format";
  import { ORIGINS, originNote } from "../lib/origin";
  import { isSubscribed, loadPlaylists, subscribe, unsubscribe } from "../lib/mine.svelte";
  import { player } from "../lib/player.svelte";
  import { navigate, recallEntry, rememberEntry } from "../lib/router.svelte";
  import { isDemo, session } from "../lib/session.svelte";
  import { confirmDialog, openMenu, promptText, toast } from "../lib/ui.svelte";
  import DownloadStatusImpl from "../lib/components/DownloadStatus.svelte";
  // The app's only: the constant leaves it out of the web build.
  const DownloadStatus = import.meta.env.VITE_AUDIUM_APP === "1" ? DownloadStatusImpl : null;
  import { msg, t } from "../lib/i18n.svelte";

  let { id }: { id: string } = $props();
  const kept = untrack(() => recallEntry<{ auto: AutoPlaylist; items: AutoItem[] }>(`auto:${id}`));
  let auto = $state<AutoPlaylist | null>(kept?.auto ?? null);
  let items = $state<AutoItem[]>(kept?.items ?? []);
  let error = $state<string | null>(null);
  let editingRule = $state(false);
  let accessOpen = $state(false);
  let people = $state<UserRef[]>([]);
  let reload = $state(0);
  const isAdmin = $derived(session.user?.role === "admin");

  $effect(() => {
    void reload;
    const ctrl = new AbortController();
    Promise.all([
      get<AutoPlaylist>(`/autoplaylists/${id}`, undefined, ctrl.signal),
      get<{ items: AutoItem[] }>(`/autoplaylists/${id}/items`, { limit: 1000 }, ctrl.signal),
    ])
      .then(([a, page]) => {
        auto = a;
        items = page.items;
        error = null;
        rememberEntry(`auto:${id}`, { auto: a, items: page.items });
      })
      .catch((e) => {
        if (e.name !== "AbortError") error = e instanceof ApiError && e.status === 404 ? t("Diese Playlist ist nicht (mehr) verfügbar.") : String(e);
      });
    return () => ctrl.abort();
  });

  // A playlist from a list (charts) also shows the entries the library lacks; those don't play.
  const playable = $derived(items.flatMap((i) => (i.track ? [i.track] : [])));

  function play(index: number | null = null, shuffle: boolean | null = null) {
    // `index` counts rows; the queue holds only the tracks there are.
    const start = index == null ? null : items.slice(0, index).filter((i) => i.track).length;
    if (playable.length) player.playTracks(playable, start, shuffle, auto && { kind: "Playlist", name: auto.name, path: `/discover/${id}`, ref: `auto:${id}` });
  }

  // "Save" subscribes: the saved playlist follows this one and cannot be edited. To have the
  // tracks in a playlist of one's own, the menu adds them to one ("…" next to it).
  const saved = $derived(!!auto && isSubscribed(auto.key));
  let saving = $state(false);
  async function toggleSaved() {
    if (!auto || saving) return;
    saving = true;
    try {
      if (saved) {
        await unsubscribe(auto.key);
        toast(t("Nicht mehr gespeichert"));
      } else {
        await subscribe(auto.id);
        toast(t("Bei deinen Playlists gespeichert – sie ändert sich mit"));
      }
    } catch (e) {
      toast(e instanceof ApiError ? e.message : t("Fehlgeschlagen"));
    } finally {
      saving = false;
    }
  }

  async function admin(changes: Record<string, unknown>, done?: string) {
    try {
      await patch(`/admin/autoplaylists/${id}`, changes);
      if (done) toast(done);
      reload++;
    } catch (e) {
      toast(e instanceof ApiError ? e.message : t("Fehlgeschlagen"));
    }
  }

  async function rename() {
    const name = await promptText(t("Umbenennen"), auto?.name ?? "", t("Speichern"));
    if (name) admin({ name });
  }

  async function remove() {
    const custom = auto?.generator === "custom";
    const target = id; // the page can change while the question is open
    const sure = custom
      ? confirmDialog(t("Playlist löschen"), t("Diese Regel-Playlist löschen?"), t("Löschen"))
      : confirmDialog(t("Playlist ausblenden"), t("Ausblenden? Sie wird dann nicht mehr erzeugt."), t("Ausblenden"));
    if (!(await sure)) return;
    await del(`/admin/autoplaylists/${target}`);
    navigate("/discover", { replace: true });
  }

  async function openAccess() {
    people = await get<UserRef[]>("/users");
    accessOpen = true;
  }

  function toggleUser(userId: number, on: boolean) {
    const ids = new Set(auto?.user_ids ?? []);
    if (on) ids.add(userId);
    else ids.delete(userId);
    admin({ access: "restricted", user_ids: [...ids] });
  }

  // Take a track out for good; the server also leaves out the few tracks that sound most like it.
  async function exclude(i: number) {
    const track = items[i]?.track;
    if (!track) return;
    try {
      const { removed } = await post<{ removed: number }>(`/admin/autoplaylists/${id}/exclusions/${track.id}`);
      toast(
        removed > 1
          ? t("„{title}“ entfernt, dazu {n} ähnlich klingende Titel", { title: track.title, n: removed - 1 })
          : t("„{title}“ entfernt", { title: track.title }),
      );
      reload++;
      if (excludedOpen) loadExcluded();
    } catch (e) {
      toast(e instanceof ApiError ? e.message : t("Fehlgeschlagen"));
    }
  }

  let excludedOpen = $state(false);
  let excluded = $state<Track[]>([]);
  async function loadExcluded() {
    excluded = await get<Track[]>(`/admin/autoplaylists/${id}/exclusions`);
  }
  async function openExcluded() {
    await loadExcluded();
    excludedOpen = true;
  }
  async function includeAgain(track: Track) {
    await del(`/admin/autoplaylists/${id}/exclusions/${track.id}`);
    excluded = excluded.filter((x) => x.id !== track.id);
    toast(t("Kommt bei der nächsten Aktualisierung wieder dazu"));
    reload++;
  }

  // The admin's cover is for everybody and every language. It is an image on the server, also when
  // it is a built-in design: Subsonic apps cannot draw those (presetImage.ts).
  let pickingCover = $state(false);
  async function changeCover(request: Promise<AutoPlaylist>) {
    auto = await request;
    reload++;
    loadPlaylists(); // a saved one shows the cover with the playlists
  }

  async function saveRule(_name: string, rule: Rule) {
    await patch(`/admin/autoplaylists/${id}`, { rule });
    editingRule = false;
    reload++;
  }

  // Everything the header's "…" menu offers beyond playing and queueing.
  const menuActions = $derived(
    auto
      ? autoPlaylistActions(
          {
            canSave: !isDemo() && (saved || playable.length > 0),
            saved,
            isAdmin,
            published: auto.status === "published",
            coverChangeable: !!auto.cover_changeable,
            custom: auto.generator === "custom",
          },
          {
            save: toggleSaved,
            publish: () => admin({ status: "published" }, t("Veröffentlicht")),
            withdraw: () => admin({ status: "suggested" }, t("Zurückgezogen")),
            access: openAccess,
            rename,
            cover: () => (pickingCover = true),
            rule: () => (editingRule = true),
            excluded: openExcluded,
            remove,
          },
        )
      : [],
  );

  function more(e: MouseEvent) {
    if (!auto) return;
    const download = { kind: "auto" as const, ref: String(id), name: auto.name };
    openMenu(e, { kind: "tracks", tracks: playable, download, actions: menuActions }, auto.name);
  }

  const STATUS: Record<string, string> = { suggested: msg("Vorschlag"), published: msg("Veröffentlicht"), dismissed: msg("Ausgeblendet") };
  const ACCESS: Record<string, string> = { all: msg("Alle Nutzer"), restricted: msg("Ausgewählte Nutzer"), admin_only: msg("Nur Admin") };
</script>

{#if error}
  <div class="page"><p class="empty">{error}</p></div>
{:else if auto}
  <VirtualList count={items.length} rowHeight={56} label={t("Titel")} keep="auto:{id}">
    {#snippet header()}
      <PlaylistHeader name={auto!.name} description={auto!.description} onCover={isAdmin && auto!.cover_changeable ? () => (pickingCover = true) : undefined}>
        {#snippet cover()}<Cover hash={auto!.cover} size={256} />{/snippet}
        {#snippet kind()}
          <Icon name={ORIGINS[auto!.origin].icon} size={13} />{t("Automatische Playlist")} · {t(ORIGINS[auto!.origin].label)}
          {#if isAdmin && auto!.status}· {t(STATUS[auto!.status])} · {t(ACCESS[auto!.access ?? "all"])}{/if}
          · {byAudium()}
        {/snippet}
        {#snippet by()}
          {#if auto!.list_size}{t("{n} von {total} Titeln in deiner Bibliothek", {
              n: auto!.track_count,
              total: auto!.list_size,
            })}{:else}{plural(auto!.track_count, "Titel", "Titel")}{/if}{#if auto!.duration_ms}, {longDuration(auto!.duration_ms)}{/if}{#if originNote(auto!)}
            · {originNote(auto!)}{/if}
        {/snippet}
        {#snippet actions()}
          <PlayToggle ref="auto:{id}" disabled={!playable.length} start={() => play()} />
          <ShuffleToggle ref="auto:{id}" disabled={!playable.length} start={() => play(null, true)} />
          {#if !isDemo() && (saved || playable.length)}
            <button
              class="icon-btn save"
              class:saved
              aria-pressed={saved}
              aria-label={t("In deiner Bibliothek speichern")}
              title={saved ? t("Gespeichert – aus deiner Bibliothek entfernen") : t("In deiner Bibliothek speichern")}
              onclick={toggleSaved}
            >
              <span><Icon name={saved ? "check" : "plus"} size={16} /></span>
            </button>
          {/if}
          <button
            class="icon-btn"
            title={t("Mehr")}
            aria-label={t("Mehr zu {title}", { title: auto!.name })}
            aria-haspopup="menu"
            aria-expanded="false"
            disabled={!playable.length && !menuActions.length}
            onclick={more}
          >
            <Icon name="more" size={20} />
          </button>
          {#if DownloadStatus}<DownloadStatus
              subject={{ kind: "tracks", tracks: playable, download: { kind: "auto", ref: String(id), name: auto!.name } }}
              key="auto:{id}"
            />{/if}
        {/snippet}
      </PlaylistHeader>
      {#if !items.length}<p class="empty">{t("Gerade passt kein Titel.")}</p>{/if}
    {/snippet}
    {#snippet columns()}
      {#if items.length}
        <!-- Where a row has a note (the year in a chart, why it is there), it stands in the album's place. -->
        <TrackListHead inset="0 16px" albumLabel={items.some((i) => i.reason) ? t("Info") : undefined} actions={isAdmin ? 3 : 2} />
      {/if}
    {/snippet}
    {#snippet row(i)}
      <div class="pad">
        {#if items[i].track}
          <TrackRow
            track={items[i].track!}
            source="auto:{id}"
            number={i + 1}
            note={items[i].reason}
            onplay={() => play(i)}
            onremove={isAdmin ? () => exclude(i) : undefined}
            removeLabel={t("Passt nicht – aus dieser Playlist entfernen")}
          />
        {:else if items[i].missing}
          <!-- An entry of the list the library does not have: greyed out at its place. -->
          <MissingRow n={i + 1} title={items[i].missing!.title} artist={items[i].missing!.artist} reason={items[i].reason} />
        {/if}
      </div>
    {/snippet}
  </VirtualList>
{:else}
  <div class="page"></div>
{/if}

{#if accessOpen && auto}
  <Modal title={t("Wer sieht „{name}“?", { name: auto.name })} onclose={() => (accessOpen = false)}>
    <div class="access">
      {#each Object.entries(ACCESS) as [k, label] (k)}
        <label><input type="radio" name="access" checked={auto.access === k} onchange={() => admin({ access: k })} /> {label}</label>
      {/each}
      {#if auto.access === "restricted"}
        <div class="people">
          {#each people as u (u.id)}
            <label>
              <input type="checkbox" checked={auto.user_ids?.includes(u.id)} onchange={(e) => toggleUser(u.id, e.currentTarget.checked)} />
              {u.display_name} <small>@{u.username}</small>
            </label>
          {:else}
            <p class="empty">{t("Keine anderen Nutzer.")}</p>
          {/each}
        </div>
      {/if}
      <p class="note">{t("Sichtbar ist sie nur, solange sie veröffentlicht ist.")}</p>
      <div class="buttons"><button class="btn primary" onclick={() => (accessOpen = false)}>{t("Fertig")}</button></div>
    </div>
  </Modal>
{/if}

{#if excludedOpen && auto}
  <Modal title={t("Aus „{name}“ entfernt", { name: auto.name })} onclose={() => (excludedOpen = false)}>
    <div class="access">
      <p class="note">{t("Diese Titel bleiben draußen, auch wenn die Playlist neu erstellt wird. Die paar Titel, die am ähnlichsten klingen, ebenfalls.")}</p>
      {#each excluded as track (track.id)}
        <div class="excluded">
          <span>{track.title} <small>{track.artist}</small></span>
          <button class="btn small ghost" onclick={() => includeAgain(track)}>{t("Wieder zulassen")}</button>
        </div>
      {:else}
        <p class="empty">{t("Noch keine. Mit dem × neben einem Titel nimmst du ihn heraus.")}</p>
      {/each}
      <div class="buttons"><button class="btn primary" onclick={() => (excludedOpen = false)}>{t("Fertig")}</button></div>
    </div>
  </Modal>
{/if}

{#if pickingCover && auto}
  <CoverPicker
    preset={auto.cover_preset ?? null}
    custom={!!auto.custom_cover}
    resetLabel={t("Cover von audium")}
    note={t("Das Cover gilt für alle Nutzer dieses Servers, in jeder Sprache und in den Apps.")}
    choosePreset={async (n) => changeCover(post<AutoPlaylist>(`/admin/autoplaylists/${id}/cover?preset=${n}`, await presetImage(n)))}
    upload={(image) => changeCover(post<AutoPlaylist>(`/admin/autoplaylists/${id}/cover`, image))}
    reset={() => changeCover(del<AutoPlaylist>(`/admin/autoplaylists/${id}/cover`))}
    onclose={() => (pickingCover = false)}
  />
{/if}

{#if editingRule && auto?.rule}
  <RuleEditor title={t("Regel bearbeiten")} initial={auto.rule} askName={false} onsave={saveRule} onclose={() => (editingRule = false)} />
{/if}

<style>
  .save span {
    display: grid;
    place-items: center;
    width: 24px;
    height: 24px;
    border-radius: 50%;
    border: 2px solid currentColor;
  }
  .save.saved span {
    background: var(--accent);
    border-color: var(--accent);
    color: var(--accent-contrast);
  }
  .pad {
    height: 100%;
    padding: 0 16px;
  }
  .access {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .access label {
    display: flex;
    gap: 10px;
    align-items: center;
    cursor: pointer;
  }
  .people {
    padding-left: 26px;
    display: flex;
    flex-direction: column;
    gap: 6px;
    max-height: 220px;
    overflow-y: auto;
  }
  small,
  .note {
    color: var(--text-muted);
    font-size: 0.85rem;
  }
  .buttons {
    display: flex;
    justify-content: flex-end;
  }
  .excluded {
    display: flex;
    gap: 12px;
    align-items: center;
    justify-content: space-between;
  }
  .excluded span {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
