<script lang="ts">
  import Check from '@lucide/svelte/icons/check';
  import Plus from '@lucide/svelte/icons/plus';
  import { tick } from 'svelte';
  import { endOf } from '../../../life/domain/events';
  import type { PlanEvent } from '../../../life/domain/types';
  import { pauseOffScreen } from '../art/pause';
  import { dragFrom } from '../pages/parts/pointer';
  import { useCarry } from './carry.svelte';
  import { usePlanner } from '../../../life/planner.svelte';
  import { useNow } from '../ui/now.svelte';
  import { hourAtShare, hoursInShare, isMoonUp, keepInDay, placeCards, placeOfHour, placeOfNow, startAtShare, sunHeight, type CardPlace } from './day-line';
  import PlanForm from './PlanForm.svelte';

  type TimedEvent = PlanEvent & { s: number; e: number };

  const planner = usePlanner();
  const carry = useCarry();
  const t = $derived(planner.t.schedule);
  const f = $derived(planner.f);
  const now = useNow();
  const id = $props.id();

  const today = $derived(
    planner.plan
      .on(planner.s.day)
      .filter((event) => !event.allDay)
      .map((event): TimedEvent => ({ ...event, s: event.s ?? 0, e: endOf(event) }))
  );

  const HOURS = [9, 12, 15, 18, 21];
  const NOON = 12;
  /** They come out where the evening is. */
  const STARS = Array.from({ length: 46 }, (_, i) => ({ left: 74 + ((i * 37.7) % 26), top: (i * 53.3) % 62, size: 1 + (i % 3) * 0.6 }));

  /* ---------- Where the cards lie ---------- */

  let sky: HTMLElement;
  let width = $state(0);
  let fontsReady = $state(false);
  let places = $state.raw<Record<string, CardPlace>>({});
  const hidden = $derived(today.filter(({ id: event }) => places[event]?.row === null).length);

  $effect(() => {
    void document.fonts?.ready.then(() => (fontsReady = true));
  });
  $effect(() => {
    // Letters decide how wide a card is.
    void fontsReady;
    const cards = today.map(({ id: event, s, e }) => ({ id: event, s, e, width: cardOf(event)?.offsetWidth ?? 120 }));
    places = placeCards(cards, width, now.hour);
  });

  /* ---------- Adding and moving ---------- */

  let form = $state.raw<Partial<PlanEvent> | null>(null);
  let hovered = $state<number | null>(null);
  let dragged = $state.raw<{ id: string; s: number } | null>(null);

  function open(event: Partial<PlanEvent>) {
    hovered = null;
    form = event;
  }
  const isEmptySky = (target: EventTarget | null) => !(target as Element).closest('.ev, button, a');
  function hourUnder(event: MouseEvent) {
    const box = sky.getBoundingClientRect();
    return hourAtShare((event.clientX - box.left) / box.width);
  }
  function addAt(event: MouseEvent) {
    if (planner.locked || !isEmptySky(event.target)) return;
    const s = hourUnder(event);
    open({ s, e: s + 1 });
  }
  /** A calendar's event is only read here, and one of a series moves in the calendar, which asks how. */
  const canMove = (event: TimedEvent): boolean => !planner.locked && !event.external && !event.repeats;

  /** Keeps the length, changes the start. */
  function reschedule(event: TimedEvent, s: number) {
    if (s === event.s) return;
    planner.plan.reschedule(event.id, s, s + event.e - event.s);
  }
  /** A phone is too narrow for quarter hours. */
  const step = $derived(width < 560 ? 0.5 : 0.25);

  function drag(down: PointerEvent, event: TimedEvent) {
    if (!canMove(event)) return;
    dragFrom(down, {
      start: 'hold',
      onstart: () => {
        hovered = null;
        dragged = { id: event.id, s: event.s };
      },
      onmove: (dx) => {
        const s = Math.round((event.s + hoursInShare(dx / width)) / step) * step;
        dragged = { id: event.id, s: dx ? keepInDay(s, event) : event.s };
      },
      ondrop: () => {
        const to = dragged?.s ?? event.s;
        dragged = null;
        if (to === event.s) return;
        reschedule(event, to);
        planner.toast({
          icon: 'clock',
          title: t.moved.title(event.title, f.clock(to)),
          text: t.moved.text(f.clock(event.s)),
          action: { label: planner.speech.moments.toasts.undo, run: () => planner.plan.reschedule(event.id, event.s, event.e) }
        });
      },
      oncancel: () => (dragged = null)
    });
  }

  /* ---------- A task of Later that is carried here ---------- */

  const cardOf = (event: string) => sky.querySelector<HTMLElement>(`[data-event="${CSS.escape(event)}"]`);
  $effect(() =>
    carry?.land({
      hourAt(x, y) {
        const { left, right, top, bottom } = sky.getBoundingClientRect();
        return x < left || x > right || y < top || y > bottom ? null : startAtShare((x - left) / (right - left), planner.plan.taskHours, step);
      },
      put(task, s) {
        planner.plan.reschedule(task.id, s, s + planner.plan.taskHours);
        planner.toast({
          icon: 'clock',
          title: t.moved.title(task.t || planner.t.common.untitled, f.clock(s)),
          action: { label: planner.speech.moments.toasts.undo, run: () => planner.plan.move(task.id, 'later') }
        });
      },
      placeOf(id) {
        const place = places[id];
        const card = place && place.row !== null && cardOf(id);
        return card ? card.getBoundingClientRect() : undefined;
      }
    })
  );

  async function nudge(key: KeyboardEvent, event: TimedEvent) {
    const by = { ArrowLeft: -0.25, ArrowRight: 0.25 }[key.key];
    if (!by || !canMove(event)) return;
    key.preventDefault();
    const card = key.currentTarget as HTMLElement;
    reschedule(event, keepInDay(event.s + by, event));
    // The cards follow the clock, so this one may have moved in the document.
    await tick();
    card.focus();
  }
