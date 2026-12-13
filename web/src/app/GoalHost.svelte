<script lang="ts">
  import { untrack } from "svelte";
  import type { Commands } from "../lib/commands";
  import { deviceZone, isoOfEpochDay, wallClock } from "../lib/core/time";
  import { liveGoal } from "../lib/model/goal";
  import type { SyncEngine } from "../lib/sync";
  import { loadedGoals, loadGoals } from "./goal-chunk";

  // Renders the goal page (goals spec §6.2) from its lazy chunk in the calendar's area; `Shell` mounts it while a goal
  // is open (`UiPorts.goal()`), with the calendar kept mounted but hidden. Preloaded when the shell is idle: an open
  // before it has loaded shows "Loading…" until it arrives; an open after it renders in the same flush. A failed load
  // shows a message; the next mount (the next open) retries. The page closes here when its goal is no longer live
  // (deleted, purged, missing: R1), whoever deleted it.
  let {
    engine,
    commands,
    goalId,
    logAsk,
    onclose,
  }: {
    engine: SyncEngine;
    commands: Commands;
    goalId: string;
    /** The last `ui.logProgress` request, a new object each time; one for another goal is not this page's. */
    logAsk?: { goalId: string };
    onclose: () => void;
  } = $props();

  let fetched = $state<ReturnType<typeof loadedGoals>>();
  let failed = $state(false);
  const goals = $derived(fetched ?? loadedGoals());
  const live = $derived(liveGoal(engine, goalId) !== undefined);

  $effect(() => {
    if (goals) return;
    loadGoals().then(
      (m) => (fetched = m),
      () => (failed = true),
    );
  });

  $effect(() => {
    if (!live) untrack(onclose);
  });

  // The device's today, read again when the tab comes back (a page left open overnight).
  let now = $state(Date.now());
  const today = $derived(isoOfEpochDay(wallClock(now, deviceZone()).day));

  // The page hands its Log progress opener over at mount (`onlog`); each request for this goal opens it once, also
  // one made before the page had loaded.
  let opener = $state.raw<() => void>();
  let answered: object | undefined;
  $effect(() => {
    const ask = logAsk;
    const open = opener;
    if (ask === undefined || open === undefined || ask === answered || ask.goalId !== goalId) return;
    answered = ask;
    untrack(open);
  });
</script>

<svelte:document onvisibilitychange={() => document.visibilityState === "visible" && (now = Date.now())} />

{#if live}
  {#if goals}
    {#key goalId}
      <goals.GoalPage {engine} {commands} {goalId} {today} onlog={(open) => (opener = open)} />
    {/key}
  {:else}
    <div class="slot">
      {#if failed}
        <p role="alert">Goal could not load.</p>
      {:else}
        <p role="status">Loading…</p>
      {/if}
      <button type="button" class="back" aria-label="Back to calendar" onclick={() => commands.run("goal.close")}>← Calendar</button>
    </div>
  {/if}
{/if}

<style>
  /* The calendar's area until the page arrives. */
  .slot {
    flex: 1;
    min-width: 0;
    box-sizing: border-box;
    padding: var(--space-4);
    background: var(--background);
    color: var(--muted-foreground);
    font-size: var(--text-15);
  }
  .back {
    padding: 0;
    border: 0;
    background: none;
    color: inherit;
    font: inherit;
    cursor: pointer;
  }
</style>
