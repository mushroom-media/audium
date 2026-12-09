<script lang="ts">
  // A broad genre as a wide tile: its name on the genre's own cover, so the genres stand apart
  // from the playlist cards below. The server makes that cover already blurred, with a gradient
  // (analysis/genre_covers.py), and it is the same one the start page and the playlist page show.
  // On Entdecken it opens the genre's overview page (`href`), under "Alle Genres" the playlist.
  import { coverUrl, type AutoPlaylist } from "../api";
  import { plural } from "../format";
  import { href as link } from "../router.svelte";
  import CategoryTile from "./CategoryTile.svelte";

  let { playlist, label = playlist.name, href }: { playlist: AutoPlaylist; label?: string; href?: string } = $props();
</script>

<CategoryTile
  href={href ?? link(`/discover/${playlist.id}`)}
  {label}
  sub={plural(playlist.track_count, "Titel", "Titel")}
  image={coverUrl(playlist.cover, 256)}
  title={playlist.description ?? playlist.name}
/>
