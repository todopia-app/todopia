<script lang="ts" module>
  export type MenuItem = {
    id: string;
    label: string;
    /** Right-aligned secondary text, usually a shortcut; hidden from assistive technology (the name stays the label). */
    hint?: string;
    /** The row's key in `aria-keyshortcuts` syntax ("Meta+K", "Backspace"), when it has one. */
    keys?: string;
    danger?: boolean;
    disabled?: boolean;
    /** A non-interactive section label; it and the items after it (up to the next header) form a group. */
    header?: boolean;
    /** A colour (any CSS colour, e.g. `var(--pop-blue-ink)`) drawn as a dot before the label. */
    dot?: string;
    /** Makes the row a radio of the menu (`menuitemradio`); `true` marks the current choice. */
    checked?: boolean;
    /** An icon before the label, as `Icon`'s raw `paths` (a shell icon: `ICONS[name]`). */
    icon?: string;
    /** A hairline above the row: the start of another kind of action. */
    divided?: boolean;
    /** Draws the hint as a small accent pill (the account menu's "PRO"), not a shortcut. */
    pill?: boolean;
  };
</script>

<script lang="ts">
  import { onMount, type Snippet } from "svelte";
  import Icon from "./Icon.svelte";
  import { nextIndex, type NavKey } from "./menu-nav";
  import { anchorFloating } from "./position";

  // Anchored under `anchor` or at the point `at` (`anchorFloating`: flipped when it does not fit,
  // held inside the viewport, kept in place through scroll and resize). Rows take real focus
  // (roving by hover and by the arrow keys; one dimension, across groups). Choosing a row calls
  // `onselect(id)` and then `onclose()`; `Esc`, `Tab` and an outside pointer press call `onclose()`
  // (a resize does not). On close, focus goes back to the opener (the anchor, else the element
  // focused when the menu opened) unless something else took it.
  let {
    items,
    anchor,
    at,
    onselect,
    onclose,
    top,
  }: {
    /** Content above the rows (the account menu's card), not a row: no focus, no role. */
    top?: Snippet;
    items: MenuItem[];
    anchor?: HTMLElement;
    at?: { x: number; y: number };
    onselect: (id: string) => void;
    onclose: () => void;
  } = $props();

  let root = $state<HTMLDivElement>();
  const rows: (HTMLButtonElement | undefined)[] = [];
  // Header rows and disabled items cannot take focus.
  const skip = $derived(items.map((i) => !!i.header || !!i.disabled));

  // A header with the items under it is a labelled group; items before the first header stand alone.
  const sections = $derived.by(() => {
    const out: { key: string; header?: MenuItem; rows: number[] }[] = [{ key: "start", rows: [] }];
    items.forEach((item, i) => {
      if (item.header) out.push({ key: item.id, header: item, rows: [] });
      else out.at(-1)!.rows.push(i);
    });
    return out.filter((sec) => sec.header || sec.rows.length > 0);
  });

  onMount(() => {
    const opener = anchor ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    const stop = root ? anchorFloating(anchor ?? at ?? { x: 0, y: 0 }, root) : undefined;
    const first = nextIndex(-1, "ArrowDown", skip);
    if (first >= 0) rows[first]?.focus();
    else root?.focus();
    return () => {
      stop?.();
      const a = document.activeElement;
      // Focus only comes back when it is lost (the menu was removed under it) or still inside.
      if (opener?.isConnected && (!a || a === document.body || root?.contains(a))) opener.focus();
    };
  });

  function onKeydown(e: KeyboardEvent) {
    if (e.isComposing) return;
    switch (e.key) {
      case "ArrowDown":
      case "ArrowUp":
      case "Home":
      case "End": {
        e.preventDefault();
        const current = rows.findIndex((r) => r === document.activeElement);
        const next = nextIndex(current, e.key as NavKey, skip);
        if (next >= 0) rows[next]?.focus();
        break;
      }
      case "Escape":
        e.preventDefault();
        e.stopPropagation(); // a menu inside a dialog closes alone
        onclose();
        break;
      case "Tab":
        e.preventDefault();
        e.stopPropagation();
        onclose();
        break;
    }
  }

  function onOutsidePointer(e: PointerEvent) {
    const t = e.target as Node;
    // The anchor's own click toggles the menu; closing here too would reopen it.
    if (root?.contains(t) || anchor?.contains(t)) return;
    onclose();
  }

  function select(id: string) {
    onselect(id);
    onclose();
  }
</script>

<svelte:window onpointerdowncapture={onOutsidePointer} />

