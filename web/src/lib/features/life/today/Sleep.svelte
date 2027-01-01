<script lang="ts">
  import Moon from '@lucide/svelte/icons/moon';
  import Sun from '@lucide/svelte/icons/sun';
  import { addDays, parseDay } from '../../../life/domain/dates';
  import { bedtimeSpread, moveNight, SLEEP_SPAN, sleepClock, sleepLength, USUAL_NIGHT } from '../../../life/domain/sleep';
  import type { Night } from '../../../life/domain/types';
  import { usePlanner } from '../../../life/planner.svelte';

  type End = 'bed' | 'wake';

  const planner = usePlanner();
  const t = $derived(planner.t.sleep);
  const f = $derived(planner.f);
  const nights = $derived(planner.s.sleep);
  const LAST = 6;
  /** A bedtime that moves less than this is steady. */
  const STEADY = 40;

  let picked = $state(LAST);
  const night = $derived(nights[picked] ?? null);
  /** A night nobody wrote down shows the usual hours, paler. */
  const shown = $derived(night ?? USUAL_NIGHT);
  const spread = $derived(bedtimeSpread(nights));
  const dayAt = (i: number) => addDays(parseDay(planner.s.day), i - LAST);
  const weekdayAt = (i: number) => f.date(dayAt(i), { weekday: 'long' });
  const percent = (hours: number) => (hours / SLEEP_SPAN) * 100;

  const HANDLES: { end: End; at: 0 | 1 }[] = [
    { end: 'bed', at: 0 },
    { end: 'wake', at: 1 }
  ];

  function write(next: Night) {
    planner.set((state) => ({ sleep: state.sleep.map((one, i) => (i === picked ? next : one)) }));
  }

  let line: HTMLElement;
  /** Hours under the finger; they are written down when it lets go. */
  let dragged = $state.raw<[number, number] | null>(null);
  const hours = $derived(dragged ?? shown);

  const isWritten = $derived(night !== null || dragged !== null);
  const summary = $derived.by(() => {
    const weekday = picked === LAST ? '' : weekdayAt(picked);
    if (isWritten) return weekday || t.ofSleep;
    return weekday ? t.notAddedOn(weekday) : t.notAdded;
  });

  function drag(event: PointerEvent) {
    if (planner.locked) return;
    event.preventDefault();
    const handle = event.currentTarget as HTMLElement;
    handle.focus();
    handle.setPointerCapture(event.pointerId);
    dragged = [...shown];
  }
  function dragTo(event: PointerEvent, end: End) {
    if (!dragged) return;
    const box = line.getBoundingClientRect();
    dragged = moveNight(dragged, end, ((event.clientX - box.left) / box.width) * SLEEP_SPAN);
  }
  function drop() {
    if (!dragged) return;
    const next = dragged;
    dragged = null;
    if (!night || next[0] !== night[0] || next[1] !== night[1]) write(next);
  }
  function nudge(event: KeyboardEvent, end: End, at: 0 | 1) {
    const by = { ArrowLeft: -0.25, ArrowDown: -0.25, ArrowRight: 0.25, ArrowUp: 0.25, PageDown: -1, PageUp: 1 }[event.key];
    if (!by || planner.locked) return;
    event.preventDefault();
    write(moveNight(night, end, shown[at] + by));
  }
</script>

<section class="card sleep0">
  <div class="ch">
    <h2>{isWritten ? sleepLength(hours, t.length) : t.title}</h2>
    <p>{summary}</p>
  </div>
  <div class="nights" role="group" aria-label={t.nights}>
    {#each nights as one, i (i)}
      {const bar = $derived(i === picked && dragged ? dragged : one)}
      <button
        type="button"
        class={{ t: i === picked }}
        aria-pressed={i === picked}
        onclick={() => {
          picked = i;
        }}
      >
        <div>{#if bar}<i style:top="{percent(bar[0])}%" style:height="{percent(bar[1] - bar[0])}%"></i>{/if}</div>
        <span class="sr-only">{one ? t.night(weekdayAt(i), sleepClock(one[0], f), sleepClock(one[1], f)) : t.notAddedOn(weekdayAt(i))}</span>
        <small class="cap" aria-hidden="true">{f.weekday(dayAt(i))}</small>
      </button>
    {/each}
  </div>
  <div class={['win0', { none: !night && !dragged }]} bind:this={line}>
    <i style:left="{percent(hours[0])}%" style:right="{100 - percent(hours[1])}%"></i>
    {#each HANDLES as { end, at } (end)}
      <button
        type="button"
        role="slider"
        aria-disabled={planner.locked}
        aria-label={end === 'bed' ? t.bedtime : t.wakeUp}
        aria-valuemin={0}
        aria-valuemax={SLEEP_SPAN}
        aria-valuenow={hours[at]}
        aria-valuetext={sleepClock(hours[at], f)}
        style:left="{percent(hours[at])}%"
        onpointerdown={drag}
        onpointermove={(event) => dragTo(event, end)}
        onpointerup={drop}
        onpointercancel={() => (dragged = null)}
        onkeydown={(event) => nudge(event, end, at)}
      >
        {#if end === 'bed'}<Moon size={14} fill="currentColor" />{:else}<Sun size={15} />{/if}
      </button>
    {/each}
  </div>
  <div class="ends" aria-hidden="true"><span>{sleepClock(hours[0], f)}</span><span>{sleepClock(hours[1], f)}</span></div>
  {#if !night && planner.locked}
    <p class="say"></p>
  {:else if !night}
    <button type="button" class="say addn" onclick={() => write([...USUAL_NIGHT])}>{t.addThese}</button>
  {:else if spread === null}
    <p class="say">{t.addMore}</p>
  {:else}
    <p class="say">{spread <= STEADY ? t.steady(spread) : t.wanders(spread)}</p>
  {/if}
</section>
