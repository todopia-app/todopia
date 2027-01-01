<script lang="ts">
  import Check from '@lucide/svelte/icons/check';
  import Pause from '@lucide/svelte/icons/pause';
  import Play from '@lucide/svelte/icons/play';
  import X from '@lucide/svelte/icons/x';
  import { habitName } from '../../../life/domain/originals';
  import { usePlanner } from '../../../life/planner.svelte';
  import Icon from './Icon.svelte';
  import Ring from './Ring.svelte';
  import { countdown, elapsed, pause, start, type Stopwatch } from './stopwatch';

  const planner = usePlanner();
  const t = $derived(planner.t.timer);

  /** For a habit that is not counted in minutes. */
  const USUAL_MINUTES = 10;
  const MINUTE = 60_000;
  const AWAY = 5 * MINUTE;

  let habitId = $state<string | null>(null);
  let watch = $state.raw<Stopwatch>({ startedAt: null, before: 0 });
  let total = $state(MINUTE);
  let ran = $state(0);
  let startedOn = '';

  const habit = $derived(planner.s.habits.find((one) => one.id === habitId));
  const name = $derived(habit ? habitName(habit, planner.t) : '');
  const isRunning = $derived(watch.startedAt !== null);

  $effect(() =>
    planner.on('timer', ({ habitId: id }) => {
      const started = planner.s.habits.find((one) => one.id === id);
      if (!started) return;
      habitId = id;
      total = (started.unit === 'min' ? Math.max(1, started.goal - started.val) : USUAL_MINUTES) * MINUTE;
      ran = 0;
      startedOn = planner.s.day;
      watch = start({ startedAt: null, before: 0 }, Date.now());
    })
  );

  function read() {
    ran = elapsed(watch, Date.now());
    if (ran < total) return;
    planner.tick();
    // It ended while the lid was closed and another day has begun since: that day has not earned it.
    if (planner.s.day !== startedOn && ran > total + AWAY) cancel();
    else finish();
  }

  $effect(() => {
    if (!habitId || !isRunning) return;
    const ticking = setInterval(read, 1000);
    document.addEventListener('visibilitychange', read);
    return () => {
      clearInterval(ticking);
      document.removeEventListener('visibilitychange', read);
    };
  });

  function toggle() {
    watch = isRunning ? pause(watch, Date.now()) : start(watch, Date.now());
  }

  function finish() {
    if (habit) {
      planner.setHabit(habit.id, { val: Math.max(habit.val, habit.goal) });
    }
    habitId = null;
  }

  function cancel() {
    habitId = null;
  }
</script>

{#if habit}
  <div class="timer" role="group" aria-label={t.label(name)} style:--c={habit.c}>
    <Ring value={ran / total} color={habit.c} size={46} width={3.5}><Icon name={habit.icon} size={18} /></Ring>
    <div>
      <b>{name}</b>
      <span role="timer">{countdown(total - ran)}</span>
    </div>
    <button aria-label={isRunning ? t.pause : t.goOn} onclick={toggle}>
      {#if isRunning}<Pause size={16} />{:else}<Play size={16} />{/if}
    </button>
    <button class="ok" aria-label={t.finish} onclick={finish}><Check size={17} /></button>
    <button aria-label={t.cancel} onclick={cancel}><X size={16} /></button>
  </div>
{/if}