{#snippet row(item: MenuItem, i: number)}
  <button
    bind:this={rows[i]}
    type="button"
    role={item.checked === undefined ? "menuitem" : "menuitemradio"}
    aria-checked={item.checked}
    aria-keyshortcuts={item.keys}
    class="row"
    class:danger={item.danger}
    class:divided={item.divided}
    disabled={item.disabled}
    onclick={() => select(item.id)}
    onpointermove={() => rows[i]?.focus({ preventScroll: true })}
  >
    <span class="lead">
      {#if item.dot}<span class="dot" style:background={item.dot} aria-hidden="true"></span>{/if}
      {#if item.icon}<span class="icon"><Icon paths={item.icon} size={16} /></span>{/if}
      <span class="label">{item.label}</span>
    </span>
    {#if item.hint}<span class="hint" class:pill={item.pill} aria-hidden="true">{item.hint}</span>{/if}
    {#if item.checked}<Icon name="check" size={16} />{/if}
  </button>
{/snippet}

<!-- No native context menu over the app's own: the context-menu key can send one to the focused
     item after the app opened this menu (Chromium on Windows does on keyup). -->
<div bind:this={root} class="menu" role="menu" tabindex="-1" onkeydown={onKeydown} oncontextmenu={(e) => e.preventDefault()}>
  {#if top}<div class="top" role="presentation">{@render top()}</div>{/if}
  {#each sections as section (section.key)}
    {#if section.header}
      <div role="group" aria-label={section.header.label}>
        <div class="header" role="presentation">{section.header.label}</div>
        {#each section.rows as i (items[i]!.id)}{@render row(items[i]!, i)}{/each}
      </div>
    {:else}
      {#each section.rows as i (items[i]!.id)}{@render row(items[i]!, i)}{/each}
    {/if}
  {/each}
</div>

<style>
  .menu {
    position: fixed;
    top: 0;
    left: 0;
    z-index: var(--z-menu);
    box-sizing: border-box;
    min-width: 12rem;
    max-width: calc(100vw - 2 * 0.5rem);
    max-height: calc(100vh - 2 * 0.5rem);
    overflow-y: auto;
    padding: var(--space-1);
    border: 1px solid var(--border);
    border-radius: var(--radius-menu);
    background: var(--popover);
    color: var(--popover-foreground);
    box-shadow: var(--shadow-lg);
    outline: none;
  }

  .header {
    padding: var(--space-2) var(--space-3) var(--space-1);
    font-size: var(--text-11);
    font-weight: 500;
    letter-spacing: 0.02em;
    color: var(--muted-foreground);
    overflow-wrap: anywhere;
  }
  .row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-4);
    width: 100%;
    box-sizing: border-box;
    padding: 0 var(--space-3);
    height: 2rem;
    border: 0;
    border-radius: var(--radius-control);
    background: transparent;
    color: inherit;
    font: inherit;
    font-size: var(--text-13);
    text-align: left;
    cursor: var(--cursor-hand);
    touch-action: manipulation;
  }
  @media (pointer: coarse) {
    .row {
      height: 2.75rem;
    }
  }
  .row:focus {
    outline: none;
    background: var(--accent);
    color: var(--accent-foreground);
  }
  .row:focus-visible {
    outline: 2px solid var(--ring);
    outline-offset: -2px;
  }
  .row:disabled {
    opacity: 0.45;
    cursor: var(--cursor-arrow);
  }
  .danger,
  .danger:focus {
    color: var(--pop-red-ink);
  }
  .lead {
    flex: 1;
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-width: 0;
  }
  .icon {
    display: inline-flex;
    flex: none;
    color: var(--muted-foreground);
  }
  .row:focus .icon {
    color: inherit;
  }
  .divided {
    position: relative;
    margin-top: calc(var(--space-1) * 2 + 1px);
  }
  .divided::before {
    content: "";
    position: absolute;
    top: calc(-1 * var(--space-1) - 1px);
    left: calc(-1 * var(--space-1));
    right: calc(-1 * var(--space-1));
    border-top: 1px solid var(--border);
  }
  .top {
    margin: calc(-1 * var(--space-1)) calc(-1 * var(--space-1)) var(--space-1);
    padding: var(--space-3);
    border-bottom: 1px solid var(--border);
  }
  .dot {
    flex: none;
    width: 0.625rem;
    height: 0.625rem;
    border-radius: var(--radius-full);
  }
  .hint {
    color: var(--muted-foreground);
    font-family: var(--font-mono);
    font-size: var(--text-11);
  }
  /* On the --accent surface of the active row, --muted-foreground is 4.47:1 (light): use the first Loam token that passes. */
  .row:focus .hint {
    color: var(--secondary-foreground);
  }
  /* The welcome tour's PRO mark (onboarding): quiet amber, the control corner a theme squares. */
  .pill,
  .row:focus .pill {
    padding: 0 0.3125rem;
    border-radius: var(--radius-control);
    background: var(--pop-amber-surface);
    color: var(--pop-amber-ink);
    font-size: var(--text-12);
    font-weight: 700;
    letter-spacing: 0.03em;
  }
</style>
