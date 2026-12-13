<script lang="ts">
  // A list of names as chips, plus a text field with suggestions to add one more.
  import Icon from "./Icon.svelte";
  import { t } from "../i18n.svelte";

  let {
    values = $bindable(),
    suggestions,
    labelledby,
    placeholder,
    morePlaceholder,
    onquery,
  }: {
    values: string[];
    suggestions: string[];
    labelledby: string;
    placeholder: string;
    morePlaceholder: string;
    /** Called while typing, to fetch suggestions from the server. */
    onquery?: (q: string) => void;
  } = $props();

  const listId = `chips-${Math.random().toString(36).slice(2)}`;
  let input = $state("");
  const has = (name: string) => values.some((v) => v.toLowerCase() === name.toLowerCase());
  const offered = $derived(suggestions.filter((s) => !has(s)));

  function add() {
    const name = input.trim();
    input = "";
    if (!name || has(name)) return;
    // Typed in another case? Use the library's spelling.
    values.push(suggestions.find((s) => s.toLowerCase() === name.toLowerCase()) ?? name);
  }
</script>

<div class="chip-input">
  {#each values as v, i (v)}
    <span class="chip">
      {v}<button aria-label={t("{name} entfernen", { name: v })} onclick={() => values.splice(i, 1)}><Icon name="close" size={14} /></button>
    </span>
  {/each}
  <input
    bind:value={input}
    list={listId}
    aria-labelledby={labelledby}
    placeholder={values.length ? morePlaceholder : placeholder}
    oninput={() => onquery?.(input.trim())}
    onchange={add}
    onkeydown={(e) => e.key === "Enter" && add()}
  />
  <datalist id={listId}>
    {#each offered as s (s)}<option value={s}></option>{/each}
  </datalist>
</div>
