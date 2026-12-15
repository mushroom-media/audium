<script lang="ts">
  // An entry of a list (charts, ...) the library does not have: greyed out at its place, in a
  // readable colour (4.5:1), and it says so in words, not only by colour.
  import { t } from "../i18n.svelte";

  let { n, title, artist, reason }: { n: number; title: string; artist: string; reason?: string | null } = $props();
</script>

<div class="missing" title={t("Nicht in deiner Bibliothek")}>
  <span class="num">{n}</span>
  <span class="what"><span class="mtitle">{title}</span><span class="martist">{artist}<span class="mgone">{t("Datei fehlt")}</span></span></span>
  <span class="mnote">{reason ?? ""}</span>
  <span class="mlabel">{t("Nicht in deiner Bibliothek")}</span>
</div>

<style>
  .missing {
    display: grid;
    grid-template-columns: 40px minmax(0, 1fr) minmax(0, 0.8fr) auto;
    align-items: center;
    gap: 12px;
    height: 100%;
    padding: 0 16px 0 8px;
    cursor: default;
  }
  .missing .num {
    text-align: right;
    color: var(--text-muted);
    font-variant-numeric: tabular-nums;
  }
  .missing .what {
    min-width: 0;
    display: flex;
    flex-direction: column;
  }
  .mtitle,
  .martist,
  .mnote {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .mtitle {
    color: var(--text-muted);
  }
  .martist,
  .mnote,
  .mlabel {
    color: var(--text-muted);
    font-size: 0.85rem;
  }
  /* On a phone the label "Nicht in deiner Bibliothek" is hidden: this says it in the line. */
  .mgone {
    display: none;
    margin-left: 8px;
    font-weight: 600;
  }
  @media (max-width: 640px) {
    .mgone {
      display: inline;
    }
    .missing {
      grid-template-columns: 32px minmax(0, 1fr);
    }
    .mnote,
    .mlabel {
      display: none;
    }
  }
</style>
