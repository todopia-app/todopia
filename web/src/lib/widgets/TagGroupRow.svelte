<script lang="ts">
  import { t as tr, tc } from "../core/i18n";
  import type { Commands } from "../commands";
  import { HUES, hueOf } from "../model/list";
  import { tagGroupKey } from "../model/sidebar";
  import type { Tag } from "../sync";
  import { Icon, IconButton } from "../ui";
  import CommandMenu from "./CommandMenu.svelte";

  // A group header of the sidebar's Tag mode (spec M2c §6.6, ruling R6; the sidebar's `group` row
  // with `group.by = "tag"`): chevron, colour dot, name, open count. `tag: null` is "No tags",
  // which has no dot, no rename and no menu (a click on its name collapses it, like the Inbox).
  // As `ListRow`: a click on the name starts the inline rename (`Enter`/blur → `tag.rename`, `Esc`
  // cancels, an invalid, unchanged or taken name reverts); the menu (right-click, `Shift+F10` /
  // ContextMenu key, `⋯` on coarse pointers) is Rename, the "Colour" line of the 8
  // `tag.setColor` radios, then Delete alone last, as `ListRow`'s.
  let {
    tag,
    collapsed,
    openCount,
    commands,
  }: { tag: Tag | null; collapsed: boolean; openCount: number; commands: Commands } = $props();

  const name = $derived(tag?.name ?? tr("No tags"));
  const hue = $derived(tag ? hueOf(tag.color) : undefined);
  let editing = $state(false);
  let draft = $state("");
  let menu = $state<{ at?: { x: number; y: number }; anchor?: HTMLElement } | undefined>();
  let row = $state<HTMLDivElement>();
  let nameButton = $state<HTMLButtonElement>();
  let moreAnchor = $state<HTMLSpanElement>();

  /** Switches the name to an input (`tag.startRename`); a no-op for "No tags". */
  export function startEditing() {
    if (editing || !tag) return;
    draft = tag.name;
    editing = true;
  }

  /** Focuses the name button (a no-op while the name is being edited). */
  export function focusName() {
    nameButton?.focus();
  }

  function focusInput(input: HTMLInputElement) {
    input.focus();
    input.select();
  }

  function toggle() {
    commands.run("sidebar.toggleCollapsed", { key: tagGroupKey(tag?.id ?? null) });
  }

  // As `ListRow`: the flag is cleared first, so the blur that follows removing the input is not a
  // second commit; a refused rename (`tag.rename` unavailable) leaves the old name.
  function finish(commit: boolean) {
    if (!editing) return;
    editing = false;
    if (commit && tag) commands.run("tag.rename", { id: tag.id, name: draft });
  }

  function onInputKeydown(e: KeyboardEvent) {
    if (e.isComposing) return;
    if (e.key === "Enter" || e.key === "Escape") {
      e.preventDefault();
      if (e.key === "Escape") e.stopPropagation();
      finish(e.key === "Enter");
      queueMicrotask(() => nameButton?.focus());
    }
  }

  // Without access (billing spec §5.4) the rename field does not open: the paywall does.
  function onNameClick() {
    if (!tag) toggle();
    else if (commands.canEdit) startEditing();
    else commands.run("billing.open");
  }

  function onContextmenu(e: MouseEvent) {
    if (editing || !tag) return; // the browser's menu belongs to the input; "No tags" has none
    e.preventDefault();
    menu = { at: { x: e.clientX, y: e.clientY } };
  }

  function onKeydown(e: KeyboardEvent) {
    if (editing || !tag || e.isComposing) return;
    if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
      e.preventDefault();
      const r = row?.getBoundingClientRect();
      if (r) menu = { at: { x: r.left, y: r.bottom + 4 } };
    }
  }

  function toggleMore() {
    menu = menu ? undefined : { anchor: moreAnchor?.querySelector("button") ?? undefined };
  }

  const entries = $derived.by(() => {
    const t = tag;
    if (!t) return [];
    return [
      { id: "tag.startRename" as const, args: { id: t.id } },
      { divider: true } as const,
      ...HUES.map((h) => ({ id: "tag.setColor" as const, args: { id: t.id, color: h }, dot: `var(--pop-${h}-ink)`, checked: h === hue, inline: tr("Colour") })),
      { divider: true } as const,
      { id: "tag.delete" as const, args: { id: t.id } },
    ];
  });
</script>

<div
  bind:this={row}
  class="row"
  role="presentation"
  style:--hue-ink={hue ? `var(--pop-${hue}-ink)` : undefined}
  style:--hue-surface={hue ? `var(--pop-${hue}-surface)` : undefined}
  oncontextmenu={onContextmenu}
  onkeydown={onKeydown}
