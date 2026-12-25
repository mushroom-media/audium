<script lang="ts">
  // "Info" from the menu of an album, a playlist or an artist: what audium knows about it, from
  // the data the menu already has (nothing is asked from the server).
  import type { MenuSubject } from "../ui.svelte";
  import { longDuration, plural } from "../format";
  import Modal from "./Modal.svelte";
  import { locale, t } from "../i18n.svelte";

  let { subject, onclose }: { subject: Extract<MenuSubject, { kind: "album" | "playlist" | "artist" }>; onclose: () => void } = $props();

  const date = (ms: number) => new Date(ms).toLocaleDateString(locale(), { day: "numeric", month: "long", year: "numeric" });
  const title = $derived(subject.kind === "album" ? subject.album.title : subject.kind === "playlist" ? subject.playlist.name : subject.artist.name);
</script>

<Modal {title} {onclose} width={420}>
  <div class="track-info">
    <dl>
      {#if subject.kind === "album"}
        {@const a = subject.album}
        <dt>{t("Künstler|einzeln")}</dt>
        <dd>{a.artist}</dd>
        {#if a.year}<dt>{t("Jahr")}</dt>
          <dd>{a.year}</dd>{/if}
        <dt>{t("Titel")}</dt>
        <dd>{plural(a.track_count, "Titel", "Titel")}</dd>
        <dt>{t("Länge")}</dt>
        <dd>{longDuration(a.duration_ms)}</dd>
        {#if a.added_at}<dt>{t("Hinzugefügt")}</dt>
          <dd>{date(a.added_at)}</dd>{/if}
      {:else if subject.kind === "playlist"}
        {@const p = subject.playlist}
        {#if p.owner}<dt>{t("Besitzer")}</dt>
          <dd>{p.owner.display_name || p.owner.username}</dd>{/if}
        {#if p.visibility}<dt>{t("Sichtbarkeit")}</dt>
          <dd>{p.visibility === "users" ? t("Für andere Nutzer sichtbar") : t("Privat")}</dd>{/if}
        {#if p.description}<dt>{t("Beschreibung")}</dt>
          <dd>{p.description}</dd>{/if}
        {#if p.item_count != null}<dt>{t("Titel")}</dt>
          <dd>{plural(p.item_count, "Titel", "Titel")}</dd>{/if}
        {#if p.duration_ms != null}<dt>{t("Länge")}</dt>
          <dd>{longDuration(p.duration_ms)}</dd>{/if}
        {#if p.created_at}<dt>{t("Erstellt")}</dt>
          <dd>{date(p.created_at)}</dd>{/if}
      {:else}
        {@const a = subject.artist}
        <dt>{t("Alben")}</dt>
        <dd>{a.album_count}</dd>
        <dt>{t("Titel")}</dt>
        <dd>{a.track_count}</dd>
      {/if}
    </dl>
  </div>
</Modal>
