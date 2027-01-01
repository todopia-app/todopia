<script lang="ts">
  import { untrack } from "svelte";
  import { t } from "../../../core/i18n";
  import { Dialog, Icon, IconButton } from "../../../ui";
  import { ICONS } from "./view";

  // The image viewer (M5d spec §8.3, K6): a full-screen `ui` `Dialog` over the editor, mounted by the
  // attachments chunk (`open.ts`; it opens only from an open editor, so `Overlay` is not involved). It
  // paints the preview at once and swaps to the original when that has loaded (a ready attachment
  // only: its `original` is the `/original` URL, else undefined); a click toggles 100 %; `←` / `→` and
  // the arrows walk `items` (the images of the description, in order); `Esc` and × close (the Dialog's),
  // and so does `Space`, which opened it from the block (Finder's Quick Look) — unless a button reached with Tab has it.
  // The look (owner 2026-12-22): a dark scene in every theme, the app blurred away behind it; the picture floats in the
  // middle, and the controls are quiet icons in the ×'s row, no bars. A click beside the picture closes, as on any scrim.
  // Download and "Open in new tab" are the owner's (`download`, `openTab`: they say when the file has
  // not finished uploading). Its styles are the chunk's `attachments.css` (`.att-viewer`).
  let {
    items,
    start,
    preview,
    original,
    download,
    openTab,
    onindex,
    onclose,
  }: {
    items: readonly { id: string; name: string }[];
    start: number;
    /** The picture to show at once: the device's copy of the preview (or the pasted file). */
    preview(id: string): Promise<string | undefined>;
    /** The original's URL when it is ready to be loaded, else undefined. */
    original(id: string): string | undefined;
    download(id: string): void;
    openTab(id: string): void;
    /** The shown image changed (the owner puts the block back in focus at the end). */
    onindex?(index: number): void;
    onclose(): void;
  } = $props();

  let index = $state(untrack(() => Math.min(Math.max(start, 0), items.length - 1)));
  const item = $derived(items[index]!);
  let src = $state<string>();
  let actual = $state(false);

  $effect(() => {
    const id = item.id;
    const at = index;
    let alive = true;
    src = undefined;
    actual = false;
    untrack(() => {
      onindex?.(at);
      void preview(id).then((u) => {
        if (alive && src === undefined) src = u;
      });
      const full = original(id);
      if (full) {
        const img = new Image();
        img.onload = () => alive && (src = full);
        img.src = full;
      }
    });
    return () => {
      alive = false;
    };
  });

  function step(by: 1 | -1) {
    index = Math.min(Math.max(index + by, 0), items.length - 1);
  }

  function onkeydown(e: KeyboardEvent) {
    if (e.defaultPrevented || e.isComposing || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (e.key === " ") {
      if (document.activeElement?.matches("button:not(.att-stage):focus-visible")) return;
      e.preventDefault();
      if (!e.repeat) onclose();
      return;
    }
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    e.stopPropagation();
    step(e.key === "ArrowLeft" ? -1 : 1);
  }
</script>

<svelte:window {onkeydown} />

<Dialog title={item.name} dataAttrs={{ "data-att-viewer": "" }} {onclose}>
  <div class="att-viewer">
    <div class="att-frame" class:att-actual={actual} role="presentation" onclick={(e) => e.target === e.currentTarget && onclose()}>
      <button type="button" class="att-stage" class:att-actual={actual} aria-label={actual ? t("Fit to screen") : t("Actual size")} onclick={() => (actual = !actual)}>
        {#if src}<img {src} alt={item.name} draggable="false" />{/if}
      </button>
    </div>
    {#if index > 0}
      <span class="att-nav att-prev"><IconButton label={t("Previous image")} onclick={() => step(-1)}><Icon name="chevron-left" size={24} /></IconButton></span>
    {/if}
    {#if index < items.length - 1}
      <span class="att-nav att-next"><IconButton label={t("Next image")} onclick={() => step(1)}><Icon name="chevron-right" size={24} /></IconButton></span>
    {/if}
    <div class="att-tools">
      {#if items.length > 1}<span class="att-count">{index + 1} / {items.length}</span>{/if}
      <IconButton label={t("Download")} onclick={() => download(item.id)}><Icon paths={ICONS.download} /></IconButton>
      <IconButton label={t("Open in new tab")} onclick={() => openTab(item.id)}><Icon paths={ICONS["external-link"]} /></IconButton>
    </div>
  </div>
</Dialog>
