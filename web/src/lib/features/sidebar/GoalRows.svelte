<script lang="ts" module>
  import type { Goal } from "../../core/pb/todopia/sync/v1/entities_pb";
  import type { Hue } from "../../model/list";

  /** One goal as the section shows it: the row's ring colour, its progress (0..1), the percent and how far it is in words. */
  export type GoalItem = { g: Goal; hue: Hue; progress: number; percent: number; /** "40%"; by steps "2 / 5". */ far: string };
</script>

<script lang="ts">
  import { onDestroy } from "svelte";
  import { t as tr } from "../../core/i18n";
  import type { Commands } from "../../commands";
  import { keyForDrop } from "../../model/order";
  import type { SyncEngine } from "../../sync";
  import { Icon, IconButton } from "../../ui";
  import { CommandMenu, DragGhost, GoalRing, createDrag, type DropZones } from "../../widgets";

  // The Goals section's rows (goals spec §6.1), a lazy chunk (`goal-rows-chunk.ts`: room in the shell budget, ADR 0070):
  // the open goals' rows, the "Reached" fold, the row menu and the reorder drag. `GoalsSection` keeps the header and
  // the "Add a goal" row and holds the rows' room until this lands.
  let {
    engine,
    commands,
    open,
    reached,
    pinned,
    activeGoalId,
    goalBar,
  }: {
    engine: SyncEngine;
    commands: Commands;
    open: GoalItem[];
    reached: GoalItem[];
    /** The ids of the goals in the top bar. */
    pinned: readonly string[];
    activeGoalId?: string;
    /** The top bar, where a goal can be dropped too (ADR 0090), and who hears which goal a drag carries (none = undefined). */
    goalBar?: { zones: DropZones<{ id: string }>; ondrag: (id: string | undefined) => void };
  } = $props();
  let foldOpen = $state(false);
  let menu = $state<{ id: string; at?: { x: number; y: number }; anchor?: HTMLElement } | undefined>();

  const entries = (g: Goal) => [
    { id: "goal.editDialog" as const, args: { id: g.id } },
    pinned.includes(g.id) ? { id: "goal.unpin" as const, args: { id: g.id }, label: tr("Unpin from top bar") } : { id: "goal.pin" as const, args: { id: g.id }, label: tr("Pin to top bar") },
    { divider: true } as const,
    { id: "goal.delete" as const, args: { id: g.id } },
  ];

  function onContextmenu(e: MouseEvent, id: string) {
    e.preventDefault();
    menu = { id, at: { x: e.clientX, y: e.clientY } };
  }
  function onKeydown(e: KeyboardEvent, id: string) {
    if (e.isComposing || !(e.key === "ContextMenu" || (e.shiftKey && e.key === "F10"))) return;
    e.preventDefault();
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    menu = { id, at: { x: r.left, y: r.bottom + 4 } };
  }
  let root = $state<HTMLElement>();
  function toggleMore(id: string) {
    const anchor = root?.querySelector<HTMLElement>(`[data-goal-id="${CSS.escape(id)}"] .more button`) ?? undefined;
    menu = menu?.id === id ? undefined : { id, anchor };
  }

  // Reordering: the rows of the open goals are the drag's scroller, each one row tall; the line shows where the goal lands.
  let box = $state<HTMLElement>();
  const rowHeight = () => box?.firstElementChild?.getBoundingClientRect().height || 32;
  const drag = createDrag<{ id: string }, { kind: "goal-move"; index: number } | { kind: "none" }>({
    scroller: () => box,
    get zones() {
      return goalBar?.zones;
    },
    resolve: (item, y) => {
      const at = open.findIndex((i) => i.g.id === item.id);
      const index = Math.max(0, Math.min(open.length, Math.round(y / rowHeight())));
      // Dropped where it already is (above or below itself), or outside the rows: no target.
      if (at < 0 || y < 0 || y > (box?.scrollHeight ?? 0) || index === at || index === at + 1) return { target: { kind: "none" }, indicator: { kind: "none" } };
      return { target: { kind: "goal-move", index: index > at ? index - 1 : index }, indicator: { kind: "line", beforeRow: index, depth: 0 } };
    },
    drop: (item, t) => {
      if (t.kind !== "goal-move") return;
      const keys = keyForDrop(open.map((i) => ({ id: i.g.id, sortKey: i.g.sortKey })), item.id, t.index);
      // A rebalance (equal or over-long keys, ADR 0006) renumbers the neighbours in the same run: one undo step.
      commands.run("goal.reorder", keys.kind === "rebalance" ? { id: item.id, sortKey: keys.sortKey, changed: keys.changed } : { id: item.id, sortKey: keys.sortKey });
    },
  });
  const lineAt = $derived(drag.indicator.kind === "line" ? drag.indicator.beforeRow : undefined);
  onDestroy(drag.dispose);
  $effect(() => {
    goalBar?.ondrag(drag.active?.id);
    return () => goalBar?.ondrag(undefined);
  });
  const ghost = $derived(drag.active === undefined ? undefined : [...open, ...reached].find((i) => i.g.id === drag.active?.id));
