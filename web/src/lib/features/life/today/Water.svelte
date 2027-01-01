<script lang="ts">
  import Minus from '@lucide/svelte/icons/minus';
  import Plus from '@lucide/svelte/icons/plus';
  import { habitSuggestions } from '../../../life/domain/suggestions';
  import { usePlanner } from '../../../life/planner.svelte';
  import Glass from './Glass.svelte';
  import { USUAL_GLASSES, waterHabit } from './water';
  import WaterGoal from './WaterGoal.svelte';

  const planner = usePlanner();
  const t = $derived(planner.t.water);
  const water = $derived(waterHabit(planner.s.habits));
  const glasses = $derived(water?.val ?? 0);
  const goal = $derived(water?.goal ?? USUAL_GLASSES);

  /** How long the jug stays. */
  const POURS = 1900;
  let pouring = $state(false);
  $effect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const stop = planner.on('pour', () => {
      if (planner.locked) return;
      pouring = true;
      clearTimeout(timer);
      timer = setTimeout(() => (pouring = false), POURS);
    });
    return () => {
      stop();
      clearTimeout(timer);
    };
  });

  function pour(count: number) {
    // The first glass plants the habit.
    if (!water) planner.addHabit(habitSuggestions(planner.s.day).find(({ id }) => id === 'water')!);
    planner.pour(count);
  }
  function changeGoal(next: number) {
    if (!water || next === goal) return;
    planner.setHabit(water.id, { goal: next });
  }
</script>

<section class="card water">
  <h2>{t.title}</h2>
  <WaterGoal {glasses} {goal} onchange={water && !planner.locked ? changeGoal : undefined} />
  <Glass {glasses} {goal} {pouring} />
  <div class="row">
    <button type="button" class="minus" aria-label={t.less} disabled={!glasses || planner.locked} onclick={() => pour(-1)}><Minus size={17} /></button>
    <button type="button" class="pour" disabled={planner.locked} onclick={() => pour(1)}><Plus size={17} />{t.pour}</button>
  </div>
</section>
