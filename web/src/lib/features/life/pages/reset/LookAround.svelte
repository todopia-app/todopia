<script lang="ts">
  import { checkInOf, weekSummary } from '../../../../life/domain/checkin';
  import { habitName } from '../../../../life/domain/originals';
  import { usePlanner } from '../../../../life/planner.svelte';
  import Ring from '../../ui/Ring.svelte';

  const planner = usePlanner();
  const t = $derived(planner.t.checkIn);
  const week = $derived(weekSummary(planner.s, planner.now()));
  const checkIn = $derived(checkInOf(planner.s, planner.now()));
</script>

<div class="lb">
  <div>
    {#if week.average !== null}
      <Ring value={week.average} color="var(--accent-ink)" track="var(--line)" size={118} width={10}>
        <b>{planner.f.percent(week.average)}</b><small>{t.ofHabits}</small>
      </Ring>
    {/if}
    <ul>
      <li><b>{week.daysSoFar}/7</b>{t.days}</li>
      <li><b>{week.tasks}</b>{t.tasks(week.tasks)}</li>
    </ul>
  </div>
  <div>
    {#each week.habits as { habit, share, days }, i (habit.id)}
      <div class="lbr">
        <span>{habitName(habit, planner.t)}<em>{t.daysOf(days.filter(Boolean).length, days.length)}</em></span>
        <div class="bar"><i style:width="{share * 100}%" style:background={habit.c} style:animation-delay="{i * 60}ms"></i></div>
      </div>
    {:else}
      <p class="ld">{t.noHabits} <a href="/app/today">{t.plantHabit}</a></p>
    {/each}
    <h4>{t.remember}</h4>
    <textarea
      rows="3"
      aria-label={t.remember}
      placeholder={t.rememberExample}
      value={checkIn.well ?? ''}
      oninput={(event) => planner.writeCheckIn({ well: event.currentTarget.value })}
    ></textarea>
  </div>
</div>

<style>
  .lbr span {
    display: flex;
    justify-content: space-between;
    gap: 12px;
  }
  em {
    flex: none;
    font-style: normal;
    color: var(--mut);
  }
  a {
    color: var(--accent-ink);
    font-weight: 600;
  }
  @media (max-width: 767px) {
    .lb {
      gap: 24px;
    }
  }
</style>
