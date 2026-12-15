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
    <GoalRing progress={now.progress} color={hueOf(goal.color)} size={15} />
    <span class="text"><span class="now">{formatCompact(now.current, goal.prefix, locale)}</span> / {formatCompact(goal.targetValue, goal.prefix, locale)}</span>
  </button>
{/if}

<style>
  .pill {
    display: inline-flex;
    flex: none;
    align-items: center;
    gap: 0.375rem;
    height: 1.625rem;
    padding: 0 0.5625rem 0 0.375rem;
    border: 1px solid color-mix(in oklch, var(--border) 55%, transparent);
    border-radius: var(--radius-control);
    background: color-mix(in oklch, var(--foreground) 4%, transparent);
    color: var(--muted-foreground);
    font: inherit;
    font-size: var(--text-12);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    cursor: var(--cursor-hand);
  }
  /* Beside the motto, not at the cell's start. */
  .pill:not(:first-child) {
    margin-inline-start: var(--space-3);
  }
  @media (hover: hover) and (pointer: fine) {
    .pill:hover {
      background: var(--accent);
      color: var(--accent-foreground);
    }
  }
  .now {
    color: color-mix(in oklch, var(--foreground) 90%, transparent);
    font-weight: 500;
  }
</style>
