<script lang="ts">
  import Sunrise from '@lucide/svelte/icons/sunrise';
  import Sunset from '@lucide/svelte/icons/sunset';
  import { Tween } from 'svelte/motion';
  import { hourOf } from '../../../life/domain/dates';
  import { usePlanner } from '../../../life/planner.svelte';
  import { formatTemp, skyLabel, type DayWeather, type HourWeather } from '../../../weather';
  import { wantsLessMotion } from '../art/pause';
  import type { WeatherAt } from '../weather';
  import { HOURS, hoursFrom, isWet, lightAt, marksFrom, momentAt, softLine, sunTimes, type Moment } from './hours';
  import SkyPicture from './SkyPicture.svelte';
  import { sceneHour } from './sun';

  interface Props {
    at: WeatherAt;
    unit: 'c' | 'f';
    /** The forecast's steps from `start` on, in order. */
    steps: readonly HourWeather[];
    start: Date;
    now: Date;
    /** The day it is, `Saturday 2 January`; undefined for the hours from now on. */
    day?: { name: string; weather: DayWeather } | undefined;
    /** The moment under the pointer: the picture shows it. */
    looked: Moment | null;
  }
  /**
   * Twenty-four hours as one line: its height is the temperature, its colour the light of the hour. Whoever goes along it sees
   * that hour in the picture behind.
   */
  let { at, unit, steps, start, now, day, looked = $bindable() }: Props = $props();

  const HEIGHT = 178;
  const [TOP, BOTTOM] = [84, 114];
  /** What falls hangs in a band under the line, and ends above the hours that are written. */
  const [NEAR, FAR] = [8, 30];
  const GROUND = HEIGHT - 36;
  const HOUR = 3_600_000;

  const planner = usePlanner();
  const t = $derived(planner.t.hero);
  const f = $derived(planner.f);
  const id = $props.id();

  let width = $state(520);
  const hours = $derived(hoursFrom(steps, start));
  const marks = $derived(marksFrom(start));
  const sun = $derived(sunTimes(start, at));
  const xOf = (share: number) => share * width;
  const shareOf = (moment: Date) => (moment.getTime() - start.getTime()) / (HOURS * HOUR);

  /** A day that hardly changes is a calm line, not a mountain. */
  const range = $derived.by(() => {
    const temps = hours.map(({ temp }) => temp);
    const [low, high] = [Math.min(...temps), Math.max(...temps)];
    const more = Math.max(0, 5 - (high - low)) / 2;
    return { low: low - more, high: high + more };
  });
  const heightOf = (temp: number) => BOTTOM - ((temp - range.low) / (range.high - range.low)) * (BOTTOM - TOP);
  /** From one day to another the line flows. */
  const heights = Tween.of(() => hours.map(({ temp }) => heightOf(temp)), { duration: wantsLessMotion() ? 0 : 450 });
  const points = $derived(heights.current.map((y, i) => ({ x: xOf(i / HOURS), y })));
  const line = $derived(points.length > 1 ? softLine(points) : '');
  const band = $derived.by(() => {
    if (!line) return '';
    const moved = (by: number) => points.map(({ x, y }) => ({ x, y: Math.min(y + by, GROUND) }));
    return `${softLine(moved(NEAR))}L${softLine(moved(FAR).toReversed()).slice(1)}Z`;
  });
  const lights = $derived(hours.map(({ at: moment }, i) => ({ share: i / HOURS, colour: lightAt(sceneHour(moment, at)) })));

  /** Runs of hours in which something falls. */
  const falls = $derived.by(() => {
    const runs: { from: number; to: number; kind: 'rain' | 'snow' }[] = [];
    hours.forEach(({ sky }, i) => {
      const kind = isWet(sky) ? 'rain' : sky === 'snow' ? 'snow' : null;
      if (!kind || i >= hours.length - 1) return;
      const last = runs.at(-1);
      if (last?.to === i && last.kind === kind) last.to = i + 1;
      else runs.push({ from: i, to: i + 1, kind });
    });
    return runs;
  });

  const current = $derived(day ? undefined : momentAt(steps, now));
  const spot = $derived(looked ?? current ?? null);
  const place = $derived(spot && { x: xOf(shareOf(spot.at)), y: pointHeight(shareOf(spot.at)) });
  function pointHeight(share: number): number {
    const i = Math.min(points.length - 1, Math.max(0, share * HOURS));
    const [a, b] = [points[Math.floor(i)], points[Math.ceil(i)]];
    return a && b ? a.y + (b.y - a.y) * (i % 1) : BOTTOM;
  }

  const clock = (moment: Date) => f.clock(Math.round(hourOf(moment) * 60) / 60);
  const say = ({ at: moment, sky, temp }: Moment) => `${clock(moment)} · ${skyLabel(sky)} · ${formatTemp(temp, unit)}`;
  const shown = $derived(looked ?? current ?? hours[0]);
  const heading = $derived(looked ? clock(looked.at) : day ? day.name : at.name);

  /** To the quarter of an hour. */
  function look(share: number) {
    const last = hours.at(-1);
    if (!last) return;
    const time = start.getTime() + Math.min(shareOf(last.at), Math.max(0, share)) * HOURS * HOUR;
    looked = momentAt(steps, new Date(Math.round(time / (HOUR / 4)) * (HOUR / 4))) ?? null;
  }
  let strip: HTMLElement;
  function follow(event: PointerEvent) {
    const { left, width: wide } = strip.getBoundingClientRect();
    look((event.clientX - left) / wide);
  }
  function press(event: KeyboardEvent) {
    const by = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[event.key];
    if (!by) return;
    event.preventDefault();
    look(shareOf(spot?.at ?? start) + by / HOURS);
  }
