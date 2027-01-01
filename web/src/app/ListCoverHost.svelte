<script lang="ts">
  import { tick } from "svelte";
  import { t } from "../lib/core/i18n";
  import type { Commands } from "../lib/commands";
  import type { SyncEngine } from "../lib/sync";
  import { Popover } from "../lib/ui";
  import { loadCoverPicker, loadedCoverPicker } from "./cover-picker-chunk";

  // The `pickListCover` port of the commands (list covers spec §4.4): the cover picker for a list, a
  // `Popover` anchored under the list's sidebar row (`[data-list-id]`, the slot `Sidebar` renders), as
  // `list.pickCover` reveals the row first. `open` waits a `tick()` (the reveal's flush and the sidebar's
  // windowed row), then finds the row; with no row in the rendered tree (e.g. a windowed row not yet
  // rendered) nothing opens. One picker at a time: a second `open` replaces the first. It closes on the
  // picker's `onclose` (`Esc`, a press outside), when its list is trashed or deleted, when its row leaves
  // the DOM (a scroll anywhere, in the capture phase, checks `anchor.isConnected` on the next frame, after
  // the windowed sidebar re-rendered: a detached anchor would leave the popover at a stale place), on an
  // engine change and on unmount. This host
  // lives in the lazy hosts chunk; the picker comes from the cover picker chunk (not preloaded): until it
  // arrives the popover says "Loading…", or "The cover picker could not load." after a failed load; the
  // next `open` retries.
  let { engine, commands }: { engine: SyncEngine | undefined; commands: Commands } = $props();

  let shown = $state.raw<{ id: string; anchor: HTMLElement }>();
  /** Each `open` bumps it: a row looked up after a newer `open` (or a close) is dropped. */
  let seq = 0;

  let fetched = $state<ReturnType<typeof loadedCoverPicker>>();
  let failed = $state(false);
  // The module is not reactive state (`loadedCoverPicker()` is a plain read), so it is read when the
  // picker opens: `$derived` re-reads it then (the task editor may have loaded it meanwhile).
  const chunk = $derived(shown ? (fetched ?? loadedCoverPicker()) : undefined);
  $effect(() => {
    if (!shown || chunk) return;
    loadCoverPicker().then(
      (m) => (fetched = m),
      () => (failed = true),
    );
  });

  const list = $derived.by(() => {
    if (!shown || !engine) return undefined;
    const l = engine.lists.get(shown.id);
    return l && !l.deletedAt ? l : undefined;
  });

  export function open(listId: string): void {
    const n = ++seq;
    shown = undefined;
    failed = false;
    void tick().then(() => {
      if (n !== seq || !engine) return;
      const anchor = document.querySelector<HTMLElement>(`[data-list-id="${CSS.escape(listId)}"]`);
      if (anchor) shown = { id: listId, anchor };
    });
  }

  function close() {
    seq++;
    shown = undefined;
  }

  // The list trashed or deleted (here or by another device) closes the picker.
  $effect(() => {
    if (shown && !list) close();
  });

  // The windowed sidebar unmounts a row scrolled out of view: its picker closes with it.
  // (A frame's check from an older picker leaves a newer one alone.)
  $effect(() => {
    const anchor = shown?.anchor;
    if (!anchor) return;
    const check = () => requestAnimationFrame(() => anchor.isConnected || shown?.anchor !== anchor || close());
    addEventListener("scroll", check, true);
    return () => removeEventListener("scroll", check, true);
  });

  $effect(() => {
    void engine;
    return close;
  });
</script>

<!-- `shown?.`: the popover's own `Esc` handler reads its anchor again after `close` has cleared it. -->
{#if shown && list}
  {#key shown}
    {#if chunk}
      <chunk.CoverPicker target={{ kind: "list", list }} {commands} anchor={shown?.anchor ?? null} open placement="bottom-start" onclose={close} />
    {:else}
      <Popover anchor={shown?.anchor ?? null} open label={t("Cover photo")} placement="bottom-start" onclose={close}>
        {#if failed}
          <p class="note" role="alert">{t("The cover picker could not load.")}</p>
        {:else}
          <p class="note" role="status">{t("Loading…")}</p>
        {/if}
      </Popover>
    {/if}
  {/key}
{/if}

<style>
  .note {
    margin: 0;
    padding: 16px;
    color: var(--muted-foreground);
    font-size: var(--text-13);
  }
</style>
