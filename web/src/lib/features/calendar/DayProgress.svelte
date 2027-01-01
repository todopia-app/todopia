<script lang="ts">
  import { untrack } from "svelte";
  import { t } from "../../core/i18n";
  import { dayClosed, ProgressRing } from "../../ui";
  import type { CalendarDay } from "./calendar-state.svelte";

  // A day's progress (UX polish 2026-11-19): a 14 px ring in its date cell, the share of the day's
  // tasks (cards and bars) that are done; nothing on a day without tasks. A day whose every task is
  // done is "closed": the ring (`ui` `ProgressRing`) fills with the highlight (`--brand`) and a check. Closing it here (the last
  // task done while it is on screen) pops it once and tells the app (`dayClosed`, the fanfare's cue); a day that mounts
  // closed shows it still. Under reduced motion nothing moves. The colours of the tasks themselves are never touched.
  // Counted and shown `LAG_MS` after the day's items change, as the completion's strike starts in the sidebar (its 140 ms delay):
  // the frames a completion paints (the checkbox, a series' copy and its moved occurrences, which touch most days)
  // carry neither the count nor the rings (measured with 10 000 tasks: two animation
  // frames later still landed on them).
  // UX polish 3: with the synced preference `dayProgressTodayOnly` on, the ring shows on today only (the calendar
  // passes `today` true for every day while it is off, the default); another day shows it only once closed (the
  // check), and otherwise stays mounted but hidden (`quiet`), so closing such a day still pops it and cues the fanfare.
  // UX polish 4: an empty ring (nothing done yet) is hidden too (`quiet`): at 0 it read as a checkbox to click.
  let { day, today }: { day: CalendarDay; today: boolean } = $props();

  // A won't-do task counts in neither number (Won't do 2026-11-22, spec §5.4): a day of only won't-do tasks has no ring,
  // and a won't do that closes the day closes it without the fanfare (`dayClosed` cues only after a completion).
  function count(d: CalendarDay): { done: number; total: number } {
    let done = 0;
    let total = 0;
    for (const items of [d.grid, d.header]) {
      for (const i of items) {
        // An external event (ADR 0045) is no task: never counted.
        if (i.wontDo || i.event) continue;
        total++;
        if (i.done) done++;
      }
    }
    return { done, total };
  }

  const LAG_MS = 140;
  let shown = $state(untrack(() => count(day)));
  $effect(() => {
    const d = day;
    void d.grid;
    void d.header;
    const timer = setTimeout(() => (shown = count(d)), LAG_MS);
    return () => clearTimeout(timer);
  });
  const done = $derived(shown.done);
  const total = $derived(shown.total);
  const quiet = $derived(done === 0 || (!today && done < total));
</script>

{#if total > 0}
  <ProgressRing class={quiet ? "day-progress quiet" : "day-progress"} {done} {total} title={t("{done} of {total} done", { done, total })} label={t("{done} of {total} tasks done", { done, total })} onclose={dayClosed} />
{/if}

<style>
  :global(.day-progress.quiet) {
    visibility: hidden;
  }
</style>
