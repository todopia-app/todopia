<script lang="ts">
  import { t, tc } from "../core/i18n";
  import { ListKind, type Goal } from "../core/pb/todopia/sync/v1/entities_pb";
  import type { Commands } from "../commands";
  import { HUES, hueOf } from "../model/list";
  import { listDisplayName } from "../model/list-name";
  import type { List } from "../sync";
  import { Icon, IconButton } from "../ui";
  import CommandMenu from "./CommandMenu.svelte";
  import { listInset } from "./tree-indent";

  // One list header of the sidebar tree (spec M2b §5.2): chevron, colour dot, name, open count. A list's cover
  // shows on its tasks' cards, never here (list covers spec §4.6, owner 2026-12-22); the menu sets it.
  // Every action goes through `commands`; the row holds only transient UI state (inline rename,
  // the open menu). A click on any list's name collapses / expands it (ADR 0039); rename is the menu's.
  let {
    list,
    depth,
    collapsed,
    openCount,
    inbox,
    zero = false,
    commands,
    goals = [],
    set,
  }: {
    list: List;
    depth: number;
    collapsed: boolean;
    openCount: number;
    inbox: boolean;
    /** Inbox zero (UX polish 2026-12-21): the Inbox has no open task, so a green check takes its count's place (named
     * "Inbox zero" for a screen reader and a tooltip); the sidebar passes it only for the Inbox, never in the backlog. */
    zero?: boolean;
    commands: Commands;
    /** The live goals in their order: the menu's Goal group (ADR 0076), none without goals. */
    goals?: readonly Goal[];
    /** The list set when this list is a member of one of ≥ 2 lists (ADR 0039): the menu is the set's. */
    set?: readonly string[];
  } = $props();

  const DIVIDER = { divider: true } as const;
  const hue = $derived(hueOf(list.color));
  /** The name shown (localization spec §6.6): the Inbox's in the UI language, any other list's as stored. */
  const name = $derived(listDisplayName(list, inbox || list.kind === ListKind.INBOX ? list.id : undefined));
  let editing = $state(false);
  let draft = $state("");
  let menu = $state<{ at?: { x: number; y: number }; anchor?: HTMLElement } | undefined>();
  let row = $state<HTMLDivElement>();
  let nameButton = $state<HTMLButtonElement>();
  let moreAnchor = $state<HTMLSpanElement>();

  /** Switches the name to an input (`list.startRename`); the Inbox cannot be renamed. */
  export function startEditing() {
    if (editing || inbox || list.kind === ListKind.INBOX) return;
    draft = list.name;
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

  // As `TaskRow`: `Enter` and blur commit, `Esc` cancels; the flag is cleared first, so the blur
  // that follows removing the input is not a second commit. An emptied or unchanged name is not a
  // rename (`list.rename` is unavailable) and the name reverts.
  function finish(commit: boolean) {
    if (!editing) return;
    editing = false;
    if (commit) commands.run("list.rename", { id: list.id, name: draft });
  }

  function onInputKeydown(e: KeyboardEvent) {
    if (e.isComposing) return;
    if (e.key === "Enter") {
      e.preventDefault();
      finish(true);
      queueMicrotask(() => nameButton?.focus());
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      finish(false);
      queueMicrotask(() => nameButton?.focus());
    }
  }

  // A plain click toggles; a modified click belongs to the selection (⌘ / Ctrl toggles, Shift ranges, ⌥ copies).
  function onNameClick(e: MouseEvent) {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    commands.run("sidebar.toggleCollapsed", { key: list.id });
  }

  function onContextmenu(e: MouseEvent) {
    if (editing) return; // the browser's menu (copy/paste) belongs to the input
    e.preventDefault();
    menu = { at: { x: e.clientX, y: e.clientY } };
  }

  // `Shift+F10` / the context-menu key: the menu opens under the row.
  function onKeydown(e: KeyboardEvent) {
    if (editing || e.isComposing) return;
    if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
      e.preventDefault();
      const r = row?.getBoundingClientRect();
      if (r) menu = { at: { x: r.left, y: r.bottom + 4 } };
    }
  }

  // The `⋯` button toggles the menu under itself (the menu's outside-press handler skips the anchor).
  function toggleMore() {
    menu = menu ? undefined : { anchor: moreAnchor?.querySelector("button") ?? undefined };
  }

  // In groups, as the task's menu, with Delete alone last; a list has no state and few quick actions, so no bar: its
  // edits do (with its one move: a group of one would be all hairlines), then the colour line and the goal. The Inbox has only its cover, colour and goal; "Remove cover" is dropped while there is none.
  const own = $derived([
    ...(inbox
      ? []
      : [
          { id: "list.startRename" as const, args: { id: list.id } },
          { id: "list.new" as const, args: { parentId: list.id } },
          { id: "list.pickParent" as const, args: { id: list.id } },
        ]),
    { id: "list.pickCover" as const, args: { id: list.id } },
    { id: "list.removeCover" as const, args: { id: list.id } },
    DIVIDER,
    ...HUES.map((h) => ({
      id: "list.setColor" as const,
      args: { id: list.id, color: h },
      dot: `var(--pop-${h}-ink)`,
      checked: h === hue,
      inline: t("Colour"),
    })),
    // The default goal of the list's tasks (ADR 0076): one radio per live goal, then None.
    ...(goals.length === 0
      ? []
      : [
          DIVIDER,
          { header: t("Goal") },
          ...goals.map((g) => ({
            id: "list.setGoal" as const,
            args: { id: list.id, goalId: g.id },
            label: g.title,
            dot: `var(--pop-${hueOf(g.color)}-ink)`,
            checked: g.id === list.goalId,
          })),
          { id: "list.setGoal" as const, args: { id: list.id, goalId: "" }, label: tc("goal", "None"), checked: !goals.some((g) => g.id === list.goalId) },
        ]),
    ...(inbox
      ? []
      : [DIVIDER, { id: "list.delete" as const, args: { id: list.id } }]),
  ]);
  // Hide the redundant colour dot when the list name already leads with an emoji (e.g. "👤 Personal").
  const leadingEmoji = $derived(/^\p{Extended_Pictographic}/u.test(list.name.trimStart()));
  // A member of a set of lists: the set's two actions only (ADR 0039; the others act on one list).
  const entries = $derived(
    set
      ? [
          { id: "list.pickParent" as const, args: { ids: set } },
          DIVIDER,
          { id: "list.delete" as const, args: { ids: set } },
        ]
      : own,
  );