</script>

<div class="top">
  <p>
    <small>{heading}</small>
    {#if day && !looked}
      <strong>{formatTemp(day.weather.max, unit)}<span>/ {formatTemp(day.weather.min, unit)}</span></strong>
      <em>{skyLabel(day.weather.sky)}</em>
    {:else if shown}
      <strong>{formatTemp(shown.temp, unit)}</strong>
      <em>{skyLabel(shown.sky)}</em>
    {/if}
  </p>
  {#if sun}
    <p class="sun">
      <span title={t.sunrise} aria-label="{t.sunrise} {clock(sun.rise)}"><Sunrise size={16} />{clock(sun.rise)}</span>
      <span title={t.sunset} aria-label="{t.sunset} {clock(sun.set)}"><Sunset size={16} />{clock(sun.set)}</span>
    </p>
  {/if}
</div>
<div
  class="strip"
  role="slider"
  tabindex="0"
  aria-label={t.byHour}
  aria-valuemin={0}
  aria-valuemax={HOURS}
  aria-valuenow={Math.round(shareOf(spot?.at ?? start) * HOURS)}
  aria-valuetext={shown && say(shown)}
  bind:this={strip}
  bind:clientWidth={width}
  onpointermove={follow}
  onpointerdown={follow}
  onpointerleave={(event) => event.pointerType === 'mouse' && (looked = null)}
  onkeydown={press}
  onblur={() => (looked = null)}
>
  <svg {width} height={HEIGHT} viewBox="0 0 {width} {HEIGHT}" aria-hidden="true">
    <defs>
      <linearGradient id="{id}-light" gradientUnits="userSpaceOnUse" x2={width}>
        {#each lights as { share, colour } (share)}<stop offset={share} stop-color={colour} />{/each}
      </linearGradient>
      <linearGradient id="{id}-fade" x2="0" y2="1">
        <stop stop-color="#fff" stop-opacity=".3" />
        <stop offset="1" stop-color="#fff" stop-opacity="0" />
      </linearGradient>
      <mask id="{id}-haze"><path d="{line}V{HEIGHT}H0Z" fill="url(#{id}-fade)" /></mask>
      <pattern id="{id}-rain" width="11" height="13" patternUnits="userSpaceOnUse" patternTransform="rotate(10)">
        <path d="M3 1.500v4M8.500 8v4" stroke="#5f8fd6" stroke-width="1.500" stroke-linecap="round" opacity=".55" />
      </pattern>
      <pattern id="{id}-snow" width="13" height="13" patternUnits="userSpaceOnUse">
        <circle cx="3" cy="3" r="1.400" fill="#8fb4e4" opacity=".75" /><circle cx="9.500" cy="9.500" r="1.400" fill="#8fb4e4" opacity=".75" />
      </pattern>
      <clipPath id="{id}-band"><path d={band} /></clipPath>
    </defs>
    <rect {width} height={HEIGHT} fill="url(#{id}-light)" mask="url(#{id}-haze)" />
    <g clip-path="url(#{id}-band)">
      {#each falls as { from, to, kind } (from)}<rect x={xOf(from / HOURS)} width={xOf((to - from) / HOURS)} height={HEIGHT} fill="url(#{id}-{kind})" />{/each}
    </g>
    <path d={line} fill="none" stroke="url(#{id}-light)" stroke-width="3.200" stroke-linecap="round" />
    {#if place}
      {#if looked}<path d="M{place.x} {place.y + 9}V{HEIGHT - 34}" stroke="var(--mut)" stroke-width="1" opacity=".35" />{/if}
      <circle cx={place.x} cy={place.y} r="7.500" fill="var(--card)" />
      <circle cx={place.x} cy={place.y} r="4.800" fill="#e0785c" />
    {/if}
  </svg>
  {#each marks as { at: moment, share } (share)}
    {const one = $derived(momentAt(steps, moment))}
    {#if one}
      <span class="mark" style:left="{share * 100}%" aria-hidden="true">
        <SkyPicture sky={one.sky} isDay={one.isDay} size={26} />
        <b style:top="{pointHeight(share) - 30}px">{formatTemp(one.temp, unit)}</b>
        <small>{f.clock(moment.getHours())}</small>
      </span>
    {/if}
  {/each}
</div>

<style>
  .top {
    display: flex;
    align-items: flex-end;
    justify-content: space-between;
    gap: 16px;
    padding: 18px 22px 4px;
  }
  .top p:first-child {
    display: grid;
    grid-template-columns: auto 1fr;
    align-items: baseline;
    gap: 0 10px;
  }
  .top small {
    grid-column: 1 / -1;
    font-size: 13px;
    color: var(--mut);
  }
  .top small::first-letter {
    text-transform: uppercase;
  }
  strong {
    font: 400 40px/1.1 var(--serif);
    font-variant-numeric: tabular-nums;
  }
  strong span {
    margin-left: 8px;
    font-size: 21px;
    color: var(--mut);
  }
  em {
    font-size: 14px;
    font-style: normal;
  }
  .sun {
    display: flex;
    gap: 14px;
    padding-bottom: 5px;
    font-size: 13px;
    font-variant-numeric: tabular-nums;
    color: var(--mut);
  }
  .sun span {
    display: flex;
    align-items: center;
    gap: 6px;
    white-space: nowrap;
  }
  .strip {
    position: relative;
    height: 178px;
    overflow: hidden;
    cursor: crosshair;
    touch-action: pan-y;
  }
  .strip:focus-visible {
    outline: 2px solid var(--accent-ink);
    outline-offset: -3px;
    border-radius: 0 0 22px 22px;
  }
  .strip > svg {
    position: absolute;
    inset: 0;
    display: block;
  }
  .mark {
    position: absolute;
    top: 0;
    bottom: 0;
    display: grid;
    justify-items: center;
    width: 0;
    pointer-events: none;
  }
  .mark > :global(svg) {
    position: absolute;
    top: 12px;
    translate: -50% 0;
    left: 0;
    flex: none;
  }
  .mark b,
  .mark small {
    position: absolute;
    translate: -50% 0;
    left: 0;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .mark b {
    font-size: 14px;
    font-weight: 600;
  }
  .mark small {
    bottom: 13px;
    font-size: 12px;
    color: var(--mut);
  }
</style>
