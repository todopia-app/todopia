<script lang="ts">
  import ArrowUp from '@lucide/svelte/icons/arrow-up';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import Circle from '@lucide/svelte/icons/circle';
  import Plus from '@lucide/svelte/icons/plus';
  import X from '@lucide/svelte/icons/x';
  import type { Task } from '../../../life/domain/types';
  import { usePlanner } from '../../../life/planner.svelte';
  import { useCarry } from './carry.svelte';

  /** What did not fit into today's three waits here. */
  const planner = usePlanner();
  const carry = useCarry();
  const t = $derived(planner.t.tasks);
  const id = $props.id();
  const waiting = $derived(planner.plan.later);
  const isTodayFull = $derived(planner.plan.three.length >= 3);

  let isOpen = $state(false);
  let draft = $state('');

  function toggle() {
    isOpen = !isOpen;
  }
  function add(event: SubmitEvent) {
    event.preventDefault();
    const title = draft.trim();
    draft = '';
    if (!title) return;
    planner.plan.addLater(title);
  }
  function finish(task: Task) {
    planner.plan.toggle(task.id);
  }
  function bringToToday(task: Task) {
    planner.plan.move(task.id, 'today');
  }
  function remove(task: Task) {
    planner.plan.remove(task.id);
  }
</script>

{#if waiting.length || isTodayFull}
  <div class="lat">
    <button type="button" class="lath" aria-expanded={isOpen} aria-controls="{id}-list" onclick={toggle}>
      {t.later}{#if waiting.length}<span>{waiting.length}</span>{/if}
      <ChevronDown size={14} class={isOpen ? 'up' : ''} />
    </button>
    {#if isOpen}
      <div class="latl" id="{id}-list">
        {#if isTodayFull && waiting.length}<p>{t.makeRoom}</p>{/if}
        {#each waiting as task (task.id)}
          <!-- The mouse and the finger carry it onto the day; its name opens it, and there it gets a time as well. -->
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <div class={{ away: carry?.task?.id === task.id }} data-waiting={task.id} onpointerdown={(down) => carry?.take?.(down, task)}>
            <button type="button" aria-label={t.done(task.t)} disabled={planner.locked} onclick={() => finish(task)}><Circle size={16} /></button>
            <button type="button" class="name" onclick={() => planner.plan.open(task.id)}><span>{task.t || planner.t.common.untitled}</span></button>
            {#if !isTodayFull}<button type="button" aria-label={t.toTodayLabel(task.t)} title={t.toToday} disabled={planner.locked} onclick={() => bringToToday(task)}><ArrowUp size={15} /></button>{/if}
            <button type="button" aria-label={t.removeLabel(task.t)} title={planner.t.common.remove} disabled={planner.locked} onclick={() => remove(task)}><X size={15} /></button>
          </div>
        {/each}
        <form onsubmit={add}><Plus size={16} /><input placeholder={t.addLater} aria-label={t.addLater} enterkeyhint="done" disabled={planner.locked} bind:value={draft} /></form>
      </div>
    {/if}
  </div>
{/if}
