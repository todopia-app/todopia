<script lang="ts">
  import Plus from '@lucide/svelte/icons/plus';
  import { isDone } from '../../../life/domain/habits';
  import { habitName } from '../../../life/domain/originals';
  import { habitSuggestions } from '../../../life/domain/suggestions';
  import type { AreaId, Habit } from '../../../life/domain/types';
  import HabitPlant from '../art/HabitPlant.svelte';
  import { pauseOffScreen } from '../art/pause';
  import { usePlanner } from '../../../life/planner.svelte';
  import Segmented from '../ui/Segmented.svelte';
  import HabitCard from './HabitCard.svelte';
  import HabitForm from './HabitForm.svelte';

  /** All habits, or only those of one life area. */
  let { area }: { area?: AreaId } = $props();
  const planner = usePlanner();
  const t = $derived(planner.t.habits);

  const TIMES = ['all', 'Morning', 'Day', 'Evening'] as const;
  let time = $state<(typeof TIMES)[number]>('all');

  const all = $derived(planner.s.habits);
  const mine = $derived(area ? all.filter((habit) => habit.area === area) : all);
  const shown = $derived(time === 'all' ? mine : mine.filter((habit) => habit.when === time));

  /** Three rows of four stand beside the three tasks; places without a habit are empty beds. */
  const TRAY = 12;
  /** The beds fade with each row: a garden that goes on, not a page that has not loaded. */
  const FADING = [1, 0.55, 0.22];
  const rowOf = (place: number): number => Math.floor(place / 4);
  const emptyBeds = $derived(Math.max(0, TRAY - shown.length - 1));
  const hasRoom = $derived(shown.length < TRAY);

  /** While the garden is young, its empty beds offer what many people begin with: one tap plants it. */
  const YOUNG = 4;
  const offers = $derived.by((): Habit[] => {
    if (area || time !== 'all' || all.length >= YOUNG || planner.locked) return [];
    return habitSuggestions(planner.s.day).filter(({ id }) => !all.some((habit) => habit.id === id)).slice(0, emptyBeds);
  });

  let form = $state.raw<Partial<Habit> | null>(null);
  function open(habit: Partial<Habit>) {
    form = habit;
  }
  /** A habit planted here belongs here. */
  function plant() {
    open({ ...(area && { area }), ...(time !== 'all' && { when: time }) });
  }
</script>

<section class="card habits" {@attach pauseOffScreen}>
  <div class="ch">
    <div>
      <h2>{t.title}</h2>
      {#if mine.length}<p><span>{t.done(mine.filter(isDone).length, mine.length)}</span></p>{/if}
    </div>
    <div class="row">
      {#if mine.length}
        <Segmented
          label={planner.t.common.partOfTheDay}
          value={time}
          items={TIMES}
          names={t.filters}
          onchange={(when) => {
            time = when;
          }}
        />
      {/if}
      <button type="button" class="rnd" aria-label={t.add} disabled={planner.locked} onclick={plant}><Plus size={18} /></button>
    </div>
  </div>
  <div class="hgrid">
    {#each shown as habit (habit.id)}
      <HabitCard {habit} onedit={open} />
    {/each}
    {#if hasRoom}
      <!-- The plus above, as large as a card: said once. -->
      <button type="button" class={['plantnew', { first: !shown.length }]} aria-hidden="true" tabindex="-1" disabled={planner.locked} onclick={plant}>
        <HabitPlant type="tulip" color="#d98aa8" progress={0} size={shown.length ? 52 : 74} />
        {#if !shown.length}{t.add}{/if}
      </button>
    {/if}
    {#each offers as offer (offer.id)}
      <button type="button" class="offer" style:--c={offer.c} onclick={() => planner.addHabit(offer)}>
        <span>{habitName(offer, planner.t)}</span>
        <i aria-hidden="true"><Plus size={14} /></i>
        <HabitPlant type={offer.flower} color={offer.c} progress={1} size={58} />
      </button>
    {/each}
    {#each { length: emptyBeds - offers.length }, i (i)}<div class="bed" style:opacity={FADING[rowOf(shown.length + 1 + offers.length + i)]}></div>{/each}
  </div>
</section>
{#if form}<HabitForm habit={form} onclose={() => (form = null)} />{/if}

<style>
  .offer {
    position: relative;
    display: grid;
    align-content: start;
    min-height: 124px;
    padding: 13px 44px 13px 14px;
    overflow: hidden;
    border-radius: min(18px, var(--radius-card));
    font-weight: 600;
    line-height: 1.3;
    text-align: left;
    color: color-mix(in srgb, var(--c), var(--ink) 55%);
    background: color-mix(in srgb, var(--c), var(--card) 90%);
    box-shadow: inset 0 0 0 1.5px color-mix(in srgb, var(--c), transparent 70%);
    transition: background 0.25s, transform 0.35s var(--ez);
  }
  .offer i {
    position: absolute;
    top: 11px;
    right: 11px;
    display: grid;
    place-items: center;
    width: 26px;
    height: 26px;
    border-radius: 50%;
    color: var(--card);
    background: var(--c);
  }
  .offer :global(svg:not(i svg)) {
    position: absolute;
    right: 10px;
    bottom: 0;
    opacity: 0.42;
    transition: opacity 0.25s;
  }
  .offer:hover {
    transform: translateY(-2px);
    background: color-mix(in srgb, var(--c), var(--card) 80%);
  }
  .offer:hover :global(svg:not(i svg)) {
    opacity: 1;
  }
  @media (max-width: 767px) {
    .offer {
      min-height: 104px;
    }
  }
</style>
