<script lang="ts">
  import { deviceZone } from '../../../core/time';
  import { deviceStorage } from '../../../life/device';
  import { addDays, dayOf, parseDay } from '../../../life/domain/dates';
  import { usePlanner } from '../../../life/planner.svelte';
  import { tick } from 'svelte';
  import { createWeatherClient, createWeatherStore, formatTemp, resolveUnit, skyLabel, type DayWeather, type Sky } from '../../../weather';
  import { giveBack, isByKeys } from '../ui/give-back';
  import { useNow } from '../ui/now.svelte';
  import type { WeatherAt } from '../weather';
  import { daysAfter, stepAt } from './forecast';
  import HourlyForecast from './HourlyForecast.svelte';
  import type { Moment } from './hours';
  import SkyPicture from './SkyPicture.svelte';

  /**
   * The weather now and the three days after, the calendar's forecast for the same place. Each opens its hours; `looked` is the
   * one somebody looks at there, `opened` the day whose hours are open (`now` is the 24 from here).
   */
  let { at, sky = $bindable(), looked = $bindable(), opened = $bindable() }: { at: WeatherAt; sky?: Sky | undefined; looked: Moment | null; opened: string | null } = $props();

  const f = $derived(usePlanner().f);
  const now = useNow();
  const store = createWeatherStore({ client: createWeatherClient(), storage: deviceStorage() as Storage });
  const zone = deviceZone();
  $effect(() => store.use(at, zone));
  $effect(() => () => store.dispose());

  const unit = $derived(resolveUnit(at.unit, navigator.language));
  const current = $derived(stepAt(store.hours(dayOf(now.current)), now.current));
  $effect(() => {
    sky = current?.sky;
  });
  $effect(() => () => {
    sky = undefined;
    looked = null;
    opened = null;
  });
  const days = $derived(daysAfter(now.current, 3, store.day));
  const sayDay = (day: DayWeather): string => `${f.date(parseDay(day.date), { weekday: 'long' })} · ${skyLabel(day.sky)} · ${formatTemp(day.max, unit)} / ${formatTemp(day.min, unit)}`;

  /* ---------- The hours ---------- */

  const EDGE = 14;
  let pill = $state<HTMLElement>();
  let panel = $state<HTMLElement>();
  let place = $state('');
  /** It starts an hour ago, so that now is a place on the line and not its edge, and does not creep while somebody looks. */
  let since = $state.raw(new Date());
  const openedDay = $derived(days.find(({ date }) => date === opened));
  const start = $derived(openedDay ? parseDay(openedDay.date) : since);
  const steps = $derived([0, 1, 2].flatMap((more) => store.hours(dayOf(addDays(start, more)))));

  /** Under the pill, wherever the page has gone: a trackpad moves it by a hair at every touch. */
  function stand() {
    const { bottom, right } = pill!.getBoundingClientRect();
    if (bottom < 0) return close();
    const width = Math.min(540, innerWidth - EDGE * 2);
    place = `top:${bottom + 8}px;left:${Math.max(EDGE, right - width)}px;width:${width}px`;
  }
  let byKeys = true;
  async function open(which: string) {
    if (opened === which) return close();
    looked = null;
    if (opened === null) {
      since = new Date(now.current.getTime() - 3_600_000);
      stand();
    }
    opened = which;
    byKeys = isByKeys();
    await tick();
    if (!panel?.matches(':popover-open')) panel?.showPopover();
  }
  function close() {
    opened = null;
    looked = null;
  }
  const isOutside = (target: EventTarget | null) => !pill?.contains(target as Node) && !panel?.contains(target as Node);
  function escape(event: KeyboardEvent) {
    if (opened === null || event.key !== 'Escape') return;
    event.stopPropagation();
    close();
    giveBack(pill?.querySelector('button'), byKeys);
  }
</script>

<svelte:window onpointerdown={(event) => opened !== null && isOutside(event.target) && close()} onkeydowncapture={escape} onscrollcapture={() => opened !== null && stand()} onresize={() => opened !== null && stand()} />

{#snippet later()}
  {#each days as day (day.date)}
    <button type="button" class={['later', { on: opened === day.date }]} aria-expanded={opened === day.date} aria-label={sayDay(day)} title={sayDay(day)} onclick={() => open(day.date)}>
      <small>{f.date(parseDay(day.date), { weekday: 'short' })}</small><SkyPicture sky={day.sky} isDay size={17} />{formatTemp(day.max, unit)}
    </button>
  {/each}
{/snippet}

{#if current}
  {const said = $derived(`${at.name} · ${skyLabel(current.sky)} · ${formatTemp(current.temp, unit)}`)}
  <div class="scrub forecast" role="group" aria-label={at.name} bind:this={pill}>
    <button type="button" class={{ on: opened === 'now' }} aria-expanded={opened === 'now'} aria-label={said} title={said} onclick={() => open('now')}><SkyPicture sky={current.sky} isDay={current.day} size={18} /><b>{formatTemp(current.temp, unit)}</b></button>
    {@render later()}
  </div>
  {#if opened !== null}
    <div class="hours" popover="manual" style={place} bind:this={panel}>
      <HourlyForecast {at} {unit} {steps} {start} now={now.current} day={openedDay && { name: f.date(parseDay(openedDay.date), { weekday: 'long', day: 'numeric', month: 'long' }), weather: openedDay }} bind:looked />
      <div class="days">{@render later()}</div>
    </div>
  {/if}
{/if}

<style>
  .forecast {
    /* Deeper than on a card: the pill lets the sky through. */
    --sky-cloud: #8da2c8;
    gap: 2px;
    padding: 0 5px;
    font-size: 13px;
    font-variant-numeric: tabular-nums;
    animation: appear 0.4s;
  }
  button {
    display: flex;
    align-items: center;
    gap: 5px;
    height: 26px;
    padding: 0 8px;
    border-radius: 13px;
    color: inherit;
    white-space: nowrap;
    transition: background 0.2s;
  }
  button:hover,
  .on {
    background: color-mix(in srgb, currentColor, transparent 90%);
  }
  .hours {
    position: fixed;
    inset: auto;
    margin: 0;
    padding: 0;
    border: 0;
    border-radius: 22px;
    background: var(--card);
    /* The picture around it has an ink of its own, for its sky. */
    --ink: var(--foreground);
    color: var(--ink);
    box-shadow:
      0 24px 60px -18px rgba(25, 30, 55, 0.45),
      0 0 0 1px color-mix(in srgb, var(--line), transparent 30%);
    overflow: hidden;
    animation: pp-mn 0.28s var(--ez);
  }
  /* A narrow pill has room for now only; its days stand under the hours. */
  .days {
    display: none;
  }
  b {
    font-weight: 600;
  }
  small {
    font-size: 12px;
    opacity: 0.72;
  }
  @media (max-width: 1023px) {
    .forecast .later {
      display: none;
    }
    .days {
      display: flex;
      justify-content: space-around;
      padding: 8px;
      font-size: 14px;
    }
    .days button {
      height: 40px;
      padding: 0 14px;
      border-radius: 14px;
    }
  }
  @keyframes appear {
    from {
      opacity: 0;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .forecast,
    .hours {
      animation: none;
    }
  }
</style>
