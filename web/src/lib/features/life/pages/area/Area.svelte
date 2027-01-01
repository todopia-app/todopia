<script lang="ts">
  import Plus from '@lucide/svelte/icons/plus';
  import { AREAS } from '../../../../life/domain/areas';
  import type { AreaId } from '../../../../life/domain/types';
  import { usePlanner } from '../../../../life/planner.svelte';
  import HabitForm from '../../today/HabitForm.svelte';
  import Habits from '../../today/Habits.svelte';
  import PageHead from '../../ui/PageHead.svelte';
  import GoalCard from '../goals/GoalCard.svelte';
  import HabitPlant from '../../art/HabitPlant.svelte';
  import Empty from '../parts/Empty.svelte';

  let { area }: { area: AreaId } = $props();

  const planner = usePlanner();
  const t = $derived(planner.t.area);
  const common = $derived(planner.t.common);
  const { c } = $derived(AREAS[area]);
  const habits = $derived(planner.s.habits.filter((habit) => habit.area === area));
  const goals = $derived(planner.plan.goals.filter((goal) => goal.area === area));
  let planting = $state(false);
</script>

<PageHead eyebrow={common.lifeAreas} title={planner.t.areas[area]} sub={t.sub(habits.length, goals.length)} />

<div class="area">
  {#if habits.length}
    <Habits {area} />
  {:else if !goals.length}
    <Empty line={common.nothingHere}>
      {#snippet drawing()}<HabitPlant type="cosmos" color={c} progress={0.6} size={110} />{/snippet}
      <button
        class="btn"
        disabled={planner.locked}
        onclick={() => {
          planting = true;
        }}><Plus size={16} />{t.plant}</button
      >
    </Empty>
  {/if}
  {#if (habits.length || goals.length) && !planner.locked}
    <p><button class="chip" onclick={() => planner.plan.newGoal(area)}><Plus size={14} />{planner.t.goals.plant}</button></p>
  {/if}
  {#if goals.length}
    <div class="goals">{#each goals as goal (goal.id)}<div><GoalCard {goal} /></div>{/each}</div>
  {/if}
</div>

{#if planting}<HabitForm habit={{ area }} onclose={() => (planting = false)} />{/if}
