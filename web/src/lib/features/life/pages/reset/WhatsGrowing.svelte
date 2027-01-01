<script lang="ts">
  import { checkInOf } from '../../../../life/domain/checkin';
  import { parseDay } from '../../../../life/domain/dates';
  import { goalColour } from '../../../../life/domain/goals';
  import { usePlanner } from '../../../../life/planner.svelte';
  import Ring from '../../ui/Ring.svelte';

  const planner = usePlanner();
  const t = $derived(planner.t.checkIn);
  const focus = $derived(checkInOf(planner.s, planner.now()).focus);

  function toggle(id: string) {
    planner.writeCheckIn({ focus: focus.includes(id) ? focus.filter((one) => one !== id) : [...focus, id] });
  }
</script>

<div class="rg">
  {#each planner.plan.goals as goal (goal.id)}
    {const on = $derived(focus.includes(goal.id))}
    <div>
      <Ring value={goal.share} color={goalColour(goal)} size={48} width={4.5}>{planner.f.percent(goal.share)}</Ring>
      <span><b>{goal.title}</b>{#if goal.by}<small>{planner.t.goals.by(planner.f.date(parseDay(goal.by), { month: 'short', year: 'numeric' }))}</small>{/if}</span>
      <button class={['chip', { on }]} aria-pressed={on} aria-label={t.focusOn(goal.title)} onclick={() => toggle(goal.id)}>{on ? t.inFocus : t.focus}</button>
    </div>
  {:else}
    <p class="ld">{t.noGoals} <a href="/app/goals">{planner.t.goals.plant}</a></p>
  {/each}
</div>

<style>
  a {
    color: var(--accent-ink);
    font-weight: 600;
  }
</style>
