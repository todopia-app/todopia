<script lang="ts">
  import { MediaQuery } from 'svelte/reactivity';
  import { PHONE } from '../phone';
  import Moon from '@lucide/svelte/icons/moon';
  import Sun from '@lucide/svelte/icons/sun';
  import { addDays, dayOf, parseDay } from '../../../life/domain/dates';
  import { isDone } from '../../../life/domain/habits';
  import type { Habit } from '../../../life/domain/types';
  import { guarded, piecesOf } from '../../../life/words/texts';
  import { FIRST_LIGHT, MIDNIGHT } from '../art/lake/sky';
  import { useLook } from '../look.svelte';
  import { usePlanner } from '../../../life/planner.svelte';
  import { useNow } from '../ui/now.svelte';
  import { greetingAt } from './greeting';
  import type { Moment } from './hours';
  import { nextThing } from './next-thing';
  import { sceneHour } from './sun';
  import type { Sky } from '../../../weather';
  import { providePace } from '../art/pace';
  import { weatherIn } from '../art/weather';
  import { useWeather } from '../weather';

  const planner = usePlanner();
  const phone = new MediaQuery(PHONE);
  const look = useLook();
  const t = $derived(planner.t.hero);
  const f = $derived(planner.f);
  const now = useNow();
  const weather = useWeather();
  /** Without it the page is whole: what does not load is not missed. */
  const loadForecast = () => import('./Weather.svelte').catch((error: unknown) => void console.warn('life: the weather did not load', error));
  const hasWeather = $derived(weather()?.isShown === true);

  const habits = $derived(planner.s.habits);
  /** The clock's own day: at midnight the planner's day may follow a minute later. */
  const thing = $derived(nextThing(planner.plan.on(dayOf(now.current)), planner.plan.on(dayOf(addDays(now.current, 1))), now.hour));
  const line = $derived.by((): string | null => {
    const title = thing && 'title' in thing ? guarded(thing.title) : '';
    if (thing?.kind === 'next') return t.next(title, f.clock(thing.hour));
    if (thing?.kind === 'now') return t.now(title, f.clock(thing.hour));
    if (thing?.kind === 'today') return t.today(title);
    if (thing?.kind === 'tomorrow') return thing.hour === undefined ? t.tomorrowAllDay(title) : t.tomorrow(title, f.clock(thing.hour));
    return thing && t.over;
  });

  /** A bright morning, until somebody chooses an hour of their own. */
  const NICE_LIGHT = 10.5;
  /** Under the thumb; it is kept when the thumb is let go. */
  let scrubbed = $state<number | null>(null);
  /** An hour of the forecast that somebody looks at: the picture shows it, and comes back. */
  let looked = $state.raw<Moment | null>(null);
  /** While the hours are open the picture keeps up with the hand, and is back at once. */
  let opened = $state<string | null>(null);
  providePace(() => opened !== null);
  const time = $derived(looked ? sceneHour(looked.at, weather()) : planner.s.live ? sceneHour(now.current, weather()) : (scrubbed ?? planner.s.hour ?? NICE_LIGHT));
  function keep(hour: number) {
    planner.set(() => ({ hour }));
    scrubbed = null;
  }

  /** An hour of one's own is a fair one. */
  let sky = $state<Sky>();
  /** `/app/today?weather=snow` on a dev stand: any weather, to look at a scene. */
  const wished = import.meta.env.DEV ? (new URL(performance.getEntriesByType('navigation')[0]?.name ?? location.href).searchParams.get('weather') as Sky | null) : null;
  const outside = $derived(weatherIn(looked?.sky ?? wished ?? (planner.s.live ? sky : undefined)));

  function tapFlower(habit: Habit) {
    const wasDone = isDone(habit);
    planner.setHabit(habit.id, { val: wasDone ? 0 : habit.goal });
  }
</script>

{#snippet slider()}
  <label class="scrub">
    <Sun size={15} />
    <input
      type="range"
      aria-label={t.timeOfDay}
      min={FIRST_LIGHT}
      max={MIDNIGHT}
      step=".05"
      value={time}
      style:--p="{((time - FIRST_LIGHT) / (MIDNIGHT - FIRST_LIGHT)) * 100}%"
      disabled={planner.locked}
      oninput={(event) => (scrubbed = event.currentTarget.valueAsNumber)}
      onchange={(event) => keep(event.currentTarget.valueAsNumber)}
    />
    <Moon size={14} />
  </label>
{/snippet}

<section class={['hero', { hurried: opened !== null }]}>
  {#if look.Scene}
  <look.Scene {habits} {time} weather={outside} sunrise onflower={planner.locked ? undefined : tapFlower}>
    {#snippet children(shown)}
      <div class="hi">
        <p class="date cap">{f.longDate(parseDay(planner.s.day))}</p>
        <h1>{t.greetings[greetingAt(planner.s.live || looked ? now.hour : shown, planner.s)](planner.s.name)}</h1>
        <!-- A long title is cut; the hour, between the stars of the text, never is. -->
        {#if line}<p class="next">{#each piecesOf(line) as piece, i (i)}{#if piece}<span class={{ hour: i % 2 }}>{piece}</span>{/if}{/each}</p>{/if}
        {#if phone.current && !planner.s.live}{@render slider()}{/if}
      </div>
      <!-- In the corner, where the sky is empty: the left is for the greeting alone. A phone has room there for the weather only. -->
      <div class="corner">
        {#if !phone.current && !planner.s.live}{@render slider()}{/if}
        {#if hasWeather}
          {#await loadForecast() then loaded}
            {const at = $derived(weather())}
            {#if loaded && at}<loaded.default {at} bind:sky bind:looked bind:opened />{/if}
          {/await}
        {/if}
      </div>
    {/snippet}
  </look.Scene>
  {/if}
</section>
