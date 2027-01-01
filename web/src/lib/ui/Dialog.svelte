<script lang="ts">
  import type { Snippet } from "svelte";
  import { onMount } from "svelte";
  import { t } from "../core/i18n";
  import { tabStops, trapTarget } from "./focus-trap";
  import { onBack } from "./back";
  import { tabHeld } from "./input-modality";
  import Icon from "./Icon.svelte";
  import IconButton from "./IconButton.svelte";

  // The one modal of the app. Focus starts on the first control of the body (the panel itself when there is none) and
  // is trapped; `Esc`, × or a click on the scrim calls `onclose`; focus returns to the opener unless something else took
  // it. Do not put a transform on a dialog ancestor: menus inside use `position: fixed`.
  //
  // Look, by props (settings polish 2026-11-21: generic props, not one size per screen):
  // - `size`: the width on the scale `xs` 416 px (a short confirmation card), `sm` 512 px (the default), `md` 640, `lg` 720, `xl` 880 (never wider than the
  //   viewport);
  // - `width`: a CSS length in place of `size`, never wider than the viewport (the welcome tour's window: as wide as its height allows);
  // - `height`: a fixed height (a CSS length, never taller than the viewport), so switching content never moves the
  //   panel; without it the panel grows with its content;
  // - `placement`: `center` (default) or `top` (in the top third, like a command palette);
  // - `padding`: `frame` (default) puts the body in the modal frame; `none` hands the body over to content that lays
  //   out its own regions (a field over a list, a nav beside a pane): a flex column that fills the panel, clipped to
  //   its corners;
  // - `sheet`: below 768 px the panel is a full-screen sheet (no corners, no scrim showing).
  // The frame is one rule for every modal: 24 px (`--dialog-pad`) from the panel's edge to every text and card, at
  // least 3/4 of its 32 px corner, and the 32 px top row (the ×) 20 px (`--dialog-edge`) down and in, so a title's text
  // starts 24 px down. Both are custom properties on the panel: content with `padding="none"` uses them, never its
  // own numbers.
  // `labelledby` (instead of `title`): the content brings its own heading and close button; there is no header and the
  // dialog is named by that element. `dataAttrs`: `data-*` attributes for the panel (the shell tells the task editor's
  // dialog from the others by `data-task-editor`); any other key is ignored.
  // Scrim click: only a click that both pressed and released on the scrim counts (a text selection dragged out of the
  // panel does not), and not while a menu or a popover is open inside the panel: that press closes only the inner
  // layer, as `Esc` would.
  let {
    title,
    labelledby,
    size = "sm",
    width,
    height,
    placement = "center",
    padding = "frame",
    sheet = false,
    scrimCloses = true,
    dataAttrs,
    onclose,
    children,
  }: {
    size?: "xs" | "sm" | "md" | "lg" | "xl";
    width?: string;
    height?: string;
    placement?: "center" | "top";
    padding?: "frame" | "none";
    sheet?: boolean;
    /** False: a click on the scrim keeps the dialog (a form whose typing would be lost); `Esc` and × still close it. */
    scrimCloses?: boolean;
    dataAttrs?: Record<`data-${string}`, string>;
    onclose: () => void;
    children?: Snippet;
  } & (
    | { title: string; labelledby?: undefined }
    | { title?: undefined; labelledby: string }
  ) = $props();

  const titleId = $props.id();
  const data = $derived(Object.fromEntries(Object.entries(dataAttrs ?? {}).filter(([k]) => k.startsWith("data-"))));
  let panel = $state<HTMLDivElement>();
  let body = $state<HTMLDivElement>();

  onMount(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const first = body ? tabStops(body)[0] : undefined;
    (first ?? panel)?.focus();
    return () => {
      const a = document.activeElement;
      if (opener?.isConnected && (!a || a === document.body || panel?.contains(a))) opener.focus();
    };
  });

  onMount(() => onBack(() => onclose()));

  let scrim = $state<HTMLDivElement>();
  let scrimPressed = false;

  // At window capture, registered when the dialog mounted, so before any menu or popover opened
  // inside it: their own outside-press handlers run after this one, and a real click flushes their
  // close (DOM removal) between listeners, so a check on the scrim itself would find them gone.
  function onWindowPointerDown(e: PointerEvent) {
    scrimPressed = e.target === scrim && !panel?.querySelector('[role="menu"], [role="dialog"]');
  }

  function onScrimClick(e: MouseEvent) {
    const pressed = scrimPressed;
    scrimPressed = false;
    if (pressed && scrimCloses && e.target === e.currentTarget) onclose();
  }

  function onKeydown(e: KeyboardEvent) {
    if (e.isComposing) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onclose();
    } else if (e.key === "Tab") {
      e.preventDefault();
      e.stopPropagation(); // a dialog inside a dialog keeps its own Tab stops
      if (tabHeld()) return; // Tab navigation off: the focus stays where it is
      const list = panel ? tabStops(panel) : [];
      const target = trapTarget(list.length, list.indexOf(document.activeElement as HTMLElement), e.shiftKey);
      (list[target] ?? panel)?.focus();
    }
  }
