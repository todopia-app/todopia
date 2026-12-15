<script lang="ts">
  import type { Commands } from "../commands";
  import { formatCompact, goalProgress, liveGoal } from "../model/goal";
  import { hueOf } from "../model/list";
  import type { SyncEngine } from "../sync";
  import GoalRing from "./GoalRing.svelte";

  // The pinned goal beside the motto in the top bar (goals spec §6.6): the ring and "23.4k / 50k"; a click opens the goal.
  // Nothing while the goal is not live (none pinned, trashed, missing). The shell hides it where it hides the motto.
  let { engine, commands, goalId }: { engine: SyncEngine; commands: Commands; goalId: string | undefined } = $props();

  const goal = $derived(liveGoal(engine, goalId));
  const now = $derived(goal === undefined ? undefined : goalProgress(engine, goal));
  const locale = typeof navigator === "undefined" ? "en" : navigator.language;
</script>

{#if goal && now}
  <button type="button" class="pill" aria-label="Goal: {goal.title}" title={goal.title} data-goal-id={goal.id} data-progress={Math.round(now.progress * 100)} onclick={() => commands.run("goal.open", { id: goal.id })}>
    <GoalRing progress={now.progress} color={hueOf(goal.color)} size={18} />
    <span class="text"><span class="now">{formatCompact(now.current, goal.prefix, locale)}</span> / {formatCompact(goal.targetValue, goal.prefix, locale)}</span>
  </button>
{/if}

<style>
  .pill {
    display: inline-flex;
    flex: none;
    align-items: center;
    gap: var(--space-2);
    height: 1.75rem;
    padding: 0 var(--space-3) 0 var(--space-2);
    border: 1px solid var(--border);
    border-radius: var(--radius-control);
    background: var(--card);
    color: var(--muted-foreground);
    font: inherit;
    font-size: var(--text-15);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    cursor: var(--cursor-hand);
  }
  /* Beside the motto, not at the cell's start. */
  .pill:not(:first-child) {
    margin-inline-start: var(--space-3);
  }
  .pill:hover {
    background: var(--secondary);
  }
  .now {
    color: var(--foreground);
    font-weight: 600;
  }
</style>
