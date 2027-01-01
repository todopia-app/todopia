<script lang="ts">
  import { untrack } from 'svelte';
  import { newHabit, PALETTE } from '../../../life/domain/habits';
  import { habitName } from '../../../life/domain/originals';
  import type { DayPart, FlowerId, Habit } from '../../../life/domain/types';
  import { mix, WHITE } from '../art/colour';
  import HabitPlant from '../art/HabitPlant.svelte';
  import { usePlanner } from '../../../life/planner.svelte';
  import { areaItems } from '../ui/areas';
  import Icon from '../ui/Icon.svelte';
  import { HABIT_ICONS } from '../ui/icons';
  import Modal from '../ui/Modal.svelte';
  import Select from '../ui/Select.svelte';

  /** A habit with an id is changed; anything else is the start of a new one. */
  let { habit, onclose }: { habit: Partial<Habit>; onclose: () => void } = $props();
  const planner = usePlanner();
  const t = $derived(planner.t.habitForm);
  const common = $derived(planner.t.common);

  const isNew = $derived(!habit.id);
  let draft = $state(untrack(() => ({ ...newHabit(planner.s.habits.length, { name: '' }), ...habit })));
  /** Empty while the number is being retyped. */
  let goal = $state<number | null>(untrack(() => draft.goal));
  /** A name of ours is shown in the person's language. Saved untouched it stays what it was, and goes on changing with the language. */
  const shownName = untrack(() => habitName({ id: '', name: '', ...habit }, planner.t));
  let typed = $state(shownName);
  const name = $derived(typed.trim());

  const FLOWERS: FlowerId[] = ['daisy', 'tulip', 'cosmos', 'pansy', 'bell', 'spire', 'poppy'];
  const PARTS: DayPart[] = ['Morning', 'Day', 'Evening'];
  const UNITS = ['', 'min', 'pages', 'glasses', 'steps', 'hours'] as const;
  const units = $derived.by(() => {
    const ours = UNITS.map((unit): [string, string] => [unit, t.units[unit]]);
    return ours.some(([unit]) => unit === draft.unit) ? ours : [...ours, [draft.unit, draft.unit] satisfies [string, string]];
  });

  function save(event: SubmitEvent) {
    event.preventDefault();
    if (!name) return;
    const { icon, c, flower, area, when, unit } = draft;
    const changes = { name: habit.name !== undefined && typed === shownName ? habit.name : name, icon, c, flower, area, when, unit };
    const newGoal = Math.max(1, Math.round(goal ?? 1));
    if (habit.id) {
      planner.upd('habits', habit.id, changes);
      // Through the store's own rule: a lower goal can finish today, a higher one can reopen it.
      planner.setHabit(habit.id, { goal: newGoal });
    } else {
      planner.addHabit({ ...changes, goal: newGoal });
    }
    onclose();
  }
</script>

<Modal {onclose} label={isNew ? t.newTitle : t.editTitle}>
  <h2>{isNew ? t.newTitle : t.editTitle}</h2>
  <form onsubmit={save}>
    <div class="plantrow">
      <div class="pv" style:--tint={mix(draft.c, WHITE, 0.74)}><HabitPlant type={draft.flower} color={draft.c} size={86} /></div>
      <div class="flds">
        <!-- svelte-ignore a11y_autofocus -->
        <input autofocus placeholder={t.name} aria-label={t.name} bind:value={typed} />
        <div class="row">
          <input type="number" min="1" inputmode="numeric" aria-label={t.howMuch} bind:value={goal} />
          <Select label={t.unit} items={units} bind:value={draft.unit} />
        </div>
        <div class="row">
          <Select label={common.lifeArea} items={areaItems(planner.t.areas)} bind:value={draft.area} />
          <Select label={common.partOfTheDay} items={PARTS.map((part) => [part, t.parts[part]] as const)} bind:value={draft.when} />
        </div>
      </div>
    </div>

    <p class="label">{t.flower}</p>
    <div class="picks" role="group" aria-label={t.flower}>
      {#each FLOWERS as flower, i (flower)}
        <button type="button" class={{ on: draft.flower === flower }} aria-label="{t.flower} {i + 1}" aria-pressed={draft.flower === flower} onclick={() => (draft.flower = flower)}>
          <HabitPlant type={flower} color={draft.c} size={34} />
        </button>
      {/each}
    </div>

    <p class="label">{common.colour}</p>
    <div class="picks sw" role="group" aria-label={common.colour}>
      {#each PALETTE as color, i (color)}
        <button type="button" class={{ on: draft.c === color }} aria-label={t.colours[i]} aria-pressed={draft.c === color} style:background={color} onclick={() => (draft.c = color)}></button>
      {/each}
    </div>

    <p class="label">{t.icon}</p>
    <div class="picks ics" role="group" aria-label={t.icon}>
      {#each HABIT_ICONS as [icon] (icon)}
        <button type="button" class={{ on: draft.icon === icon }} aria-label={t.icons[icon]} aria-pressed={draft.icon === icon} onclick={() => (draft.icon = icon)}><Icon name={icon} /></button>
      {/each}
    </div>

    <div class="row end"><button class="btn" disabled={!name || planner.locked}>{isNew ? t.plant : common.save}</button></div>
  </form>
</Modal>
