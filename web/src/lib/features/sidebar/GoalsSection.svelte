<script lang="ts">
  import { t } from "../../core/i18n";
  import type { Commands } from "../../commands";
  import { goalProgress, isBySteps, goalsInOrder } from "../../model/goal";
  import { hueOf } from "../../model/list";
  import { pinnedGoalIds } from "../../model/settings";
  import type { SyncEngine } from "../../sync";
  import { Icon, IconButton } from "../../ui";
  import type { DropZones } from "../../widgets";
  import type { GoalItem } from "./GoalRows.svelte";
  import { loadedGoalRows, loadGoalRows } from "./goal-rows-chunk";

  // The Goals section above the lists (goals spec §6.1): a ring in the goal's colour, the title and the percent per goal;
  // reached goals fold under "Reached" (collapsed, local state). A click opens the goal; the context menu, `Shift+F10` and
  // `⋯` hold Edit, Pin to top bar and Delete; a drag reorders (one `goal.reorder`). No goals: one quiet row "Add a goal".
  // It sits at the top of the tree's scroller and scrolls away with it (`Sidebar` offsets the rows by its height). Every
  // change is a command. The rows are
  // the lazy `GoalRows` chunk's (ADR 0070); until it lands their room is held, so nothing below moves when they appear.
  let {
    engine,
    commands,
    userId,
    activeGoalId,
    collapsed = false,
    synced = true,
    goalBar,
  }: {
    engine: SyncEngine;
    commands: Commands;
    userId?: string;
    /** The goal currently open in the main pane, highlighted in the list. */
    activeGoalId?: string;
    /** Folded to its header (the sidebar view's `collapsed` holds the key `goals`, so it persists like a list's fold). */
    collapsed?: boolean;
    /** The sidebar has its data (as the tree's "Syncing…" gate): before, no "Add a goal" row. */
    synced?: boolean;
    /** The top bar as a goal's drop zone, and who hears of a goal's drag (`GoalRows`, ADR 0090). */
    goalBar?: { zones: DropZones<{ id: string }>; ondrag: (id: string | undefined) => void };
  } = $props();

  const items = $derived(
    goalsInOrder(engine).map((g): GoalItem => {
      const { progress, current, of } = goalProgress(engine, g);
      const percent = Math.round(progress * 100);
      return { g, hue: hueOf(g.color), progress, percent, far: isBySteps(g) ? `${current} / ${of}` : `${percent}%` };
    }),
  );
  const open = $derived(items.filter((i) => i.progress < 1));
  const reached = $derived(items.filter((i) => i.progress >= 1));
  const pinned = $derived(pinnedGoalIds(userId === undefined ? undefined : engine.settingsOf(userId)));

  // The rows' chunk: taken at once when `app`'s idle preload has landed, else loaded once a goal shows. A failed load
  // says so with a Retry button, which asks again.
  let Rows = $state(loadedGoalRows()?.default);
  let failed = $state(false);
  const load = () => {
    failed = false;
    loadGoalRows().then(
      (m) => (Rows = m.default),
      () => (failed = true),
    );
  };
  $effect(() => {
    if (!Rows && !failed && !collapsed && items.length > 0) load();
  });
</script>

