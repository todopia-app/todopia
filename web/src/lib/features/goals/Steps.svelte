<script lang="ts">
  import { onDestroy, tick, untrack } from "svelte";
  import type { Commands } from "../../commands";
  import type { Task } from "../../core/pb/todopia/sync/v1/entities_pb";
  import type { DragItem, DropIndicator } from "../../model/drop";
  import { isClosed } from "../../model/task";
  import { inboxId } from "../../model/tasks";
  import { hueOf } from "../../model/list";
  import type { Search } from "../../search";
  import type { SyncEngine } from "../../sync";
  import { Icon } from "../../ui";
  import { DragGhost, createDrag, type DropZones } from "../../widgets";
  import TaskRow from "../../widgets/TaskRow.svelte";
  import { linkable, stepsOf } from "./page";

  // The goal's steps (goals spec §6.2; the simple page, owner 2026-12-15: no week count): the open steps by date (unscheduled last), then those done in the last 7 days; each a `TaskRow`
  // (its checkbox completes, a click opens the editor, which anchors to the row's `data-task-id`). "+ Add a step"
  // opens a field: each `Enter` creates a task in the Inbox linked to the goal (`task.create {goalId}`); `Esc` or
  // leaving it empty closes it. While it holds text the app's search (`search`, the ⌘F index) offers up to 6 open tasks
  // not yet steps of this goal (`linkable`) under it, a combobox's listbox: ↓ / ↑ pick one, `Enter` or a click links it
  // (`task.setGoal`, one undo step) instead of creating; with none picked `Enter` creates as before. Drag (owner
  // 2026-12-14, through the app's drop `zones`): a task (or a selected set) dragged from the sidebar onto the panel
  // becomes a step (`task.setGoal`); an open step dragged from here onto the sidebar's list moves there and leaves the
  // goal (`offGoal`: the sidebar's `task.unlinkGoalTo`, as a calendar task dropped there loses its date). Within the
  // rows an open step drags to a new place among the open steps, a line showing where (`task.orderStep`, one undo step;
  // the first reorder keys the steps above the drop, ADR 0069); a done step stays where it is.
  let {
    engine,
    commands,
    goalId,
    today,
    zone,
    search,
    zones,
    highlightedId,
    onhover,
  }: {
    engine: SyncEngine;
    commands: Commands;
    goalId: string;
    /** Today's epoch day. */
    today: number;
    zone: string;
    /** The app's task search: what the field offers to link. Absent, the field only creates. */
    search?: Search;
    /** The app's drop zones: the sidebar's drags land here, and this panel's steps on the sidebar. */
    zones?: DropZones<DragItem>;
    /** The step the road's stones point at (hover): its row is tinted. */
    highlightedId?: string;
    /** A row's hover, so the road can light its stone. */
    onhover?: (id: string | undefined) => void;
  } = $props();

  const steps = $derived(stepsOf(engine.tasks.values(), goalId, today, zone));
  const rows: Task[] = $derived([...steps.open, ...steps.done]);

  // The panel takes a sidebar drag of tasks that are not this goal's steps (a selected set: those of its members).
  let panel = $state<HTMLElement>();
  let taking = $state(false);
  const takes = (item: DragItem): string[] => {
    if (item.kind !== "task" || item.offGoal === true) return [];
    const ids = item.group === undefined ? [item.id] : item.group.map((m) => m.id);
    return [...new Set(ids)].filter((id) => {
      const t = engine.tasks.get(id);
      return t !== undefined && linkable(t, goalId);
    });
  };
  $effect(() => {
    const z = zones;
    if (z === undefined) return;
    return z.register({
      ghost: "source",
      element: () => panel,
      accepts: (item) => item.kind === "task",
      over: (item) => {
        taking = takes(item).length > 0;
        return { allowed: taking };
      },
      leave: () => (taking = false),
      drop: (item) => {
        taking = false;
        const taskIds = takes(item);
        if (taskIds.length > 0) commands.run("task.setGoal", { taskIds, goalId });
      },
    });
  });

  // An open step drags to a new place among the open steps, or out onto the sidebar (whose zone takes it).
  type StepTarget = { kind: "none" } | { kind: "step"; after: string | null };
  const NO_ORDER = { target: { kind: "none" }, indicator: { kind: "none" } } as const;
  let rowsEl = $state<HTMLElement>();
  const rowEls = () => [...(rowsEl?.querySelectorAll<HTMLElement>(":scope > .row") ?? [])];
  /** The open step's new place for the pointer at `y` (px from the rows' top): before the first open row whose middle is
   *  below it, else after the last; none where it already is, for a copy, and for anything but an open step. */
  function resolveOrder(item: DragItem, y: number, copy: boolean): { target: StepTarget; indicator: DropIndicator } {
    const open = steps.open;
    const from = item.kind === "task" && !copy ? open.findIndex((t) => t.id === item.id) : -1;
    if (from < 0) return NO_ORDER;
    const els = rowEls();
    let at = open.findIndex((_, i) => els[i] !== undefined && y < els[i]!.offsetTop + els[i]!.offsetHeight / 2);
    if (at < 0) at = open.length;
    if (at === from || at === from + 1) return NO_ORDER;
    return { target: { kind: "step", after: at === 0 ? null : open[at - 1]!.id }, indicator: { kind: "line", beforeRow: at, depth: 0 } };
  }
  const drag = createDrag<DragItem, StepTarget>({
    zones: untrack(() => zones),
    scroller: () => rowsEl,
    resolve: resolveOrder,
    drop: (item, t) => {
      if (t.kind === "step") commands.run("task.orderStep", { id: item.id, goalId, after: t.after });
    },
    copies: (item) => item.kind === "task",
  });
  /** The drop line's top in the rows (px): the top of open row `i`, or the bottom of the last open one. */
  const lineTop = $derived.by(() => {
    const ind = drag.indicator;
    if (ind.kind !== "line") return undefined;
    const els = rowEls();
    const at = els[ind.beforeRow];
    const last = els[steps.open.length - 1];
    return ind.beforeRow < steps.open.length && at !== undefined ? at.offsetTop : last === undefined ? undefined : last.offsetTop + last.offsetHeight;
  });
  onDestroy(drag.dispose);
  const dragged = $derived(drag.active?.kind === "task" ? rows.find((t) => t.id === drag.active?.id) : undefined);
  $effect(() => {
    if (drag.active !== undefined && dragged === undefined) drag.cancel();
  });

  let adding = $state(false);
  let title = $state("");
  let field = $state<HTMLInputElement>();

  // The tasks the field offers to link: the search's open hits for its text, best first, as the store holds them now
  // (a hit linked meanwhile, closed or deleted drops out). A later answer replaces an earlier one; a stale one is dropped.
  const uid = $props.id();
  const MAX_LINKS = 6;
  let hitIds = $state<string[]>([]);
  let active = $state(-1);
  let asked = 0;
  $effect(() => {
    const text = title.trim();
    const s = search;
    const mine = ++asked;
    active = -1;
    if (!adding || text === "" || s === undefined) {
      hitIds = [];
      return;
    }
    void s.query({ text }, { open: MAX_LINKS * 2, done: 0 }).then((r) => {
      if (mine === asked) hitIds = r.open.map((h) => h.id);
    });
  });
  const options = $derived(
    hitIds
      .map((id) => engine.tasks.get(id))
      .filter((t): t is Task => t !== undefined && linkable(t, goalId))
      .slice(0, MAX_LINKS),
  );
  const listOf = (t: Task) => engine.lists.get(t.listId);

  // The offers open under the field, or over it when the window has no room below and more above (a menu's flip).
  let offers = $state<HTMLUListElement>();
  let above = $state(false);
  $effect(() => {
    if (offers === undefined || field === undefined || options.length === 0) return;
    const box = field.getBoundingClientRect();
    const need = offers.offsetHeight + 8;
    const below = window.innerHeight - box.bottom;
    above = below < need && box.top > below;
  });

  /** Links `t` to the goal; the field empties once the run ran (after the goal step's lazy chunk when it waits for it). */
  function link(t: Task) {
    const done = () => {
      title = "";
      hitIds = [];
      field?.focus();
    };
    const ran = commands.run("task.setGoal", { taskIds: [t.id], goalId });
    if (ran === "ran") done();
    else if (ran instanceof Promise) void ran.then((o) => o.ok && done());
  }

  async function startAdding() {
    adding = true;
    await tick();
    field?.focus();
  }

  function onkeydown(e: KeyboardEvent) {
    if (e.isComposing) return;
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && options.length > 0) {
      e.preventDefault();
      const n = options.length;
      active = e.key === "ArrowDown" ? (active + 1 >= n ? -1 : active + 1) : active <= -1 ? n - 1 : active - 1;
    } else if (e.key === "Enter" && options[active] !== undefined) {
      e.preventDefault();
      link(options[active]!);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const listId = inboxId(engine);
      if (title.trim() !== "" && listId !== undefined && commands.run("task.create", { title, listId, goalId }) === "ran") title = "";
    } else if (e.key === "Escape") {
      e.preventDefault();
      adding = false;
      title = "";
    }
  }
