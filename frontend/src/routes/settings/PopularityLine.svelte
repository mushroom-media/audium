<script lang="ts">
  // How far the popularity of the tracks from ListenBrainz is (backend services/track_popularity.py).
  import { t } from "../../lib/i18n.svelte";

  let { known, pending }: { known: number; pending: number } = $props();
</script>

{t("Beliebtheit für {n} % der Titel bekannt", { n: known })}{#if pending}, {t("{n} Titel noch nicht abgefragt", { n: pending })}{/if}.