</script>

{#snippet row(it: GoalItem, draggable: boolean)}
  <!-- The row is the context menu's and the drag's surface; its button is the control. -->
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <div
    class="row"
    class:active={activeGoalId === it.g.id}
    role="listitem"
    data-goal-id={it.g.id}
    data-progress={it.percent}
    use:drag.source={{ item: { id: it.g.id }, enabled: draggable && commands.canEdit }}
    class:lifted={drag.active?.id === it.g.id}
    oncontextmenu={(e) => onContextmenu(e, it.g.id)}
    onkeydown={(e) => onKeydown(e, it.g.id)}
  >
    <button type="button" class="open" data-drag-handle aria-current={activeGoalId === it.g.id ? "page" : undefined} onclick={() => commands.run("goal.open", { id: it.g.id })}>
      <GoalRing progress={it.progress} color={it.hue} size={14} />
      <span class="title">{it.g.title}</span>
      <span class="percent">{it.far}</span>
    </button>
    <span class="more">
      <IconButton label={tr("More actions for {name}", { name: it.g.title })} onclick={() => toggleMore(it.g.id)}><Icon name="more-horizontal" /></IconButton>
    </span>
  </div>
{/snippet}

<div bind:this={root}>
  {#if open.length > 0}
    <div bind:this={box} class="rows" role="list" aria-label={tr("Goals")}>
      {#each open as it (it.g.id)}{@render row(it, true)}{/each}
      {#if lineAt !== undefined}<div class="line" style:top="{lineAt * rowHeight()}px" aria-hidden="true"></div>{/if}
    </div>
  {/if}
  {#if reached.length > 0}
    <button type="button" class="fold" aria-expanded={foldOpen} onclick={() => (foldOpen = !foldOpen)}>
      <span class="chev"><Icon name={foldOpen ? "chevron-down" : "chevron-right"} size={14} /></span>
      <span class="label">{tr("Reached")}</span>
      <span class="percent">{reached.length}</span>
    </button>
    {#if foldOpen}
      <div class="reached" role="list" aria-label={tr("Reached goals")}>
        {#each reached as it (it.g.id)}{@render row(it, false)}{/each}
      </div>
    {/if}
  {/if}
</div>

{#if menu}
  {@const g = engine.goals.get(menu.id)}
  {#if g}<CommandMenu {commands} at={menu.at} anchor={menu.anchor} entries={entries(g)} onclose={() => (menu = undefined)} />{/if}
{/if}
<!-- Over the top bar the bar shows the goal in its place, so the row in the hand hides. -->
{#if !drag.zoneGhost}
  <DragGhost {drag}>
    <div inert>
      {#if ghost}<div class="row"><span class="open"><GoalRing progress={ghost.progress} color={ghost.hue} size={18} /><span class="title">{ghost.g.title}</span><span class="percent">{ghost.far}</span></span></div>{/if}
    </div>
  </DragGhost>
{/if}

<style>
  /* No scroller of its own: the goals scroll with the tree (`Sidebar`'s `.list`). */
  .rows {
    position: relative;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 0.375rem;
    box-sizing: border-box;
    height: 32px;
    /* A goal is a child of the Goals section, as a task is of its list (owner 2026-12-15): the ring where a list's
       task's checkbox starts (`--tree-task-base`), the row's pill a `--space-4` before it, as "Add a goal" below. */
    --row-inset: calc(var(--tree-task-base, 34px) - var(--space-4));
    width: calc(100% - var(--row-inset));
    margin-inline-start: var(--row-inset);
    padding: 0 var(--space-2) 0 calc(var(--space-4) + 0.125rem);
    border-radius: var(--radius-control);
  }
  /* The list tree's columns (ListRow): `--lead` is where the colour dot's box starts past the chevron column; a fold
     nested in the section takes the tree's subgroup shape (a task with subtasks): its chevron in that column, its label
     where a list's name starts, its rows' rings under the label. */
  .row,
  .fold {
    --chev: 1.125rem;
    /* Where a goal's ring box starts: a list's task's checkbox column (the rows are the section's children). */
    --lead: calc(var(--tree-task-base, 34px) + 0.125rem);
  }
  @media (pointer: coarse) {
    .row {
      height: 44px;
    }
    .row,
    .fold {
      --chev: 2rem;
    }
  }
  .row.active,
  .row:hover,
  :global(:where(html:not([data-input="pointer"]))) .row:focus-within {
    background: var(--accent);
  }
  /* The ring, 4 px wider than the colour dot's box, centred on it. */
  .open :global(.goal-ring) {
    flex: none;
    margin: 0 -0.125rem;
  }
  .lifted {
    opacity: 0.4;
  }
  .open {
    display: flex;
    flex: 1;
    align-items: center;
    gap: 0.375rem;
    min-width: 0;
    height: 100%;
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--foreground);
    font: inherit;
    font-size: var(--text-13);
    font-weight: 500;
    letter-spacing: -0.006em;
    text-align: left;
    cursor: var(--cursor-hand);
  }
  .title {
    flex: 1;
    padding: 0 0.125rem;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .percent {
    flex: none;
    color: color-mix(in oklch, var(--muted-foreground) 52%, transparent);
    font-size: var(--text-12);
    font-weight: 400;
    font-variant-numeric: tabular-nums;
  }
  .row.active .percent,
  .row:hover .percent,
  :global(:where(html:not([data-input="pointer"]))) .row:focus-within .percent {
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
  .line {
    position: absolute;
    right: 0;
    left: 0;
    height: 2px;
    margin-top: -1px;
    border-radius: var(--radius-full);
    background: var(--ring);
    pointer-events: none;
  }
  .fold {
    display: flex;
    align-items: center;
    gap: 0.375rem;
    box-sizing: border-box;
    width: 100%;
    height: 32px;
    padding: 0 var(--space-2) 0 var(--lead);
    border: 0;
    border-radius: var(--radius-control);
    background: transparent;
    color: var(--muted-foreground);
    font: inherit;
    font-size: var(--text-13);
    text-align: left;
    cursor: var(--cursor-hand);
  }
  /* Nested, the pills start inset as the tree's (`taskInset`): the fold's a `--space-3` before its chevron glyph (2 px
     wider than the dot's box), a reached row's a `--space-4` before its ring (2 px wider than it, see below), whose
     edge sits under the fold's label. */
  .fold {
    --inset: calc(var(--lead) - 0.125rem - var(--space-3));
    width: calc(100% - var(--inset));
    margin-inline-start: var(--inset);
    /* A little air between the open goals and the fold (owner, 2026-12-14). */
    margin-top: var(--space-1);
    padding-inline-start: calc(var(--space-3) + 0.125rem);
  }
  .reached .row {
    width: auto;
    margin-inline-start: calc(var(--lead) + 0.625rem + 0.375rem + 0.125rem - var(--space-4));
    padding-inline-start: calc(var(--space-4) + 0.125rem);
  }
  .fold .percent {
    margin-inline-start: auto;
  }
  .fold:hover {
    background: var(--accent);
    color: var(--secondary-foreground);
  }
  /* The colour dot's box (0.625rem); the 14 px glyph is centred on it. */
  .chev {
    display: inline-flex;
    flex: none;
    justify-content: center;
    width: 0.625rem;
  }
  .fold .label {
    padding: 0 0.125rem;
  }
  @media (pointer: coarse) {
    .fold {
      height: 44px;
    }
  }
</style>
