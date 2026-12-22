<script lang="ts">
  // How far the popularity of the tracks from ListenBrainz is (backend services/track_popularity.py).
  import { popularityLine } from "../../lib/popularity";

  let { known, pending }: { known: number; pending: number } = $props();
</script>

{popularityLine(known, pending)}
