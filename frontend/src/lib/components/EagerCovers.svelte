<script lang="ts" module>
  import { getContext, setContext, type Snippet } from "svelte";

  const KEY = Symbol("eager-covers");

  /** Inside <EagerCovers>: covers load at once and first, not lazily (see Cover.svelte). */
  export function coversEager(): boolean {
    return getContext<boolean | undefined>(KEY) ?? false;
  }
</script>

<script lang="ts">
  // Wraps what is visible right after loading (the top of the start page). Lazy loading there
  // only delays the largest image of the page (LCP); further down it saves requests.
  let { children }: { children: Snippet } = $props();
  setContext(KEY, true);
</script>

{@render children()}
