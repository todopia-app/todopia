<script lang="ts">
  import Flame from '@lucide/svelte/icons/flame';
  import Snowflake from '@lucide/svelte/icons/snowflake';
  import { isDone } from '../../../life/domain/habits';
  import { usePlanner } from '../../../life/planner.svelte';
  import { countedDays, WEEKS } from './counted-days';
  import { shownStreak } from './shown-streak';

  const planner = usePlanner();
  const t = $derived(planner.t.daysCounted);
  const streak = $derived(shownStreak(planner.s));
  const freezes = $derived(planner.s.freezes);
  const habits = $derived(planner.s.habits);
  const heat = $derived(planner.s.heat);
  const today = $derived(planner.s.day);
  const share = $derived(habits.length ? habits.filter(isDone).length / habits.length : 0);
  const days = $derived(countedDays(today, heat, share, (date, part) => t.day(planner.f.longDate(date), part)));
  const counted = $derived(days.filter(({ strength }) => strength > 0).length);
</script>

<section class="card heat">
  <div class="ch">
    <h2>{t.title}</h2>
    <a class="row" href="/app/trophies">
      <span class="pill" role="img" aria-label={planner.t.habits.streak(streak)}><Flame size={14} color="#cf6b45" /><b>{planner.t.inARow.days(streak)}</b></span>
      <span class="pill" role="img" aria-label={planner.t.inARow.offSavedUp(freezes)}><Snowflake size={14} color="#4f92bd" /><b>{freezes}</b></span>
    </a>
  </div>
  <div class="hm" role="img" aria-label={t.label(counted)} style:grid-template-columns="repeat({WEEKS}, 1fr)">
    {#each days as { day, when, strength, title }, i (day)}
      <i {title} class={{ td: when === 'today', fu: when === 'ahead' }} style:--v="{strength}%" style:animation-delay="{Math.floor(i / 7) * 9}ms"></i>
    {/each}
  </div>
</section>
