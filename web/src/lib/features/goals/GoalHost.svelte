<script lang="ts">
  import { untrack } from "svelte";
  import type { Commands } from "../../commands";
  import { atWallTime, dateOfEpochDay, deviceZone, isoOfEpochDay, wallClock } from "../../core/time";
  import { liveGoal } from "../../model/goal";
  import type { DragItem } from "../../model/drop";
  import type { Search } from "../../search";
  import type { SyncEngine } from "../../sync";
  import type { DropZones } from "../../widgets";
  import GoalPage from "./GoalPage.svelte";

  // The goal page's host (goals spec §6.2), the entry of the lazy `goals` chunk: `app`'s shell mounts it in the
  // calendar's area while a goal is open, once the chunk has loaded (the shell shows "Loading…" / Retry until then).
  // It closes the page when its goal is no longer live (deleted, purged, missing, another account's engine: R1),
  // whoever deleted it, and hands `ui.logProgress` requests to the page.
  let {
    engine,
    commands,
    search,
    zones,
    goalId,
    beside = true,
    logAsk,
    userId,
    theme,
    fanfare,
    fanfareSoon,
    onclose,
  }: {
    engine: SyncEngine;
    commands: Commands;
    /** The app's task search (the steps' field offers open tasks to link). */
    search?: Search;
    /** The app's drop zones: steps and the sidebar trade tasks by drag. */
    zones?: DropZones<DragItem>;
    goalId: string;
    /** In the calendar's area, beside the sidebar; else a page of its own (ADR 0100). */
    beside?: boolean;
    /** The last `ui.logProgress` request, a new object each time; one for another goal is not this page's. */
    logAsk?: { goalId: string };
    /** The signed-in user (the page follows their settings), the theme on screen (its icon is the road's mascot) and
     * the milestone fanfare in the completion sound's voice: the shell's, handed to the page. */
    userId?: string;
    theme?: string;
    fanfare?: () => void;
    fanfareSoon?: () => void;
    onclose: () => void;
  } = $props();

  const live = $derived(liveGoal(engine, goalId) !== undefined);

  // A link opens the page before a new device has its data (ADR 0100): the workspace's lists tell that it is here.
  const hasData = $derived(engine.lists.size > 0);
  $effect(() => {
    if (!live && hasData) untrack(onclose);
  });

  // The device's today, read again at the next local midnight (a page left open overnight) and when the tab comes back
  // (a sleeping laptop's timer may be late). One timer, re-armed by each read and cleared with the host.
  let now = $state(Date.now());
  const today = $derived(isoOfEpochDay(wallClock(now, deviceZone()).day));
  $effect(() => {
    const zone = deviceZone();
    const midnight = atWallTime(dateOfEpochDay(wallClock(now, zone).day + 1), 0, zone).epochMilliseconds;
    const timer = setTimeout(() => (now = Date.now()), Math.max(0, midnight - Date.now()) + 20);
    return () => clearTimeout(timer);
  });

  // The page hands its Log progress opener over at mount (`onlog`); each request for this goal opens it once, also one
  // made before the page mounted.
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
  {#key goalId}
    <GoalPage {engine} {commands} {search} {zones} {goalId} {beside} {today} {userId} {theme} {fanfare} {fanfareSoon} onlog={(open) => (opener = open)} />
  {/key}
{/if}
