<script lang="ts">
  import Modal from "./Modal.svelte";
  import { t } from "../i18n.svelte";
  import { ui } from "../ui.svelte";
  import { router } from "../router.svelte";
  import { untrack } from "svelte";

  function decide(ok: boolean) {
    const c = ui.confirm;
    ui.confirm = null;
    c?.resolve(ok);
  }

  // A page change while the question is open: the answer would be for the page before.
  const opened = untrack(() => router.route.path);
  $effect(() => {
    if (router.route.path !== opened) untrack(() => decide(false));
  });
</script>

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