>
  <button
    type="button"
    class="chevron"
    aria-expanded={!collapsed}
    aria-label={collapsed ? tr("Expand {name}", { name }) : tr("Collapse {name}", { name })}
    onclick={toggle}
  >
    <Icon name={collapsed ? "chevron-right" : "chevron-down"} size={16} />
  </button>
  <span class="dot" class:none={!tag} aria-hidden="true"></span>
  {#if editing}
    <input class="edit" aria-label={tr("Tag name")} bind:value={draft} use:focusInput onkeydown={onInputKeydown} onblur={() => finish(true)} />
  {:else}
    <button bind:this={nameButton} type="button" class="name" class:toggles={!tag} aria-expanded={tag ? undefined : !collapsed} onclick={onNameClick}>{name}</button>
  {/if}
  {#if openCount > 0}<span class="count">{openCount}<span class="sr-only"> {tc("count", "open")}</span></span>{/if}
  {#if tag}
    <span bind:this={moreAnchor} class="more">
      <IconButton label={tr("More actions for {name}", { name })} onclick={toggleMore}>
        <Icon name="more-horizontal" />
      </IconButton>
    </span>
  {/if}
</div>

{#if menu}
  <CommandMenu {commands} at={menu.at} anchor={menu.anchor} {entries} onclose={() => (menu = undefined)} />
{/if}

<style>
  /* The same pill row as `ListRow` (32px, 44px on a coarse pointer; one height for windowing). */
  .row {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    box-sizing: border-box;
    height: 32px;
    padding-right: var(--space-2);
    padding-left: var(--space-1);
    border-radius: var(--radius-control);
    color: var(--foreground);
  }
  @media (pointer: coarse) {
    .row {
      height: 44px;
    }
  }
  /* Focus looks only while the keyboard drives (`data-input`, `ui/input-modality.ts`): a click or an `Esc`
     leaves none; a row being renamed keeps its tint. */
  .row:hover,
  .row:has(input:not([type="checkbox"]):focus),
  :global(:where(html:not([data-input="pointer"]))) .row:focus-within {
    background: var(--accent);
  }
  /* The row's highlight is the name's focus look: no ring inside it (owner 2026-12-21). */
  .name:focus-visible {
    outline: none;
  }
  .chevron {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex: none;
    width: 1.5rem;
    height: 1.75rem;
    padding: 0;
    border: 0;
    border-radius: var(--radius-control);
    background: transparent;
    color: var(--muted-foreground);
    cursor: var(--cursor-hand);
    touch-action: manipulation;
  }
  @media (pointer: coarse) {
    .chevron {
      width: 2rem;
      height: 2.75rem;
    }
  }
  .dot {
    flex: none;
    width: 0.625rem;
    height: 0.625rem;
    margin: 0 0.125rem;
    border-radius: var(--radius-full);
    background: var(--hue-ink);
    box-shadow: 0 0 0 0.1875rem var(--hue-surface);
  }
  /* "No tags": an empty ring keeps the names aligned. */
  .dot.none {
    box-sizing: border-box;
    border: 1px solid var(--muted-foreground);
    background: transparent;
    box-shadow: none;
  }
  .name,
  .edit {
    flex: 1;
    min-width: 0;
    box-sizing: border-box;
    height: 1.75rem;
    padding: 0 var(--space-1);
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    font-size: var(--text-13);
    font-weight: 500;
    letter-spacing: -0.006em;
    text-align: left;
  }
  .name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    cursor: text;
  }
  /* "No tags" is not renamable: a click collapses it. (Not `.fixed`: Tailwind's `position: fixed` utility.) */
  .name.toggles {
    cursor: var(--cursor-hand);
  }
  /* Always the focused field, inside the row's own highlight (`.row:has(input:focus)`): the row is the soft field
     (`ui/TextInput`'s look), the input adds no fill or ring of its own. */
  .edit {
    border-radius: var(--radius-control);
    outline: none;
    background: transparent;
    font-weight: 400;
  }
  @media (pointer: coarse) {
    .edit {
      font-size: var(--text-16);
    }
  }
  .count {
    flex: none;
    color: color-mix(in oklch, var(--muted-foreground) 52%, transparent);
    font-size: var(--text-12);
    font-variant-numeric: tabular-nums;
  }
  /* On the --accent row, --muted-foreground is 4.47:1 (light): the first Loam token that passes. */
  .row:hover .count,
  :global(:where(html:not([data-input="pointer"]))) .row:focus-within .count,
  .row:hover .chevron,
  :global(:where(html:not([data-input="pointer"]))) .row:focus-within .chevron {
    color: var(--secondary-foreground);
  }
  .more {
    display: none;
    flex: none;
  }
  @media (pointer: coarse) {
    .more {
      display: inline-flex;
    }
  }
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
</style>