<section class="goals" class:collapsed aria-labelledby="goals-title">
  <header class="head">
    <h3 id="goals-title" class="heading">
      <button type="button" class="toggle" aria-expanded={!collapsed} onclick={() => commands.run("sidebar.toggleCollapsed", { key: "goals" })}>
        <span class="chev"><Icon name={collapsed ? "chevron-right" : "chevron-down"} size={14} /></span>{t("Goals")}
      </button>
    </h3>
    <IconButton label={t("New goal")} onclick={() => commands.run("goal.new")}><Icon name="plus" size={14} /></IconButton>
  </header>
  {#if !collapsed}
    {#if items.length > 0}
      {#if Rows}
        <Rows {engine} {commands} {open} {reached} {pinned} {activeGoalId} {goalBar} />
      {:else if failed}
        <button type="button" class="quiet empty" onclick={load}>{t("Goals could not load · Retry")}</button>
      {:else}
        <!-- The rows' room while their chunk loads: one slot per open goal (as tall as a row) and one for "Reached". -->
        <div class="slots" aria-hidden="true">
          {#each open as it (it.g.id)}<div class="slot"></div>{/each}
        </div>
        {#if reached.length > 0}<div class="slot fold-slot" aria-hidden="true"></div>{/if}
      {/if}
    {/if}
    {#if synced}
      <button type="button" class="quiet" class:empty={items.length === 0} onclick={() => commands.run("goal.new")}><Icon name="plus" size={14} />{t("Add a goal")}</button>
    {/if}
  {/if}
</section>

<style>
  /* Inside the tree's scroller, on its inline padding as the lists' rows. When expanded, the 32 px quiet "+ Add a goal"
     row acts as the natural breathing divider before the lists (matching AddTaskRow). */
  .goals.collapsed {
    margin-bottom: var(--space-1);
  }
  /* A list row's pill (ListRow): the chevron in the tree's chevron column, the whole row tinted on hover. */
  .head {
    display: flex;
    align-items: center;
    gap: 0.375rem;
    box-sizing: border-box;
    height: 32px;
    padding: 0 var(--space-2) 0 var(--space-1);
    border-radius: var(--radius-control);
  }
  @media (hover: hover) and (pointer: fine) {
    .head:hover {
      background: var(--accent);
    }
    .head:hover .toggle {
      color: var(--secondary-foreground);
    }
  }
  :global(:where(html:not([data-input="pointer"]))) .head:focus-within {
    background: var(--accent);
  }
  .heading {
    flex: 1;
    min-width: 0;
    height: 100%;
    margin: 0;
    font-size: var(--text-13);
    font-weight: 500;
    letter-spacing: -0.006em;
  }
  .toggle {
    display: flex;
    align-items: center;
    gap: 0.375rem;
    width: 100%;
    height: 100%;
    padding: 0;
    border: 0;
    background: transparent;
    color: color-mix(in oklch, var(--muted-foreground) 78%, transparent);
    font: inherit;
    text-align: left;
    cursor: var(--cursor-hand);
  }
  :global(:where(html:not([data-input="pointer"]))) .head:focus-within .toggle {
    color: var(--secondary-foreground);
  }
  /* ListRow's chevron box. */
  .chev {
    display: inline-flex;
    flex: none;
    justify-content: center;
    width: 1.125rem;
    color: color-mix(in oklch, var(--muted-foreground) 46%, transparent);
  }
  /* As the rows' box: a slot is a row's height. */
  .slot {
    height: 32px;
  }
  /* The "Reached" fold's air above it (GoalRows). */
  .fold-slot {
    margin-top: var(--space-1);
  }
  /* As a list's "Add task" row (AddTaskRow; owner, 2026-12-15: full width, it read apart from the tasks below): muted,
     a plus where a list's task's checkbox starts (widgets/tree-indent `taskIndent(2)`, the sidebar's `--tree-task-base`),
     its pill a `--space-4` before it (`taskInset(2)`), the sidebar's hover tint on a fine pointer. */
  /* As a list's "Add task" (`AddTaskRow`, owner 2026-12-21): the same pill (it starts 12 px before the plus), the
     Inbox's neutral ink, its 12% wash on hover. */
  .quiet {
    --inset: calc(var(--tree-task-base, 34px) - var(--space-3));
    display: flex;
    align-items: center;
    gap: var(--space-2);
    box-sizing: border-box;
    width: calc(100% - var(--inset));
    height: 32px;
    margin-left: var(--inset);
    padding: 0 var(--space-2) 0 var(--space-3);
    border: 0;
    border-radius: var(--radius-control);
    background: transparent;
    color: var(--pop-neutral-ink);
    font: inherit;
    font-size: var(--text-12);
    font-weight: var(--weight-title);
    text-align: left;
    cursor: var(--cursor-hand);
    opacity: 0;
  }
  .quiet :global(svg) {
    stroke-width: 2.5;
  }
  .quiet:hover,
  .quiet:focus,
  .quiet.empty {
    opacity: 1;
  }
  @media (hover: hover) and (pointer: fine) {
    .quiet:hover {
      background: color-mix(in oklch, var(--pop-neutral-ink) 12%, transparent);
    }
  }
  @media (pointer: coarse) {
    .head,
    .slot,
    .quiet {
      height: 44px;
    }
    .quiet {
      opacity: 1;
    }
    .chev {
      width: 2rem;
    }
  }
</style>