</script>

<section class="panel" class:taking bind:this={panel} aria-labelledby="goal-steps">
  <div class="cols" class:two={steps.done.length > 0}>
    <div class="todo">
      <div class="title"><h2 id="goal-steps">Steps</h2>{#if steps.open.length > 0}<span class="count">{steps.open.length}</span>{/if}</div>
      <div class="rows" class:copying={drag.copy} bind:this={rowsEl}>
        {#each steps.open as t (t.id)}
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <div
            class="row"
            class:highlighted={highlightedId === t.id}
            class:lifted={!drag.copy && dragged?.id === t.id}
            data-task-id={t.id}
            use:drag.source={{ item: { kind: "task", id: t.id, offGoal: true }, enabled: commands.canEdit && !isClosed(t) }}
            onmouseenter={() => onhover?.(t.id)}
            onmouseleave={() => onhover?.(undefined)}
          >
            <TaskRow task={t} {commands} onopen={(mode) => commands.run("task.open", { id: t.id, mode })} />
          </div>
        {/each}
        {#if lineTop !== undefined}<div class="line" style:top="{lineTop}px" aria-hidden="true"></div>{/if}
      </div>
      {#if !drag.zoneGhost}
        <DragGhost {drag}>
          <div inert>
            {#if dragged}<TaskRow task={dragged} {commands} onopen={() => {}} />{/if}
          </div>
        </DragGhost>
      {/if}
      {#if adding}
        <!-- The offers float over the page as a menu does, so nothing below moves while they come and go. -->
        <div class="adder">
          <Icon name="plus" size={14} />
          <input
            bind:this={field}
            bind:value={title}
            class="add-field"
            type="text"
            role="combobox"
            aria-label="New step"
            aria-autocomplete="list"
            aria-expanded={options.length > 0}
            aria-controls="{uid}-links"
            aria-activedescendant={active >= 0 ? `${uid}-link-${active}` : undefined}
            placeholder="Add a step or link a task…"
            data-task-title
            {onkeydown}
            onblur={() => title.trim() === "" && (adding = false)}
          />
          {#if options.length > 0}
            <ul id="{uid}-links" class="links" class:above bind:this={offers} role="listbox" aria-label="Link a task">
              {#each options as t, i (t.id)}
                {@const list = listOf(t)}
                <!-- The field keeps focus (a press does not blur it) and its keys drive the list: ↓ / ↑ and Enter. -->
                <!-- svelte-ignore a11y_click_events_have_key_events -->
                <li
                  id="{uid}-link-{i}"
                  class="link"
                  class:active={i === active}
                  role="option"
                  aria-selected={i === active}
                  data-link-task={t.id}
                  onmousedown={(e) => e.preventDefault()}
                  onmouseenter={() => (active = i)}
                  onclick={() => link(t)}
                >
                  <span class="dot" style:--hue-ink="var(--pop-{hueOf(list?.color ?? '')}-ink)" aria-hidden="true"></span>
                  <span class="name">{t.title}</span>
                  {#if list}<span class="where">{list.name}</span>{/if}
                </li>
              {/each}
              <li class="hint" role="presentation" aria-hidden="true">{active >= 0 ? "↵ link to this goal" : "↵ new step · ↓ link a task"}</li>
            </ul>
          {/if}
        </div>
      {:else}
        <button type="button" class="add" onclick={startAdding}><Icon name="plus" size={14} />Add a step</button>
      {/if}
    </div>
    {#if steps.done.length > 0}
      <!-- What is done stands beside what is left (owner 2026-12-15): the page's width put to use, the to-do column short. -->
      <div class="done" role="group" aria-labelledby="{uid}-done">
        <div class="title"><h3 id="{uid}-done">Done</h3><span class="count">{steps.done.length}</span></div>
        {#each steps.done as t (t.id)}
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <div
            class="row"
            class:highlighted={highlightedId === t.id}
            data-task-id={t.id}
            onmouseenter={() => onhover?.(t.id)}
            onmouseleave={() => onhover?.(undefined)}
          >
            <TaskRow task={t} {commands} onopen={(mode) => commands.run("task.open", { id: t.id, mode })} />
          </div>
        {/each}
      </div>
    {/if}
  </div>
</section>

<style>
  .panel {
    min-width: 0;
  }
  .title {
    display: flex;
    align-items: baseline;
    justify-content: flex-start;
    gap: var(--space-2);
    margin: 0 0 0.875rem;
  }
  h2 {
    margin: 0;
    font-size: var(--text-13);
    font-weight: 500;
    letter-spacing: -0.01em;
  }
  .row {
    position: relative;
    border-radius: var(--radius-control);
  }
  /* Two columns once a step is done: what is left on the left (it alone takes the drags and the field), the done
     beside it; alone, the to-do column keeps a row's hover actions near its title. */
  .cols {
    display: grid;
    grid-template-columns: minmax(0, 36rem);
    align-items: start;
    gap: 2.5rem;
  }
  .cols.two {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .todo,
  .done {
    min-width: 0;
  }
  .done .title {
    justify-content: flex-start;
    gap: var(--space-2);
  }
  h3 {
    margin: 0;
    color: var(--muted-foreground);
    font-size: var(--text-13);
    font-weight: 500;
  }
  .count {
    color: color-mix(in oklch, var(--muted-foreground) 55%, transparent);
    font-size: var(--text-12);
    font-variant-numeric: tabular-nums;
  }
  @media (max-width: 767px) {
    .cols.two {
      grid-template-columns: minmax(0, 1fr);
      gap: 1.5rem;
    }
  }
  .rows.copying {
    cursor: var(--cursor-copy);
  }
  .row.highlighted {
    background: color-mix(in oklab, var(--goal-ink) 12%, transparent);
  }
  .row.lifted {
    opacity: 0.4;
  }
  .rows {
    position: relative;
  }
  /* Where a dragged step lands: the app's drop line (the sidebar's). */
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
  /* A sidebar drag that would make steps: the to-do column, where they land, lifts on a quiet neutral card with air
     around it (its edge never touches the title or the rows), edged in the goal's colour (owner 2026-12-22). The whole
     panel takes the drop; what is done is no part of it. Its own layer only meanwhile, so the field's offers float
     over the rest of the page. */
  .taking .todo {
    position: relative;
    isolation: isolate;
  }
  .taking .todo::before {
    position: absolute;
    z-index: -1;
    inset: -0.75rem;
    border: 1px solid color-mix(in oklab, var(--goal-ink) 40%, transparent);
    border-radius: min(var(--radius-card), 0.875rem);
    background: color-mix(in oklab, var(--foreground) 4%, transparent);
    content: "";
    pointer-events: none;
  }
  /* "Add a step" and the field it turns into share one row: the plus under the checkboxes, the text under the titles,
     so opening the field moves nothing (the sidebar's inline draft: no box around the typing). */
  .add,
  .adder {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    box-sizing: border-box;
    width: 100%;
    height: 2rem;
    padding: 0 var(--space-2);
    border: 0;
    border-radius: var(--radius-control);
    background: none;
    color: var(--muted-foreground);
    font: inherit;
    font-size: var(--text-13);
    text-align: left;
  }
  .add {
    cursor: var(--cursor-hand);
  }
  @media (hover: hover) and (pointer: fine) {
    .add:hover {
      background: var(--accent);
      color: var(--accent-foreground);
    }
  }
  .add-field {
    flex: 1;
    min-width: 0;
    height: 100%;
    padding: 0;
    border: 0;
    background: none;
    color: var(--foreground);
    font: inherit;
    outline: none;
  }
  .add-field::placeholder {
    color: var(--muted-foreground);
  }
  .adder {
    position: relative;
    background: var(--accent);
  }
  /* The app's menu surface (ui/Menu): its radius, border, shadow and padding. */
  .links {
    position: absolute;
    z-index: 10;
    top: calc(100% + var(--space-1));
    right: 0;
    left: 0;
    margin: 0;
    padding: var(--space-1);
    border: 1px solid var(--border);
    border-radius: var(--radius-menu);
    background: var(--popover);
    box-shadow: var(--shadow-lg);
    list-style: none;
  }
  .links.above {
    top: auto;
    bottom: calc(100% + var(--space-1));
  }
  .link {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    height: 2rem;
    padding: 0 var(--space-2);
    border-radius: var(--radius-control);
    color: var(--popover-foreground);
    cursor: var(--cursor-hand);
  }
  .link.active {
    background: var(--accent);
  }
  .dot {
    flex: none;
    width: 0.5rem;
    height: 0.5rem;
    border-radius: var(--radius-full);
    background: var(--hue-ink);
  }
  .name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .where {
    flex: none;
    max-width: 40%;
    overflow: hidden;
    color: var(--muted-foreground);
    font-size: var(--text-12);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .hint {
    padding: var(--space-1) var(--space-2) var(--space-1);
    color: var(--muted-foreground);
    font-size: var(--text-11);
  }
</style>
