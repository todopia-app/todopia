<script lang="ts">
  import Plus from '@lucide/svelte/icons/plus';
  import { addDays, dayOf } from '../../../../life/domain/dates';
  import type { PlanEvent } from '../../../../life/domain/types';
  import { usePlanner } from '../../../../life/planner.svelte';
  import { weekOf } from '../parts/range';

  let { onopen }: { onopen: (event: Partial<PlanEvent>) => void } = $props();

  const planner = usePlanner();
  const f = $derived(planner.f);
  /** A check-in is about Monday to Sunday everywhere: its Monday is what is stored. */
  const days = $derived(weekOf(addDays(planner.now(), 7)));
</script>

<div class="pw">
  {#each days as date (dayOf(date))}
    <div>
      <small>{f.date(date, { weekday: 'short' })}</small>
      <b>{date.getDate()}</b>
      {#each planner.plan.on(dayOf(date)) as event (event.id)}
        <button class="plan" style:--c={event.c} disabled={event.external} onclick={() => planner.plan.open(event.id)}>{event.title}</button>
      {/each}
      <button class="add" aria-label={planner.t.common.addEventOn(f.longDate(date))} onclick={() => onopen({ date: dayOf(date) })}><Plus size={14} /></button>
    </div>
  {/each}
</div>

<style>
  .pw .plan {
    display: block;
    height: auto;
    margin: 0;
    padding: 5px 8px;
    border-radius: 9px;
    font-size: 11px;
    font-weight: 550;
    text-align: left;
    color: color-mix(in srgb, var(--c), var(--ink) 45%);
    background: color-mix(in srgb, var(--c), transparent 78%);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  @media (max-width: 767px) {
    /* One day a line, like the agenda. */
    .pw.pw {
      grid-template-columns: 1fr;
    }
    .pw > div {
      display: grid;
      grid-template-columns: 34px 30px minmax(0, 1fr) 44px;
      align-items: center;
      min-height: 56px;
      padding: 6px 6px 6px 12px;
    }
    .pw b {
      margin: 0;
      font-size: 21px;
    }
    .pw .plan {
      grid-column: 3;
      min-height: 36px;
      font-size: 13px;
    }
    .pw .add {
      grid-column: 4;
      grid-row: 1;
      width: 44px;
      height: 44px;
      margin: 0;
    }
  }
</style>