</script>

<svelte:window onpointerdowncapture={onWindowPointerDown} />

<!-- A press on the scrim must not take focus out of the dialog (it would leave it on the page).
     `data-modal-layer`: the scrim belongs to the modal layer, so a `Popover` under it treats a press
     there like one inside the dialog. -->
<div
  bind:this={scrim}
  class="scrim"
  class:top={placement === "top"}
  class:sheet
  role="presentation"
  data-modal-layer
  onmousedown={(e) => e.target === e.currentTarget && e.preventDefault()}
  onclick={onScrimClick}
>
  <div
    bind:this={panel}
    class="panel {size}"
    class:bare={padding === "none"}
    class:wide={width !== undefined}
    class:fixed={height !== undefined}
    style:--dialog-width={width}
    style:--dialog-height={height}
    role="dialog"
    aria-modal="true"
    aria-labelledby={labelledby ?? titleId}
    tabindex="-1"
    {...data}
    onkeydown={onKeydown}
  >
    {#if labelledby === undefined}
      <header class="head">
        <h2 id={titleId} class="title">{title}</h2>
        <IconButton label={t("Close")} onclick={onclose}>
          <Icon name="x" />
        </IconButton>
      </header>
    {/if}
    <div bind:this={body} class="body">{@render children?.()}</div>
  </div>
</div>

<style>
  .scrim {
    position: fixed;
    inset: 0;
    z-index: var(--z-dialog);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: var(--space-4);
    background: var(--scrim);
  }
  /* Near the top: a third of the screen holds it (the command palette). */
  .scrim.top {
    align-items: flex-start;
    padding-top: 12vh;
  }
  .panel {
    /* The modal frame (see the script): every modal's content measures from these. */
    --dialog-pad: var(--space-5);
    --dialog-edge: calc(var(--space-5) - var(--space-1));
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    width: min(32rem, 100%);
    max-height: 100%;
    /* No drawn edge (owner 2026-12-22), as `Popover`: the surface on the scrim sets it off; forced colours draw one. */
    border: 0;
    border-radius: var(--radius-xl);
    background: var(--card);
    color: var(--card-foreground);
    box-shadow: var(--shadow-xl);
    outline: none;
  }
  @media (forced-colors: active) {
    .panel {
      border: 1px solid;
    }
  }
  .panel.xs {
    width: min(26rem, 100%);
  }
  .panel.md {
    width: min(40rem, 100%);
  }
  .panel.lg {
    width: min(45rem, 100%);
  }
  .panel.xl {
    width: min(55rem, 100%);
  }
  .panel.wide {
    width: min(var(--dialog-width), 100%);
  }
  .panel.fixed {
    height: min(var(--dialog-height), 100%);
  }
  .panel.bare {
    overflow: hidden;
  }
  .panel.bare > .body {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 0;
    padding: 0;
    overflow: hidden;
  }
  /* Below 768 px a sheet: the whole viewport, no corners, no scrim showing. */
  @media (max-width: 47.9375rem) {
    .scrim.sheet {
      padding: 0;
    }
    .scrim.sheet > .panel {
      width: 100%;
      height: 100%;
      border-radius: 0;
    }
  }
  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
    padding: var(--dialog-edge) var(--dialog-edge) var(--space-4) var(--dialog-pad);
  }
  .title {
    margin: 0;
    font-size: var(--text-16);
    font-weight: 600;
    letter-spacing: -0.01em;
  }
  .body {
    padding: var(--dialog-pad);
    overflow-y: auto;
    overscroll-behavior: contain;
  }
  /* Under a header the space above the body is the header's. */
  .head + .body {
    padding-top: 0;
  }
</style>
