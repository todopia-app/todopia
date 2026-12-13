<script lang="ts">
  import { onDestroy } from "svelte";
  import type { Commands } from "../../commands";
  import type { Goal } from "../../core/pb/todopia/sync/v1/entities_pb";
  import { goalProgress, goalsInOrder } from "../../model/goal";
  import { hueOf } from "../../model/list";
  import { keyForDrop } from "../../model/order";
  import type { SyncEngine } from "../../sync";
  import { Icon, IconButton } from "../../ui";
  import { CommandMenu, DragGhost, GoalRing, createDrag } from "../../widgets";
  
  // The Goals section above the lists (goals spec §6.1): a ring in the goal's colour, the title and the percent per goal;
  // reached goals fold under "Reached" (collapsed, local state). A click opens the goal; the context menu, `Shift+F10` and
  // `⋯` hold Edit, Pin to top bar and Delete; a drag reorders (one `goal.reorder`). No goals: one quiet row "Add a goal".
  // It sits outside the tree's scroller, so the tree's windowing is untouched. Every change is a command.
  let {
    engine,
    commands,
    userId,
    collapsed = false,
    synced = true,
  }: {
    engine: SyncEngine;
    commands: Commands;
    userId?: string;
    /** Folded to its header (the sidebar view's `collapsed` holds the key `goals`, so it persists like a list's fold). */
    collapsed?: boolean;
    /** The sidebar has its data (as the tree's "Syncing…" gate): before, no "Add a goal" row. */
    synced?: boolean;
  } = $props();

  const items = $derived(
    goalsInOrder(engine).map((g) => {
      const { progress } = goalProgress(engine, g);
      return { g, hue: hueOf(g.color), progress, percent: Math.round(progress * 100) };
    }),
  );
  type Item = (typeof items)[number];
  const open = $derived(items.filter((i) => i.progress < 1));
  const reached = $derived(items.filter((i) => i.progress >= 1));
  const pinned = $derived(userId === undefined ? "" : (engine.settingsOf(userId)?.pinnedGoalId ?? ""));

  let foldOpen = $state(false);
  let menu = $state<{ id: string; at?: { x: number; y: number }; anchor?: HTMLElement } | undefined>();

  const entries = (g: Goal) => [
    { id: "goal.editDialog" as const, args: { id: g.id } },
    pinned === g.id ? { id: "goal.pin" as const, args: { id: "" }, label: "Unpin from top bar" } : { id: "goal.pin" as const, args: { id: g.id }, label: "Pin to top bar" },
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
  const ghost = $derived(drag.active === undefined ? undefined : items.find((i) => i.g.id === drag.active?.id));
</script>

{#snippet row(it: Item, draggable: boolean)}
  <!-- The row is the context menu's and the drag's surface; its button is the control. -->
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <div
    class="row"
    role="listitem"
    data-goal-id={it.g.id}
    data-progress={it.percent}
    use:drag.source={{ item: { id: it.g.id }, enabled: draggable && commands.canEdit }}
    class:lifted={drag.active?.id === it.g.id}
    oncontextmenu={(e) => onContextmenu(e, it.g.id)}
    onkeydown={(e) => onKeydown(e, it.g.id)}
  >
    <button type="button" class="open" data-drag-handle onclick={() => commands.run("goal.open", { id: it.g.id })}>
      <GoalRing progress={it.progress} color={it.hue} size={18} />
      <span class="title">{it.g.title}</span>
      <span class="percent">{it.percent}%</span>
    </button>
    <span class="more">
      <IconButton label={`More actions for ${it.g.title}`} onclick={() => toggleMore(it.g.id)}><Icon name="more-horizontal" /></IconButton>
    </span>
  </div>
{/snippet}

<section bind:this={root} class="goals" aria-labelledby="goals-title">
  <header class="head">
    <h3 id="goals-title" class="heading">
      <button type="button" class="toggle" aria-expanded={!collapsed} onclick={() => commands.run("sidebar.toggleCollapsed", { key: "goals" })}>
        <Icon name={collapsed ? "chevron-right" : "chevron-down"} size={16} />Goals
      </button>
    </h3>
    <IconButton label="New goal" onclick={() => commands.run("goal.new")}><Icon name="plus" /></IconButton>
  </header>
  {#if collapsed}
    <!-- Folded to its header. -->
  {:else if items.length === 0}
    {#if synced}<button type="button" class="empty" onclick={() => commands.run("goal.new")}>Add a goal</button>{/if}
  {:else}
    {#if open.length > 0}
      <div bind:this={box} class="rows" role="list" aria-label="Goals">
        {#each open as it (it.g.id)}{@render row(it, true)}{/each}
        {#if lineAt !== undefined}<div class="line" style:top="{lineAt * rowHeight()}px" aria-hidden="true"></div>{/if}
      </div>
    {/if}
    {#if reached.length > 0}
      <button type="button" class="fold" aria-expanded={foldOpen} onclick={() => (foldOpen = !foldOpen)}>
        <Icon name={foldOpen ? "chevron-down" : "chevron-right"} size={16} />
        <span>Reached</span>
        <span class="percent">{reached.length}</span>
      </button>
      {#if foldOpen}
        <div class="reached" role="list" aria-label="Reached goals">
          {#each reached as it (it.g.id)}{@render row(it, false)}{/each}
        </div>
      {/if}
    {/if}
  {/if}
</section>

{#if menu}
  {@const g = engine.goals.get(menu.id)}
  {#if g}<CommandMenu {commands} at={menu.at} anchor={menu.anchor} entries={entries(g)} onclose={() => (menu = undefined)} />{/if}
{/if}
<DragGhost {drag}>
  <div inert>
    {#if ghost}<div class="row"><span class="open"><GoalRing progress={ghost.progress} color={ghost.hue} size={18} /><span class="title">{ghost.g.title}</span><span class="percent">{ghost.percent}%</span></span></div>{/if}
  </div>
</DragGhost>

<style>
  .goals {
    flex: none;
    margin-bottom: var(--space-2);
  }
  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0 var(--space-1) 0 var(--space-2);
  }
  .heading {
    margin: 0;
    font-size: var(--text-15);
    font-weight: 600;
  }
  .toggle {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    height: 1.75rem;
    padding: 0 var(--space-1);
    border: 0;
    border-radius: var(--radius-control);
    background: transparent;
    color: var(--muted-foreground);
    font: inherit;
    cursor: var(--cursor-hand);
  }
  .toggle:hover {
    background: var(--accent);
    color: var(--secondary-foreground);
  }
  /* A scroller of its own once the goals outgrow their share, so the tree below keeps its room. */
  .rows {
    position: relative;
    max-height: 40vh;
    overflow-y: auto;
  }
  .row {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    box-sizing: border-box;
    height: 32px;
    padding: 0 var(--space-2) 0 var(--space-3);
    border-radius: var(--radius-control);
  }
  @media (pointer: coarse) {
    .row {
      height: 44px;
    }
  }
  .row:hover,
  :global(:where(html:not([data-input="pointer"]))) .row:focus-within {
    background: var(--accent);
  }
  .lifted {
    opacity: 0.4;
  }
  .open {
    display: flex;
    flex: 1;
    align-items: center;
    gap: var(--space-2);
    min-width: 0;
    height: 100%;
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--foreground);
    font: inherit;
    font-size: var(--text-15);
    font-weight: 500;
    text-align: left;
    cursor: var(--cursor-hand);
  }
  .title {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .percent {
    flex: none;
    color: var(--muted-foreground);
    font-size: var(--text-15);
    font-variant-numeric: tabular-nums;
  }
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
  .empty,
  .fold {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    box-sizing: border-box;
    width: 100%;
    height: 32px;
    padding: 0 var(--space-3);
    border: 0;
    border-radius: var(--radius-control);
    background: transparent;
    color: var(--muted-foreground);
    font: inherit;
    font-size: var(--text-15);
    text-align: left;
    cursor: var(--cursor-hand);
  }
  .fold {
    padding-left: var(--space-2);
  }
  .fold .percent {
    margin-inline-start: auto;
  }
  .empty:hover,
  .fold:hover {
    background: var(--accent);
    color: var(--secondary-foreground);
  }
  @media (pointer: coarse) {
    .empty,
    .fold {
      height: 44px;
    }
  }
</style>
