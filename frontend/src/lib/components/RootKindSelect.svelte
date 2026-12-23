<script lang="ts">
  // What a library folder holds: "Musik" or "Hörbücher". A real <select>, so the keyboard and screen
  // readers work without anything of our own.
  import { t } from "../i18n.svelte";
  import { asKind, type RootKind } from "../rootKind";

  let { value, onpick, label }: { value: RootKind; onpick: (kind: RootKind) => void; label?: string } = $props();
</script>

<select class="root-kind" aria-label={label} {value} onchange={(e) => onpick(asKind(e.currentTarget.value))}>
  <option value="music" selected={value === "music"}>{t("Musik")}</option>
  <option value="audiobook" selected={value === "audiobook"}>{t("Hörbücher")}</option>
</select>
