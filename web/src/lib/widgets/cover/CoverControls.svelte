<script lang="ts">
  import { t, tx } from "../../core/i18n";
  import { CoverSource, type TaskCover } from "../../core/pb/todopia/sync/v1/entities_pb";
  import type { Commands } from "../../commands";
  import { clampFocus, ownCover } from "../../model/cover";
  import { unsplashCredit } from "../../model/cover-credit";
  import type { Task } from "../../sync";

  // The task editor's cover strip controls (task cover spec §4, §5.3, A17, A18), laid over the editor's
  // strip (a sibling of it in the editor's root, positioned on the strip's box: `full` says which): the
  // credit at the bottom right, "Change" and "Reposition" at the bottom left (shown on hover /
  // focus-within, always on a coarse pointer). "Change" runs `task.pickCover`. Reposition is a mode that
  // writes the store ONCE (controller ruling on §5.3): a drag (the photo follows the pointer) and the
  // arrow keys (the focal point moves 5 %, `shift` 1 %) only move the pending point, shown through the
  // strip's own `--cover-px` / `--cover-py` (the strip's `background-position` prefers them over the
  // stored `--cover-x` / `--cover-y`); "Done" or `Enter` runs one `task.setCover` with the editor's session
  // (an unmoved point is no step); `Esc` drops the pending point and writes nothing. Leaving (an unmount:
  // the editor moves to another task or closes) drops it too. No download trigger is sent.
  let {
    task,
    cover,
    commands,
    session,
    photo,
    full,
  }: {
    task: Task;
    cover: TaskCover;
    commands: Commands;
    session: string;
    /** The strip's photo element (its inline `--cover-px` / `--cover-py` show the pending point). */
    photo: HTMLElement;
    /** The full editor's strip (200 px, edge to edge of the dialog's padding) rather than the compact one. */
    full: boolean;
  } = $props();

  // An inherited cover (the list's photo, list covers spec §4.3) belongs to the list: no Reposition. "Use list
  // cover" shows while the command is available (the task has an own photo and its list a cover).
  const inherited = $derived(ownCover(task) === undefined);
  const canUseList = $derived(commands.available("task.useListCover", { id: task.id }));
  const credit = $derived(cover.source === CoverSource.UNSPLASH ? unsplashCredit(cover) : undefined);

  let moving = $state(false);
  let surface = $state<HTMLElement>();
  // The pending focal point while the mode is on, and the drag under way (plain: they change per move).
  let x = 50;
  let y = 50;
  let drag: { px: number; py: number; x: number; y: number; w: number; h: number } | undefined;

  function show() {
    photo.style.setProperty("--cover-px", `${x}%`);
    photo.style.setProperty("--cover-py", `${y}%`);
  }

  /** Back to the stored point (the strip's own `--cover-x` / `--cover-y`). */
  function drop(p = photo) {
    p.style.removeProperty("--cover-px");
    p.style.removeProperty("--cover-py");
  }

  // An unmount mid-mode (another task, a close) leaves nothing pending on the strip it was shown on.
  $effect(() => {
    const p = photo;
    return () => drop(p);
  });

  function start() {
    x = clampFocus(cover.focusX);
    y = clampFocus(cover.focusY);
    moving = true;
    queueMicrotask(() => surface?.focus());
  }

  function finish(save: boolean) {
    if (save) commands.run("task.setCover", { id: task.id, cover: { ...cover, focusX: x, focusY: y }, session });
    drop();
    drag = undefined;
    moving = false;
  }

  const KEYS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

  function onKeydown(e: KeyboardEvent) {
    if (!moving || e.isComposing) return;
    const d = KEYS[e.key];
    if (d && e.target === surface) {
      const step = e.shiftKey ? 1 : 5;
      x = clampFocus(x + d[0] * step);
      y = clampFocus(y + d[1] * step);
      show();
    } else if (e.key === "Enter" && e.target === surface) finish(true);
    else if (e.key === "Escape") finish(false);
    else return;
    e.preventDefault();
    e.stopPropagation();
  }

  function onPointerDown(e: PointerEvent) {
    if (e.button !== 0 || !surface) return;
    e.preventDefault();
    surface.focus();
    surface.setPointerCapture(e.pointerId);
    const r = surface.getBoundingClientRect();
    drag = { px: e.clientX, py: e.clientY, x, y, w: r.width, h: r.height };
  }

  function onPointerMove(e: PointerEvent) {
    if (!drag) return;
    // The photo follows the pointer: a drag to the right shows more of its left side.
    x = clampFocus(drag.x - ((e.clientX - drag.px) / drag.w) * 100);
    y = clampFocus(drag.y - ((e.clientY - drag.py) / drag.h) * 100);
    show();
  }

  /** A release keeps the pending point (Done or `Enter` commits it). */
  function onPointerUp() {
    drag = undefined;
  }

  function onPointerCancel() {
    if (!drag) return;
    x = drag.x;
    y = drag.y;
    drag = undefined;
    show();
  }
</script>