</script>

<div
  bind:this={row}
  class="row"
  role="presentation"
  style:margin-left={listInset(depth)}
  data-drag-face
  style:--hue-ink="var(--pop-{hue}-ink)"
  style:--hue-surface="var(--pop-{hue}-surface)"
  oncontextmenu={onContextmenu}
  onkeydown={onKeydown}
>
  <button
    type="button"
    class="chevron"
    aria-expanded={!collapsed}
    aria-label={collapsed ? t("Expand {name}", { name }) : t("Collapse {name}", { name })}
    onclick={() => commands.run("sidebar.toggleCollapsed", { key: list.id })}
  >
    <Icon name={collapsed ? "chevron-right" : "chevron-down"} size={14} />
  </button>
  {#if !leadingEmoji}<span class="dot" aria-hidden="true"></span>{/if}
  {#if editing}
    <input
      class="edit"
      aria-label={t("List name")}
      bind:value={draft}
      use:focusInput
      onkeydown={onInputKeydown}
      onblur={() => finish(true)}
    />
  {:else}
    <button bind:this={nameButton} type="button" class="name" aria-expanded={!collapsed} data-list-name data-drag-handle onclick={onNameClick}>{name}</button>
  {/if}
  {#if openCount > 0}<span class="count">{openCount}<span class="sr-only"> {tc("count", "open")}</span></span>{:else if zero}<span class="count zero" title={t("Inbox zero")}><Icon name="check" size={12} /><span class="sr-only">{t("Inbox zero")}</span></span>{/if}
  <!-- UX polish 4: "+" adds a task at the top of the list (`task.new {group, top}`); on a fine pointer it
       takes the count's place while the row is hovered or focused. -->
  {#if !editing}
    <span class="add">
      <IconButton label={t("Add task at the top of {name}", { name })} onclick={() => commands.run("task.new", { group: { by: "list", listId: list.id }, top: true })}>
        <Icon name="plus" size={14} />
      </IconButton>
    </span>
  {/if}
  <span bind:this={moreAnchor} class="more">
    <IconButton label={t("More actions for {name}", { name })} onclick={toggleMore}>
      <Icon name="more-horizontal" />
    </IconButton>
  </span>
</div>

{#if menu}
  <CommandMenu {commands} at={menu.at} anchor={menu.anchor} {entries} onclose={() => (menu = undefined)} />
{/if}

<style>
  /* A fixed-height pill row (32px, 44px on a coarse pointer): windowed rendering needs one height,
     also while renaming. The name takes the slack and truncates; count and `⋯` never shrink. */
  .row {
    display: flex;
    align-items: center;
    gap: 0.375rem;
    box-sizing: border-box;
    height: 32px;
    /* The pill starts at the list's indent (`listInset`, the margin), the chevron a `--space-1` in. */
    padding: 0 var(--space-2) 0 var(--space-1);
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
    width: 1.125rem;
    height: 1.75rem;
    padding: 0;
    border: 0;
    border-radius: var(--radius-control);
    background: transparent;
    color: color-mix(in oklch, var(--muted-foreground) 46%, transparent);
    cursor: var(--cursor-hand);
    touch-action: manipulation;
  }
  @media (pointer: coarse) {
    .chevron {
      width: 2rem;
      height: 2.75rem;
    }
  }
  /* The hue's ink on a ring of its surface. */
  .dot {
    flex: none;
    width: 0.5rem;
    height: 0.5rem;
    margin: 0 0.0625rem;
    border-radius: var(--radius-full);
    background: var(--hue-ink);
    box-shadow: 0 0 0 0.125rem var(--hue-surface);
  }
  .name,
  .edit {
    flex: 1;
    min-width: 0;
    box-sizing: border-box;
    height: 1.75rem;
    padding: 0 0.125rem;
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
  /* iOS Safari zooms into inputs under 16px. */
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
  /* Inbox zero: the check in the "done" green, where the count stands (and gives way to `+` as the count does). */
  .row .count.zero {
    display: inline-flex;
    align-items: center;
    color: var(--pop-green-ink);
  }
  /* On the hovered or focused (--accent) row, --muted-foreground is 4.47:1 (light): use the first Loam token that passes. */
  .row:hover .count,
  :global(:where(html:not([data-input="pointer"]))) .row:focus-within .count,
  .row:hover .chevron,
  :global(:where(html:not([data-input="pointer"]))) .row:focus-within .chevron {
    color: var(--secondary-foreground);
  }
  .add {
    display: none;
    flex: none;
  }
  @media (hover: hover) and (pointer: fine) {
    /* The add button holding focus itself shows in every mode: a focused control is never hidden. */
    .row:hover .add,
    :global(:where(html:not([data-input="pointer"]))) .row:focus-within .add,
    .add:focus-within {
      display: inline-flex;
    }
    .row:hover .count,
    :global(:where(html:not([data-input="pointer"]))) .row:focus-within .count,
    .row:has(.add:focus-within) .count {
      display: none;
    }
  }
  @media (pointer: coarse) {
    .add {
      display: inline-flex;
    }
  }
  /* The menu is the context menu on a fine pointer; touch has no right-click: it gets the button. */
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
