<script lang="ts">
  import Plus from '@lucide/svelte/icons/plus';
  import { AREA_IDS, AREAS } from '../../../../life/domain/areas';
  import { parseDay } from '../../../../life/domain/dates';
  import { goalColour, goalIcon, isReached } from '../../../../life/domain/goals';
  import { usePlanner } from '../../../../life/planner.svelte';
  import Icon from '../../ui/Icon.svelte';
  import PageHead from '../../ui/PageHead.svelte';
  import Ring from '../../ui/Ring.svelte';
  import Segmented from '../../ui/Segmented.svelte';
  import HabitPlant from '../../art/HabitPlant.svelte';
  import Empty from '../parts/Empty.svelte';
  import GoalCard from './GoalCard.svelte';
  import { twoColumns } from './goals';

  const VIEWS = ['cards', 'areas'] as const;

  const planner = usePlanner();
  const t = $derived(planner.t.goals);
  let view = $state<(typeof VIEWS)[number]>('cards');

  const goals = $derived(planner.plan.goals);
  /** Those without an area come last. */
  const groups = $derived([...AREA_IDS, undefined].map((area) => ({ area, goals: goals.filter((goal) => goal.area === area) })).filter((group) => group.goals.length));
  const add = () => planner.plan.newGoal();
</script>

<PageHead eyebrow={planner.t.places.goals} title={t.title} sub={goals.length ? t.sub(goals.length, goals.filter(isReached).length) : undefined}>
  {#if goals.length}
    <Segmented label={planner.t.common.view} value={view} items={VIEWS} names={t.views} onchange={(next) => (view = next)} />
    <button class="btn" disabled={planner.locked} onclick={add}><Plus size={16} />{t.add}</button>
  {/if}
</PageHead>

{#if !goals.length}
  <Empty line={t.empty}>
    {#snippet drawing()}<HabitPlant type="daisy" color="#5b8f6b" progress={0.6} size={110} />{/snippet}
    <button class="btn" disabled={planner.locked} onclick={add}><Plus size={16} />{t.plant}</button>
  </Empty>
{:else if view === 'cards'}
  <div class="goals">
    {#each twoColumns(goals) as column, i (i)}
      <div>{#each column as goal (goal.id)}<GoalCard {goal} />{/each}</div>
    {/each}
  </div>
{:else}
  <div class="gboard">
    {#each groups as { area, goals } (area)}
      <section class="card" style:--c={area ? AREAS[area].c : 'var(--mut)'}>
        <h3>{area ? planner.t.areas[area] : t.noArea}</h3>
        {#each goals as goal (goal.id)}
          <div>
            <Ring value={goal.share} color={goalColour(goal)} size={44} width={4}><Icon name={goalIcon(goal)} size={16} /></Ring>
            <button type="button" onclick={() => planner.plan.openGoal(goal.id)}>
              <b>{goal.title}</b>{#if goal.by}<small>{t.by(planner.f.date(parseDay(goal.by), { month: 'short', year: 'numeric' }))}</small>{/if}
            </button>
          </div>
        {/each}
      </section>
    {/each}
  </div>
{/if}

<style>
  .gboard button {
    min-width: 0;
    overflow-wrap: anywhere;
    text-align: left;
  }
  b {
    display: block;
    font: 400 18px/1.15 var(--serif);
  }
</style>
