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
    /** The icon's colour (any CSS colour); the row's quiet grey without it. */
    tone?: string;
    /** A hairline above the row (or header): the start of another kind of action. It also ends the header's group above. */
    divided?: boolean;
    /**
     * Consecutive items with the same `inline` share one line, a group of that name (the four priorities, the eight
     * colours): each shows its icon or dot alone, its label being its name and, with its `shortcut`, its tooltip.
     * `←` / `→` move inside the line; `↑` / `↓` take it as one row, entered at its checked item.
     */
    inline?: string;
    /** A few words drawn under the icon of an `inline` item: the line is a bar of tiles, its quick actions. */
    short?: string;
    /** The key as the registry writes it ("mod+d"): an `inline` item's tooltip shows it (`data-tip-key`), the line having no room for a `hint`. */
    shortcut?: string;
    /** Draws the hint as a small accent pill (the account menu's "PRO"), not a shortcut. */
    pill?: boolean;
  };
</script>

<script lang="ts">
  import { onBack } from "./back";
  import { onMount, type Snippet } from "svelte";
  import Icon from "./Icon.svelte";
  import { inputMode } from "./input-modality";
  import { nextIndex, type NavKey } from "./menu-nav";
  import { anchorFloating } from "./position";

  // Anchored under `anchor` or at the point `at` (`anchorFloating`: flipped when it does not fit,
  // held inside the viewport, kept in place through scroll and resize). Rows take real focus
  // (roving by hover and by the arrow keys; one dimension, across groups, an `inline` line being one row). Choosing a
  // row, also by its own key while the menu is open (`keyed` answers whose key an event is), calls `onselect(id)` and
  // then `onclose()`; `Esc`, `Tab` and an outside pointer press call `onclose()`
  // (a resize does not). On close, focus goes back to the opener (the anchor, else the element
  // focused when the menu opened) unless something else took it.
  let {
    items,
    anchor,
    at,
    onselect,
    onclose,
    top,
    keyed,
  }: {
    /** Content above the rows (the account menu's card), not a row: no focus, no role. */
    top?: Snippet;
    items: MenuItem[];
    anchor?: HTMLElement;
    at?: { x: number; y: number };
    onselect: (id: string) => void;
    onclose: () => void;
    /** The id of the row whose shortcut the key event is, if any. */
    keyed?: (e: KeyboardEvent) => string | undefined;
  } = $props();

  // The erase keys' glyphs come from a fallback font that draws them smaller than the letters beside them.
  const ERASE = /([⌫⌦])/;

  let root = $state<HTMLDivElement>();
  const rows: (HTMLButtonElement | undefined)[] = [];
  // The menu's parts, top to bottom: a header with the items under it (a labelled group, up to the next header or
  // hairline), a line of `inline` items (a labelled group too), or plain rows.
  type Section = { key: string; header?: MenuItem; inline?: string; divided: boolean; rows: number[] };
  const sections = $derived.by(() => {
    const out: Section[] = [];
    items.forEach((item, i) => {
      const last = out.at(-1);
      const divided = !!item.divided && out.length > 0;
      if (item.header) out.push({ key: item.id, header: item, divided, rows: [] });
      else if (!last || divided || item.inline !== last.inline) out.push({ key: item.id, inline: item.inline, divided, rows: [i] });
      else last.rows.push(i);
    });
    return out;
  });
  // The stops of `↑` / `↓`: a row, or a whole line. Disabled items cannot take focus.
  const lines = $derived(sections.flatMap((sec) => (sec.inline === undefined ? sec.rows.map((i) => [i]) : [sec.rows])));
  const off = (i: number) => !!items[i]!.disabled;
  // With an icon or a dot on some row, the rows without one keep its room: the labels stay in one column.
  const marked = $derived(items.some((i) => i.inline === undefined && (i.icon || i.dot)));

  /** Focus goes to a line: its checked item, else its first that can take it. */
  function enter(line: number[] | undefined) {
    const i = line?.find((i) => items[i]!.checked && !off(i)) ?? line?.find((i) => !off(i));
    if (i !== undefined) rows[i]?.focus();
  }

  onMount(() => {
    const opener = anchor ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    const stop = root ? anchorFloating(anchor ?? at ?? { x: 0, y: 0 }, root) : undefined;
    const first = lines.find((l) => !l.every(off));
    // A menu opened by a press starts on no tile: its bar would light up under nobody's hand, one `Enter` from acting.
    if (first && (inputMode() === "keyboard" || items[first[0]!]!.short === undefined)) enter(first);
    else root?.focus();
    return () => {
      stop?.();
      const a = document.activeElement;
      // Focus only comes back when it is lost (the menu was removed under it) or still inside.
      if (opener?.isConnected && (!a || a === document.body || root?.contains(a))) opener.focus();
    };
  });

  onMount(() => onBack(() => onclose()));

  const focused = (i: number) => rows[i] !== undefined && rows[i] === document.activeElement;
  const active = (line: number[]) => line.some(focused);

  function onKeydown(e: KeyboardEvent) {
    if (e.isComposing) return;
    switch (e.key) {
      case "ArrowDown":
      case "ArrowUp":
      case "Home":
      case "End": {
        e.preventDefault();
        enter(lines[nextIndex(lines.findIndex(active), e.key as NavKey, lines.map((l) => l.every(off)))]);
        break;
      }
      case "ArrowLeft":
      case "ArrowRight": {
        const line = lines.find(active);
        if (!line || items[line[0]!]!.inline === undefined) break;
        e.preventDefault();
        enter([line[nextIndex(line.findIndex(focused), e.key === "ArrowLeft" ? "ArrowUp" : "ArrowDown", line.map(off))]!]);
        break;
      }
      case "Escape":
      case "Tab":
        e.preventDefault();
        e.stopPropagation(); // a menu inside a dialog closes alone
        onclose();
        break;
      default: {
        const id = e.repeat ? undefined : keyed?.(e);
        if (id === undefined) break;
        e.preventDefault();
        e.stopPropagation(); // the menu's choice, not the page's shortcut as well
        select(id);
      }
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
    class:cell={item.inline}
    class:tile={item.short}
    class:danger={item.danger}
    style:--tone={item.tone ?? item.dot}
    disabled={item.disabled}
    data-tip={item.inline && item.label}
    data-tip-key={item.inline && item.shortcut}
    onclick={() => select(item.id)}
    onpointermove={() => rows[i]?.focus({ preventScroll: true })}
  >
    <span class="lead">
      {#if item.icon}<span class="icon" class:toned={item.tone}><Icon paths={item.icon} size={16} /></span>
      {:else if item.dot || (marked && !item.inline)}<span class="icon">{#if item.dot}<span class="dot" aria-hidden="true"></span>{/if}</span>{/if}
      <span class="label">{item.label}</span>
      {#if item.short}<span class="short" aria-hidden="true">{item.short}</span>{/if}
    </span>
    {#if item.hint && !item.inline}<span class="hint" class:pill={item.pill} aria-hidden="true">{#each item.hint.split(ERASE) as part, n (n)}{#if n % 2}<span class="erase">{part}</span>{:else}{part}{/if}{/each}</span>{/if}
    {#if item.checked && !item.inline}<Icon name="check" size={16} />{/if}
  </button>
{/snippet}

<!-- No native context menu over the app's own: the context-menu key can send one to the focused
     item after the app opened this menu (Chromium on Windows does on keyup). -->
<div bind:this={root} class="menu" class:wide={items.some((i) => i.inline !== undefined)} role="menu" tabindex="-1" onkeydown={onKeydown} oncontextmenu={(e) => e.preventDefault()}>
  {#if top}<div class="top" role="presentation">{@render top()}</div>{/if}
  {#each sections as section (section.key)}
    {@const name = section.header?.label ?? section.inline}
    {#if section.divided}<div class="gap" role="separator"></div>{/if}
    <div role={name && "group"} aria-label={name} class:line={section.inline} style:--cells={section.rows.length}>
      {#if section.header}<div class="header" role="presentation">{name}</div>{/if}
      {#each section.rows as i (items[i]!.id)}{@render row(items[i]!, i)}{/each}
    </div>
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
    /* One frame of 8 px all round (owner 2026-12-22: the last row sat on the edge): tiles, flags and a row's fill share it. */
    --corner: min(var(--radius-lg), calc(min(var(--radius-control), 1rem) + var(--space-2)));
    padding: var(--space-2);
    /* No lines in or around it (owner 2026-12-22), as `Popover`: groups are told apart by space; forced colours draw an edge. */
    border: 0;
    border-radius: var(--corner);
    background: var(--popover);
    color: var(--popover-foreground);
    box-shadow: var(--shadow-lg);
    outline: none;
  }

  @media (forced-colors: active) {
    .menu {
      border: 1px solid;
    }
  }
  .menu.wide {
    min-width: 16rem;
  }
  .gap {
    height: 0.625rem;
  }
  .header {
    padding: var(--space-2) var(--space-2) var(--space-1);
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
    padding: 0 var(--space-2);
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
    align-items: center;
    justify-content: center;
    width: 1rem;
    color: var(--muted-foreground);
  }
  /* The icons' 2 px stroke is heavy beside 13 px text. */
  .icon :global(svg) {
    stroke-width: 1.75;
  }
  .row:focus .icon,
  .danger .icon {
    color: inherit;
  }
  .icon.toned,
  .row:focus .icon.toned {
    color: var(--tone);
  }
  .top {
    padding: var(--space-2) var(--space-2) var(--space-3);
  }
  .dot {
    flex: none;
    width: 0.625rem;
    height: 0.625rem;
    border-radius: var(--radius-full);
    background: var(--tone);
  }
  /* A line of choices: equal cells, the label for assistive technology and the tooltip only. */
  .line {
    display: grid;
    grid-template-columns: repeat(var(--cells), 1fr);
    gap: 0.125rem;
  }
  .cell {
    position: relative;
    justify-content: center;
    padding: 0;
  }
  .cell .lead {
    flex: none;
  }
  .cell .label {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  .cell .dot {
    width: 0.875rem;
    height: 0.875rem;
  }
  /* The current choice: a flag is filled, its colour washed over the cell; a colour's dot is ringed. */
  .cell[aria-checked="true"]:not(:has(.dot)) {
    background: color-mix(in oklch, var(--tone, var(--muted-foreground)) 18%, transparent);
  }
  .cell[aria-checked="true"] .toned :global(svg) {
    fill: currentColor;
  }
  .cell[aria-checked="true"] .dot {
    outline: 1.5px solid var(--tone);
    outline-offset: 2px;
  }
  /* A bar of tiles: the icon over its few words, each tile on a faint ground of its own, with the same air between them
     as around them (the menu's padding). */
  .line:has(.tile) {
    gap: var(--space-2);
  }
  .tile {
    height: 3.75rem;
    /* Round controls would make a tile a circle cutting its words: no rounder than the menu's own corner inside its padding. */
    border-radius: min(var(--radius-control), calc(var(--corner) - var(--space-2)));
    background: color-mix(in oklch, var(--muted-foreground) 6%, transparent);
  }
  .tile:focus {
    background: color-mix(in oklch, var(--muted-foreground) 16%, transparent);
  }
  .tile .lead {
    flex-direction: column;
    gap: 0.4375rem;
  }
  .tile .icon,
  .tile .icon :global(svg) {
    width: 1.1875rem;
    height: 1.1875rem;
  }
  .short {
    font-size: var(--text-11);
    line-height: 1;
    white-space: nowrap;
  }
  /* One or two (a won't-do task's Reopen and Duplicate): as low as a row, the words beside the icon, or they would stand lost in
     their width; one alone is a row. */
  .line:not(:has(> :nth-child(3))) .tile {
    height: 2.25rem;
  }
  .line:not(:has(> :nth-child(3))) .tile .lead {
    flex-direction: row;
    gap: var(--space-2);
  }
  .line:not(:has(> :nth-child(3))) .short {
    font-size: var(--text-13);
  }
  .tile:only-child {
    justify-content: flex-start;
    padding: 0 var(--space-3);
  }
  @media (pointer: coarse) {
    .line:not(:has(> :nth-child(3))) .tile {
      height: 2.75rem;
    }
    .line:not(:has(.tile)) {
      grid-template-columns: repeat(4, 1fr);
    }
  }
  .hint {
    color: var(--muted-foreground);
    font-size: var(--text-12);
    letter-spacing: 0.06em;
    white-space: nowrap;
  }
  .erase {
    font-size: 1.3em;
    line-height: 1;
    letter-spacing: 0;
    vertical-align: -0.06em;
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