<div class="controls" class:moving class:full role="presentation" onkeydown={onKeydown}>
  {#if moving}
    <button
      bind:this={surface}
      type="button"
      class="surface"
      aria-label={t("Reposition the cover: drag the photo or use the arrow keys, Enter to save, Escape to cancel")}
      onpointerdown={onPointerDown}
      onpointermove={onPointerMove}
      onpointerup={onPointerUp}
      onpointercancel={onPointerCancel}
    ></button>
    <div class="acts">
      <button type="button" class="chip" onclick={() => finish(true)}>{t("Done")}</button>
    </div>
  {:else}
    <div class="acts hidden" class:stacked={canUseList}>
      <button type="button" class="chip" onclick={() => commands.run("task.pickCover", { id: task.id })}>{t("Change")}</button>
      {#if !inherited}
        <button type="button" class="chip" onclick={start}>{t("Reposition")}</button>
      {/if}
      {#if canUseList}
        <button type="button" class="chip" onclick={() => commands.run("task.useListCover", { id: task.id })}>{t("Use list cover")}</button>
      {/if}
    </div>
  {/if}
  {#if credit}
    <p class="credit">
      {#each tx("Photo by {name} on {site}") as p, i (i)}{#if typeof p === "string"}{p}{:else if p.slot === "name"}<a href={credit.profile} target="_blank" rel="noopener noreferrer">{credit.name}</a>{:else}<a href={credit.unsplash} target="_blank" rel="noopener noreferrer">Unsplash</a>{/if}{/each}
    </p>
  {/if}
</div>

<style>
  /* The strip's box (`TaskEditor`'s `.strip`): 120 px at the top of the compact editor, 200 px over the
     full dialog's 20 px padding; a theme's `--cover-mount: 1` moves it inside the editor's padding (`--pad`). */
  .controls {
    --at: calc(var(--cover-mount) * var(--pad));
    position: absolute;
    top: var(--at);
    right: var(--at);
    left: var(--at);
    height: 7.5rem;
  }
  .controls.full {
    --at: calc((var(--cover-mount) - 1) * var(--pad));
    height: 12.5rem;
  }
  .surface {
    position: absolute;
    inset: 0;
    width: 100%;
    padding: 0;
    border: 0;
    outline: none;
    background: transparent;
    cursor: move;
    touch-action: none;
  }
  /* Focus looks only while the keyboard drives (`data-input`, `ui/input-modality.ts`). */
  :global(:where(html:not([data-input="pointer"]))) .surface:focus-visible {
    border-radius: calc(var(--cover-mount) * var(--radius-sm));
    box-shadow: inset 0 0 0 2px var(--ring);
  }
  .acts {
    position: absolute;
    bottom: 0.5625rem;
    left: var(--space-3);
    display: flex;
    gap: 0.375rem;
  }
  /* Three chips do not fit beside the credit on the compact editor: they stand on the line above it. */
  .acts.stacked {
    bottom: 2.125rem;
  }
  .acts.hidden {
    opacity: 0;
    transition: opacity var(--transition-duration-fast) var(--ease-out);
  }
  .controls:hover .acts,
  .controls:focus-within .acts {
    opacity: 1;
  }
  @media (pointer: coarse) {
    .acts.hidden {
      opacity: 1;
    }
  }
  .chip {
    height: 1.5rem;
    padding: 0 0.625rem;
    border: 0;
    border-radius: var(--radius-control);
    background: rgb(0 0 0 / 0.32);
    color: #fff;
    font: inherit;
    font-size: var(--text-13);
    cursor: var(--cursor-hand);
    touch-action: manipulation;
  }
  @media (hover: hover) and (pointer: fine) {
    .chip:hover {
      background: rgb(0 0 0 / 0.5);
    }
  }
  @media (pointer: coarse) {
    .chip {
      height: 2rem;
    }
  }
  .chip:focus-visible {
    outline: 2px solid #fff;
    outline-offset: 1px;
  }
  /* The credit (A18): white .9, 11 px, at the bottom right; hidden while repositioning. */
  .credit {
    position: absolute;
    right: var(--space-3);
    bottom: 0.625rem;
    max-width: 55%;
    margin: 0;
    overflow: hidden;
    color: rgb(255 255 255 / 0.9);
    font-size: var(--text-13);
    text-overflow: ellipsis;
    text-shadow: 0 1px 2px rgb(0 0 0 / 0.5);
    white-space: nowrap;
  }
  /* A phone's screen: the credit is a line of its own under the chips, whole (Unsplash asks for the name and the site). */
  @media (max-width: 47.9375rem) {
    .controls.full .acts {
      bottom: 2.125rem;
      left: var(--pad);
    }
    .controls.full .credit {
      right: auto;
      left: var(--pad);
      max-width: calc(100% - 2 * var(--pad));
      font-size: var(--text-12);
    }
  }
  .moving .credit {
    display: none;
  }
  .credit a {
    color: inherit;
    text-underline-offset: 2px;
  }
  :global(:where(html:not([data-input="pointer"]))) .credit a:focus-visible {
    outline: 2px solid #fff;
    outline-offset: 1px;
  }
  @media (prefers-reduced-motion: reduce) {
    .acts.hidden {
      transition: none;
    }
  }
</style>
