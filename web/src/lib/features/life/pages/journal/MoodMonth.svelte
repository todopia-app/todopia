<script lang="ts">
  import { dayOf } from '../../../../life/domain/dates';
  import { FACES, monthOfMoods } from '../../../../life/domain/journal';
  import type { Day } from '../../../../life/domain/types';
  import { usePlanner } from '../../../../life/planner.svelte';
  import { monthGrid } from '../parts/range';
  import Turner from '../parts/Turner.svelte';
  import type { Entries } from './entries';

  let { entries, day: picked, onpick }: { entries: Entries; day: Day; onpick: (day: Day) => void } = $props();

  /** From awful to lovely; the last is a day with words and no mood. */
  const COLOURS = ['#9aa3b5', '#b9b3a6', '#dccaa0', '#e2ae7e', '#d58560'];
  const ONLY_WORDS = 'var(--row)';

  const planner = usePlanner();
  const t = $derived(planner.t.journal);
  const f = $derived(planner.f);
  const now = planner.now();
  let month = $state.raw(new Date(now.getFullYear(), now.getMonth(), 1));

  const cells = $derived.by(() => {
    const grid = monthGrid(month, f.firstDay);
    return grid.slice(35).some((cell) => cell.inMonth) ? grid : grid.slice(0, 35);
  });
  const summary = $derived(monthOfMoods(entries, dayOf(month).slice(0, 7)));

  function turn(by: -1 | 1) {
    month = new Date(month.getFullYear(), month.getMonth() + by, 1);
  }
</script>

<section class="card mc">
  <small>{t.month}</small>
  <div class="ch">
    <h2 class="cap">{f.date(month, { month: 'long', year: 'numeric' })}</h2>
    <Turner what="month" size={15} onearlier={() => turn(-1)} onlater={() => turn(1)} />
  </div>
  <div class="mcg">
    {#each cells.slice(0, 7) as { date } (dayOf(date))}<small class="cap" aria-hidden="true">{f.dayInCalendar(date)}</small>{/each}
    {#each cells as { date, inMonth }, i (dayOf(date))}
      {const day = $derived(dayOf(date))}
      {const entry = $derived(entries[day])}
      {const mood = $derived(entry?.mood ?? null)}
      {#if !inMonth}
        <span></span>
      {:else if entry}
        <button
          class={['has', { td: day === picked }]}
          aria-label={t.dayLabel(f.longDate(date), mood === null ? t.writtenDown : planner.t.moods[mood]!)}
          aria-pressed={day === picked}
          style:--cell={entry.mood === null ? ONLY_WORDS : COLOURS[entry.mood]}
          style:animation-delay="{i * 14}ms"
          onclick={() => onpick(day)}>{mood === null ? '✏️' : FACES[mood]}</button
        >
      {:else}
        <span class={['day', { td: day === picked }]}>{date.getDate()}</span>
      {/if}
    {/each}
  </div>
  <div class="mst">
    <div><b>{summary.entries}</b>{t.entries}</div>
    <div><b>{summary.average === null ? '–' : planner.t.moods[summary.average]}</b>{t.average}</div>
    <div><b>{summary.lovely}</b>{t.lovely}</div>
  </div>
</section>

<style>
  .day {
    display: grid;
    place-items: center;
  }
  /* A dark dress sets `--cell-share`: whole, these colours glare on it. */
  .mcg .has {
    color: var(--ink);
    background: color-mix(in oklab, var(--cell) var(--cell-share, 100%), var(--card));
  }
  .mcg .day {
    color: var(--mut);
  }
</style>
