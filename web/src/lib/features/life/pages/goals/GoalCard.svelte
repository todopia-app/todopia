<script lang="ts">
  import CalendarCheck from '@lucide/svelte/icons/calendar-check';
  import Check from '@lucide/svelte/icons/check';
  import Minus from '@lucide/svelte/icons/minus';
  import Plus from '@lucide/svelte/icons/plus';
  import Pencil from '@lucide/svelte/icons/pencil';
  import Trash2 from '@lucide/svelte/icons/trash-2';
  import { parseDay } from '../../../../life/domain/dates';
  import { goalColour, goalIcon } from '../../../../life/domain/goals';
  import type { PlanGoal } from '../../../../life/plan';
  import { guarded } from '../../../../life/words/texts';
  import { usePlanner } from '../../../../life/planner.svelte';
  import Icon from '../../ui/Icon.svelte';
  import Menu from '../../ui/Menu.svelte';
  import Pieces from '../../ui/Pieces.svelte';
  import Ring from '../../ui/Ring.svelte';
  import Editable from '../parts/Editable.svelte';
  import { shownSteps } from './goals';

  /** A goal of todopia: its steps are the calendar's tasks, its number todopia's own check-ins. */
  let { goal }: { goal: PlanGoal } = $props();

  const planner = usePlanner();
  const t = $derived(planner.t.goals);
  const common = $derived(planner.t.common);
  const colour = $derived(goalColour(goal));
  const shown = $derived(goal.steps && shownSteps(goal.steps));
  let step = $state('');

  function addStep(event: SubmitEvent) {
    event.preventDefault();
    const title = step.trim();
    if (!title) return;
    planner.plan.addStep(goal.id, title);
    step = '';
  }
</script>

<Editable>
  <section class="card goal" style:--c={colour}>
    <div class="gtop">
      <span class="gi"><Icon name={goalIcon(goal)} size={19} /></span>
      <div>
        {#if goal.area || goal.by}
          <small>
            {#if goal.area}<em>{planner.t.areas[goal.area]}</em>{/if}
            {#if goal.by}<CalendarCheck size={12} />{t.by(planner.f.date(parseDay(goal.by), { month: 'short', year: 'numeric' }))}{/if}
          </small>
        {/if}
        <h3><button type="button" onclick={() => planner.plan.openGoal(goal.id)}>{goal.title}</button></h3>
        {#if goal.why}<p class="about">{goal.why}</p>{/if}
      </div>
      <Ring value={goal.share} color={colour} size={54} width={5}>{planner.f.percent(goal.share)}</Ring>
      {#if !planner.locked}
        <Menu
          label={common.optionsFor(goal.title)}
          trigger="dots"
          items={[
            { name: common.edit, icon: Pencil, run: () => planner.plan.editGoal(goal.id) },
            { name: common.remove, icon: Trash2, run: () => planner.plan.removeGoal(goal.id) }
          ]}
        />
      {/if}
    </div>

    {#if shown}
      <ul class="ms">
        {#each shown.steps as one (one.id)}
          <li class={{ done: one.done }} data-task-id={one.id}>
            <button class="tick" role="checkbox" aria-checked={one.done === true} aria-label={one.t} disabled={planner.locked} onclick={() => planner.plan.toggle(one.id)}>
              <i>{#if one.done}<Check size={12} strokeWidth={3} />{/if}</i>
            </button>
            <button class="name" onclick={() => planner.plan.open(one.id)}><span>{one.t}</span>{#if one.on && !one.done}<small>{one.on}</small>{/if}</button>
          </li>
        {/each}
        {#if shown.rest}<li class="rest"><button onclick={() => planner.plan.openGoal(goal.id)}>{t.rest(shown.rest)}</button></li>{/if}
        {#if !planner.locked}
          <li class="nw">
            <Plus size={13} />
            <form onsubmit={addStep}><input placeholder={t.addStep} aria-label={t.addStepTo(goal.title)} enterkeyhint="done" bind:value={step} /></form>
          </li>
        {/if}
      </ul>
    {:else if goal.number}
      <div class="gprog">
        <div>
          <Pieces text={t.progress(guarded(goal.number.at), guarded(goal.number.of))} />
          <span>
            <button aria-label={t.less(goal.title)} disabled={planner.locked || goal.share <= 0} onclick={() => planner.plan.press(goal.id, -1)}><Minus size={14} /></button>
            <button aria-label={t.more(goal.title)} disabled={planner.locked || goal.share >= 1} onclick={() => planner.plan.press(goal.id, 1)}><Plus size={14} /></button>
          </span>
        </div>
        <div class="bar"><i style:width="{goal.share * 100}%"></i></div>
      </div>
    {/if}
  </section>
</Editable>

<style>
  :global([data-scheme='dark']) .goal :global(.dots) {
    color: var(--mut);
  }
  h3 {
    overflow-wrap: anywhere;
  }
  h3 button {
    font: inherit;
    text-align: left;
  }
  .about {
    display: -webkit-box;
    overflow: hidden;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
  }
  .ms li:not(.nw) {
    gap: 0;
  }
  .tick {
    flex: none;
    padding-right: 10px;
  }
  .tick i {
    display: grid;
    place-items: center;
    width: 19px;
    height: 19px;
    border: 1.6px solid color-mix(in srgb, var(--c), var(--line) 50%);
    border-radius: 50%;
    color: #fff;
    transition:
      transform 0.3s var(--sp),
      background 0.3s,
      color 0.3s,
      border-color 0.3s,
      box-shadow 0.3s,
      opacity 0.3s;
  }
  .name {
    display: flex;
    flex: 1;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    min-width: 0;
    text-align: left;
  }
  .name span {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .ms small {
    flex: none;
    font-size: 12.5px;
    white-space: nowrap;
  }
  .rest {
    padding-left: 29px;
    color: var(--mut);
    font-size: 13px;
  }
  .gprog button:disabled {
    opacity: 0.4;
    cursor: var(--cursor-arrow);
  }
  @media (max-width: 767px) {
    .goal .ms {
      gap: 0;
    }
    .goal .ms li,
    .goal .ms button {
      min-height: 44px;
    }
    .nw input {
      min-height: 44px;
    }
    .goal .gprog span {
      gap: 10px;
    }
    .goal .gprog span button {
      position: relative;
      width: 34px;
      height: 34px;
    }
    .gprog button::after {
      content: '';
      position: absolute;
      inset: -5px;
    }
  }
</style>