</script>

<!-- Pressing the sky is a shortcut for the plus button. -->
<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<section
  class={['card sched', { dragging: dragged }]}
  bind:this={sky}
  bind:clientWidth={width}
  {@attach pauseOffScreen}
  onpointermove={(event) => (hovered = event.pointerType === 'mouse' && !dragged && isEmptySky(event.target) && !planner.locked ? hourUnder(event) : null)}
  onpointerleave={() => (hovered = null)}
  onclick={addAt}
>
  <div class="sky" aria-hidden="true">
    {#each STARS as { left, top, size }, i (i)}
      <i class="tw" style:left="{left}%" style:top="{top}%" style:width="{size}px" style:height="{size}px" style:animation-delay="{-i * 0.3}s"></i>
    {/each}
  </div>
  <svg class="arc" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
    <path d="M{placeOfHour(5)} 58Q{placeOfHour(13)} -14 {placeOfHour(21)} 58" fill="none" stroke="#fff" stroke-dasharray="1.5 4" vector-effect="non-scaling-stroke" />
  </svg>
  <svg class="hill" viewBox="0 0 1000 200" preserveAspectRatio="none" aria-hidden="true">
    <defs>
      <linearGradient id="{id}-hill">
        <stop offset="0" stop-color="#a9cfae" />
        <stop offset=".25" stop-color="#9cc7a6" />
        <stop offset=".5" stop-color="#b3a9a8" />
        <stop offset=".75" stop-color="#66699a" />
        <stop offset="1" stop-color="#33386a" />
      </linearGradient>
    </defs>
    <path d="M0 92Q260 18 560 74T1000 40V200H0Z" fill="url(#{id}-hill)" />
  </svg>
  <div class="nowl" style:left="{placeOfNow(now.hour)}%" style:top="{sunHeight(now.hour)}%"><span class={{ mn: isMoonUp(now.hour) }}></span></div>

  <div class="ch">
    <h2>{t.title}</h2>
    <div class="row">
      <a class="open" href="/app/calendar">{hidden ? t.more(hidden) : t.seeWeek}</a>
      <button type="button" class="rnd w" aria-label={planner.t.common.addEvent} disabled={planner.locked} onclick={() => open({})}><Plus size={18} /></button>
    </div>
  </div>

  {#if !today.length}<p class="clear"><b>{planner.t.common.dayOff}</b>{#if !planner.locked}{t.tapToAdd}{/if}</p>{/if}
  {#each today as event (event.id)}
    {const place = $derived(places[event.id])}
    {const isDragged = $derived(dragged?.id === event.id)}
    {const start = $derived(isDragged ? dragged!.s : event.s)}
    <div
      class={['ev', { dn: event.done, past: event.e < now.hour && !isDragged, drag: isDragged, stays: !canMove(event), brought: carry?.brought.has(event.id), landing: carry?.landing === event.id }]}
      data-event={event.id}
      style:left={isDragged ? `min(calc(100% - 110px), max(10px, ${placeOfHour(start)}%))` : `${place?.left ?? 0}px`}
      style:top="{27 + (place?.row ?? 0) * 19}%"
      style:visibility={place && place.row !== null ? 'visible' : 'hidden'}
      style:--c={event.c}
    >
      {#if !event.external}
        <button type="button" class="tick" aria-label={planner.t.tasks.done(event.title)} aria-pressed={!!event.done} disabled={planner.locked} onclick={() => planner.plan.toggle(event.id)}>
          <span class="o">{#if event.done}<Check size={11} strokeWidth={3} />{/if}</span>
        </button>
      {/if}
      <button
        type="button"
        class="what"
        disabled={event.external}
        title={canMove(event) ? t.drag : undefined}
        onpointerdown={(down) => drag(down, event)}
        onkeydown={(key) => nudge(key, event)}
        onclick={() => planner.plan.open(event.id)}
      >
        <b>{event.title || planner.t.common.untitled}</b>
        <small>{f.hours(start, start + event.e - event.s)}</small>
      </button>
      <!-- The colour of its list. -->
      <i></i>
    </div>
  {/each}

  {#if dragged}
    <div class="hov on" style:left="{placeOfHour(dragged.s)}%">{f.clock(dragged.s)}</div>
  {:else if carry && carry.hour !== null}
    <div class="hov on" style:left="{placeOfHour(carry.hour)}%">{f.clock(carry.hour)}</div>
  {:else if hovered !== null}
    <div class="hov" style:left="{placeOfHour(hovered)}%">+ {f.clock(hovered)}</div>
  {/if}
  <div class="tix" aria-hidden="true">{#each HOURS as hour (hour)}<span style:left="{placeOfHour(hour)}%">{hour === NOON && f.hasHalfDays ? t.noon : f.clock(hour)}</span>{/each}</div>
</section>
{#if form}<PlanForm event={form} onclose={() => (form = null)} />{/if}
