<script lang="ts">
  import { t } from "../lib/core/i18n";
  import type { PickListOptions } from "../lib/commands";
  import type { SyncEngine } from "../lib/sync";
  import { Dialog } from "../lib/ui";
  import { loadedListPicker, loadListPicker } from "./list-picker-chunk";

  // The `pickList` port of the commands (spec M2b §5.1): the `ListPicker` dialog over the current
  // engine. Resolves the chosen list id, `null` for "Top level", or `undefined` when it is closed
  // (`Esc`, ×). A second request answers the first with `undefined` (one question at a time); so do
  // an engine change and unmounting (the session ended under it), so no command waits forever. The
  // picker is a lazy chunk (M5b R1), preloaded when the page is idle: a request before it has loaded
  // shows "Loading…" in a dialog titled like the picker until it arrives; a failed load shows a message
  // there (× answers `undefined`) and the next request retries.
  let { engine }: { engine: SyncEngine | undefined } = $props();

  let open = $state.raw<{ options: PickListOptions; resolve: (id: string | null | undefined) => void }>();

  let fetched = $state<ReturnType<typeof loadedListPicker>>();
  let failed = $state(false);
  // The module is not reactive state (`loadedListPicker()` is a plain read), so it is read when a
  // request opens: `$derived` re-reads it then, which covers the preload finishing between two requests.
  const chunk = $derived(open ? (fetched ?? loadedListPicker()) : undefined);
  $effect(() => {
    if (!open || chunk) return;
    loadListPicker().then(
      (m) => (fetched = m),
      () => (failed = true),
    );
  });

  export function pickList(options: PickListOptions): Promise<string | null | undefined> {
    open?.resolve(undefined);
    failed = false;
    if (!engine) {
      open = undefined;
      return Promise.resolve(undefined);
    }
    return new Promise((resolve) => (open = { options, resolve }));
  }

  function answer(id: string | null | undefined) {
    const o = open;
    open = undefined;
    o?.resolve(id);
  }

  $effect(() => {
    void engine;
    return () => answer(undefined);
  });
</script>

{#if open && engine}
  {#key open}
    {@const o = open.options}
    {#if chunk}
      <chunk.ListPicker {engine} title={o.title} disabled={o.disabled} allowTop={o.allowTop} current={o.current} onpick={answer} onclose={() => answer(undefined)} />
    {:else}
      <Dialog title={o.title} onclose={() => answer(undefined)}>
        {#if failed}
          <p class="note" role="alert">{t("The list picker could not load.")}</p>
        {:else}
          <p class="note" role="status">{t("Loading…")}</p>
        {/if}
      </Dialog>
    {/if}
  {/key}
{/if}

<style>
  .note {
    margin: 0;
    color: var(--muted-foreground);
    font-size: var(--text-13);
  }
</style>
