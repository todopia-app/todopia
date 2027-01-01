<script lang="ts">
  import Check from '@lucide/svelte/icons/check';
  import Minus from '@lucide/svelte/icons/minus';
  import Pencil from '@lucide/svelte/icons/pencil';
  import Play from '@lucide/svelte/icons/play';
  import Plus from '@lucide/svelte/icons/plus';
  import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
  import Trash2 from '@lucide/svelte/icons/trash-2';
  import { habitProgress, isDone } from '../../../life/domain/habits';
  import { habitName } from '../../../life/domain/originals';
  import type { Habit } from '../../../life/domain/types';
  import HabitPlant from '../art/HabitPlant.svelte';
  import { usePlanner } from '../../../life/planner.svelte';
  import Icon from '../ui/Icon.svelte';
  import Menu, { type MenuItem } from '../ui/Menu.svelte';
  import Ring from '../ui/Ring.svelte';
  import { fillOf, stepOf } from './habit-step';
  import { waterHabit } from './water';

  let { habit, onedit }: { habit: Habit; onedit: (habit: Habit) => void } = $props();
  const planner = usePlanner();
  const t = $derived(planner.t.habits);
  const common = $derived(planner.t.common);
  const name = $derived(habitName(habit, planner.t));
  const id = $props.id();

  const done = $derived(isDone(habit));
  const share = $derived(Math.min(1, habit.val / habit.goal));
  const lastDays = $derived([...habit.week, done ? 1 : 0]);
  const isTimed = $derived(habit.unit === 'min');

  let menuOpen = $state(false);
  let ripple = $state.raw<{ x: number; y: number } | null>(null);
  function tap(event: MouseEvent) {
    const card = (event.currentTarget as HTMLElement).getBoundingClientRect();
    // A key press has no place of its own: the ripple starts in the middle.
    ripple = event.detail ? { x: event.clientX - card.left, y: event.clientY - card.top } : { x: card.width / 2, y: card.height / 2 };
    if (!done && waterHabit(planner.s.habits)?.id === habit.id) {
      planner.pour();
      return;
    }
    planner.setHabit(habit.id, { val: done ? 0 : habit.goal });
  }

  function step(times: number) {
    const val = habit.val + times * stepOf(habit);
    planner.setHabit(habit.id, { val });
  }

  const options = $derived<MenuItem[]>([
    {
      name: common.edit,
      icon: Pencil,
      run: () => onedit(habit)
    },
    {
      name: t.resetToday,
      icon: RotateCcw,
      run: () => {
        planner.setHabit(habit.id, { val: 0 });
      }
    },
    {
      name: common.remove,
      icon: Trash2,
      run: () => {
        planner.removeWithUndo('habits', habit.id, t.gone(name));
      }
    }
  ]);
</script>

{#snippet stepper()}
  {#if habit.goal > 1}
    <div class="stp">
      <button type="button" aria-label={t.less} onclick={() => step(-1)}><Minus size={14} /></button>
      <b>{planner.f.number(habit.val, 3)}</b>
      <button type="button" aria-label={t.more} onclick={() => step(1)}><Plus size={14} /></button>
    </div>
  {/if}
{/snippet}

<div class={['habit', { done, open: menuOpen }]} style:--c={habit.c}>
  <div class="hbg">
    <div class="fill" style:height="{fillOf(habit)}%" style:opacity={share ? 1 : 0}>
      {#if share}
        <svg class="wave" viewBox="0 0 400 16" preserveAspectRatio="none" aria-hidden="true">
          <path d="M0 8Q25 0 50 8T100 8T150 8T200 8T250 8T300 8T350 8T400 8V16H0Z" fill="var(--fill)" />
        </svg>
      {/if}
    </div>
    <div class="glow"></div>
    {#key ripple}{#if ripple && done}<span class="rip" style:left="{ripple.x}px" style:top="{ripple.y}px"></span>{/if}{/key}
  </div>
  <div class="hb">
    <b>{name}</b>
    <span id="{id}-progress">{habitProgress(habit, planner.speech)}</span>
  </div>
  <div class="wk" role="img" aria-label={t.lastSeven(lastDays.filter(Boolean).length)} title={t.streak(habit.streak)}>
    {#each lastDays as day, i (i)}<i class={{ y: day }}></i>{/each}
  </div>
  <HabitPlant type={habit.flower} color={habit.c} progress={share} />

  <button type="button" class="hit" aria-label={name} aria-pressed={done} aria-describedby="{id}-progress" disabled={planner.locked} onclick={tap}></button>

  <div class="ht">
    <Menu
      label={common.optionsFor(name)}
      trigger="dots"
      items={options}
      header={stepper}
      disabled={planner.locked}
      bind:open={
        () => menuOpen,
        (open) => {
          menuOpen = open;
        }
      }
    />
    <Ring value={share} color={habit.c} size={34} width={2.8}>
      <span class="ic">
        {#if done}
          <Check size={16} strokeWidth={2.6} />
        {:else if isTimed}
          <button type="button" class="play" aria-label={t.start(name)} disabled={planner.locked} onclick={() => planner.emit('timer', { habitId: habit.id })}><Play size={11} fill="currentColor" /></button>
        {:else}
          <Icon name={habit.icon} size={15} />
        {/if}
      </span>
    </Ring>
  </div>
</div>
