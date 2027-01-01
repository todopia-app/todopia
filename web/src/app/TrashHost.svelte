<script lang="ts">
  import { t } from "../lib/core/i18n";
  import type { Commands } from "../lib/commands";
  import type { SyncEngine } from "../lib/sync";
  import { loadedTrash, loadTrash } from "./trash-chunk";

  // Renders the trash panel from its lazy chunk (M5a R1, A30) in the sidebar's slot; `Shell` mounts
  // it while the panel is `trash`. Preloaded when the shell is idle: an open before it has loaded
  // shows "Loading…" until it arrives; an open after it renders in the same flush (the module is read
  // from `loadedTrash()` at mount). A failed load shows a message; the next mount (the next open)
  // retries.
  let {
    engine,
    commands,
    width,
    hidden = false,
  }: {
    engine: SyncEngine;
    commands: Commands;
    /** The panel's width, as the sidebar's (`Sidebar`). */
    width?: string;
    hidden?: boolean;
  } = $props();

  let fetched = $state<ReturnType<typeof loadedTrash>>();
  let failed = $state(false);
  const trash = $derived(fetched ?? loadedTrash());
  let panel = $state<{ focusHeader(): void }>();

  $effect(() => {
    if (trash) return;
    loadTrash().then(
      (m) => (fetched = m),
      () => (failed = true),
    );
  });

  // A header focus asked for before the panel has mounted (`g t` or the ⋯ menu while the chunk loads,
  // A4): kept, with the element focused when it was asked, and honoured when the panel mounts —
  // unless focus moved on meanwhile (it is still there, or fell to the page: a menu that closed).
  let pending: { from: Element | null } | undefined;

  /** `app`'s focus port for `{kind: "panel"}` with the trash shown: the panel's ×. */
  export function focusHeader(): void {
    if (panel) panel.focusHeader();
    else pending = { from: document.activeElement };
  }

  $effect(() => {
    const p = panel;
    const asked = pending;
    if (!p || !asked) return;
    pending = undefined;
    const a = document.activeElement;
    if (a === null || a === document.body || a === asked.from) p.focusHeader();
  });
</script>

{#if trash}
  <trash.Trash bind:this={panel} {engine} {commands} {width} {hidden} />
{:else}
  <div class="slot" {hidden} style:--sidebar-w={width}>
    {#if failed}
      <p role="alert">{t("Trash could not load.")}</p>
    {:else}
      <p role="status">{t("Loading…")}</p>
    {/if}
  </div>
{/if}

<style>
  /* The sidebar's slot (its width, 320 px by default; full width under 768 px) until the panel arrives. */
  .slot {
    flex: none;
    box-sizing: border-box;
    width: var(--sidebar-w, 320px);
    padding: var(--space-4);
    /* The right panel on the calendar's ground (owner preview, settings polish 2026-11-21): its --sidebar is the page's
       --background, so what draws on the panel's colour (a cover row's title halo) follows. */
    --sidebar: var(--background);
    border-left: 1px solid var(--sidebar-border);
    background: var(--sidebar);
    color: var(--muted-foreground);
    font-size: var(--text-13);
  }
  .slot[hidden] {
    display: none;
  }
  @media (max-width: 767px) {
    .slot {
      flex: 1;
      width: 100%;
      border-left: 0;
    }
  }
</style>
