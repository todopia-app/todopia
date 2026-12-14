<script lang="ts">
  import { tick } from "svelte";
  import type { Commands } from "../../commands";
  import type { Task } from "../../core/pb/todopia/sync/v1/entities_pb";
  import { inboxId } from "../../model/tasks";
  import type { SyncEngine } from "../../sync";
  import { Icon } from "../../ui";
  import TaskRow from "../../widgets/TaskRow.svelte";
  import { stepsOf, weekDone } from "./page";

  // The goal's steps (goals spec §6.2): "This week: N steps done for this goal" (done from the week's first day by
  // `week_start`), the open steps by date (unscheduled last), then those done in the last 7 days; each a `TaskRow`
  // (its checkbox completes, a click opens the editor, which anchors to the row's `data-task-id`). "+ Add a step"
  // opens a field: each `Enter` creates a task in the Inbox linked to the goal (`task.create {goalId}`); `Esc` or
  // leaving it empty closes it.
  let {
    engine,
    commands,
    goalId,
    today,
    weekStart,
    zone,
    variant = "card",
    highlightedId,
    onhover,
  }: {
    engine: SyncEngine;
    commands: Commands;
    goalId: string;
    /** Today's epoch day. */
    today: number;
    weekStart: number;
    zone: string;
    variant?: "card" | "flat";
    /** Task id highlighted from the mountain visualization. */
    highlightedId?: string;
    /** Reports hover changes so the mountain can highlight the matching step. */
    onhover?: (id: string | undefined) => void;
  } = $props();

  const steps = $derived(stepsOf(engine.tasks.values(), goalId, today, zone));
  const week = $derived(weekDone(engine.tasks.values(), goalId, today, weekStart, zone));
  const rows: Task[] = $derived([...steps.open, ...steps.done]);

  let adding = $state(false);
  let title = $state("");
  let field = $state<HTMLInputElement>();

  async function startAdding() {
    adding = true;
    await tick();
    field?.focus();
  }

  function onkeydown(e: KeyboardEvent) {
    if (e.isComposing) return;
    if (e.key === "Enter") {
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

<section class="panel" data-variant={variant} aria-labelledby="goal-steps">
  <div class="title"><h2 id="goal-steps">Steps</h2><span>tasks for this goal</span></div>
  <!-- A week's done steps are news worth a band; none is not (a "0" band only scolds). -->
  {#if week > 0}<p class="week">This week: {week === 1 ? "1 step" : `${week} steps`} done for this goal</p>{/if}
  <div class="rows">
    {#each rows as t (t.id)}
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
  {#if adding}
    <input
      bind:this={field}
      bind:value={title}
      class="add-field"
      type="text"
      aria-label="New step"
      placeholder="New step"
      data-task-title
      {onkeydown}
      onblur={() => title.trim() === "" && (adding = false)}
    />
  {:else}
    <button type="button" class="add" onclick={startAdding}><Icon name="plus" size={16} />Add a step</button>
  {/if}
</section>

<style>
  .panel {
    min-width: 0;
    padding: 1.25rem 1.375rem;
    border-radius: var(--radius-card);
    background: var(--card);
    box-shadow: var(--shadow);
  }
  .panel[data-variant="flat"] {
    padding: 0.25rem 0;
    border-radius: 0;
    background: transparent;
    box-shadow: none;
  }
  .title {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    margin: 0 0 var(--space-3);
  }
  h2 {
    margin: 0;
    font-size: 15px;
    font-weight: 600;
  }
  .title span {
    color: var(--muted-foreground);
    font-size: 13px;
    font-weight: 400;
  }
  .week {
    margin: 2px 0 var(--space-2);
    padding: var(--space-2) var(--space-3);
    border-radius: var(--radius-md);
    background: var(--goal-surface);
    color: var(--goal-ink);
    font-size: 13px;
  }
  .row {
    position: relative;
    border-radius: var(--radius-control);
    transition: background var(--transition-duration-fast) var(--ease-out);
  }
  .row.highlighted {
    background: var(--goal-surface);
  }
  .add,
  .add-field {
    box-sizing: border-box;
    width: 100%;
    height: 2.25rem;
    padding: 0 var(--space-2);
    border: 0;
    border-radius: var(--radius-control);
    background: none;
    color: var(--muted-foreground);
    font: inherit;
    text-align: left;
  }
  .add {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    cursor: var(--cursor-hand);
  }
  .add:hover {
    background: var(--secondary);
  }
  .add-field {
    border: 1px solid var(--border);
    color: var(--foreground);
    outline: none;
  }
</style>
