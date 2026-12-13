<script lang="ts">
  import { untrack } from "svelte";
  import type { Commands } from "../../commands";
  import { liveGoal } from "../../model/goal";
  import type { SyncEngine } from "../../sync";

  // The goal page (goals spec §6.2) in the calendar's area, mounted by `app`'s goal host while its goal is live. This
  // is its frame — the way back and the title; the road, the numbers, the history, the steps and Log progress are
  // the goals plan's Task 8.
  let {
    engine,
    commands,
    goalId,
    onlog,
  }: {
    engine: SyncEngine;
    commands: Commands;
    goalId: string;
    /** The device's today, `YYYY-MM-DD` (the page's numbers are as of it). */
    today: string;
    /** Called once at mount with the page's Log progress opener: `ui.logProgress` reaches the page through it. */
    onlog: (open: () => void) => void;
  } = $props();

  const goal = $derived(liveGoal(engine, goalId));

  untrack(() => onlog(() => {}));
</script>

<section class="goal-page" aria-labelledby="goal-page-title">
  <header class="head">
    <button type="button" class="back" aria-label="Back to calendar" onclick={() => commands.run("goal.close")}>← Calendar</button>
    <h1 id="goal-page-title" class="title">{goal?.title ?? ""}</h1>
  </header>
</section>

<style>
  .goal-page {
    flex: 1;
    min-width: 0;
    overflow: auto;
    box-sizing: border-box;
    padding: var(--space-4);
    background: var(--background);
    color: var(--foreground);
  }
  .head {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--space-2);
  }
  .back {
    padding: var(--space-1) var(--space-2);
    border: 0;
    border-radius: var(--radius-sm);
    background: none;
    color: var(--muted-foreground);
    font: inherit;
    font-size: var(--text-15);
    cursor: pointer;
  }
  .back:hover {
    color: var(--foreground);
  }
  .title {
    margin: 0;
    font-size: var(--text-18);
    font-weight: 600;
  }
</style>
