<script lang="ts">
  import { t } from "../core/i18n";
  import type { Commands } from "../commands";
  import { goalFigures, goalProgress, liveGoal } from "../model/goal";
  import { hueOf } from "../model/list";
  import type { SyncEngine } from "../sync";
  import GoalRing from "./GoalRing.svelte";

  // A pinned goal in the top bar (goals spec §6.6): the ring and "23.4k / 50k"; a click opens the goal.
  // Nothing while the goal is not live (none pinned, trashed, missing). Its title is the tooltip: the bar holds up to three.
  let { engine, commands, goalId }: { engine: SyncEngine; commands: Commands; goalId: string | undefined } = $props();

  const goal = $derived(liveGoal(engine, goalId));
  const now = $derived(goal === undefined ? undefined : goalProgress(engine, goal));
  const locale = typeof navigator === "undefined" ? "en" : navigator.language;
  const figures = $derived(goal && now && goalFigures(goal, now, locale));
</script>

{#if goal && now && figures}
  <button type="button" class="pill" data-drag-handle aria-label={t("Goal: {title}", { title: goal.title })} data-tip={goal.title} data-goal-id={goal.id} data-progress={Math.round(now.progress * 100)} onclick={() => commands.run("goal.open", { id: goal.id })}>
    <GoalRing progress={now.progress} color={hueOf(goal.color)} size={15} />
    <span class="text"><span class="now">{figures.at}</span><span class="of">{` / ${figures.of}`}</span></span>
  </button>
{/if}

<style>
  /* Bare on the bar as its other buttons (owner 2026-12-22): no edge and no fill at rest, the ring and the number speak. */
  .pill {
    display: inline-flex;
    flex: none;
    align-items: center;
    gap: 0.4375rem;
    height: 1.75rem; /* the motto's, so their words share a line */
    padding: 0 0.625rem 0 0.5rem;
    border: 0;
    border-radius: var(--radius-control);
    background: transparent;
    color: var(--muted-foreground);
    font: inherit;
    font-size: var(--text-13);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    cursor: var(--cursor-hand);
  }
  @media (hover: hover) and (pointer: fine) {
    .pill:hover {
      background: var(--accent);
      color: var(--accent-foreground);
    }
  }
  .now {
    color: var(--foreground);
    font-weight: 500;
  }
</style>
