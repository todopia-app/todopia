<script lang="ts">
  import ArrowDown from '@lucide/svelte/icons/arrow-down';
  import ArrowUp from '@lucide/svelte/icons/arrow-up';
  import Check from '@lucide/svelte/icons/check';
  import Clock from '@lucide/svelte/icons/clock';
  import Pencil from '@lucide/svelte/icons/pencil';
  import Trash2 from '@lucide/svelte/icons/trash-2';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import { onDestroy, untrack } from 'svelte';
  import type { TodayTask } from '../../../life/plan';
  import { usePlanner } from '../../../life/planner.svelte';
  import { isEnter } from '../ui/keys';
  import Menu, { type MenuItem } from '../ui/Menu.svelte';
  import Later from './Later.svelte';
  import { shuffle, stood, type Stood } from './shuffle';

  const planner = usePlanner();
  const t = $derived(planner.t.tasks);
  const id = $props.id();
  const SUNRAYS = Array.from({ length: 9 }, (_, i) => -80 + i * 20);
  const ROOM = 3;

  /* ---------- What stands in the rows ---------- */

  interface Row {
    key: string;
    task: TodayTask;
  }
  /** The order while one is dragged: written once, where it is let go. */
  let order = $state.raw<string[] | null>(null);
  /**
   * The rows as they were when one of them was ticked. They stay a moment: the check is seen, and the next row is still
   * under the pointer of someone who ticks several. One of a series has another id once it is done.
   */
  let kept = $state.raw<{ key: string; id: string }[] | null>(null);
  const rows = $derived.by((): Row[] => {
    const { three, finished } = planner.plan;
    if (kept) {
      return kept.flatMap(({ key, id }) => {
        const task = finished.find((one) => one.id === id) ?? three.find((one) => one.id === id || one.id === key);
        return task ? [{ key, task }] : [];
      });
    }
    const shown = order ? [...three].sort((a, b) => order!.indexOf(a.id) - order!.indexOf(b.id)) : three;
    return shown.map((task) => ({ key: task.id, task }));
  });
  const first = $derived(rows.find(({ task }) => !task.done)?.task);
  const finished = $derived(planner.plan.finished.filter((task) => !rows.some((row) => row.task.id === task.id)));
  /** As many finished ones are seen; of more the last two, and the rest behind a button. */
  const FINISHED_SHOWN = 3;
  let isUnfolded = $state(false);
  const folded = $derived(finished.length > FINISHED_SHOWN ? finished.length - FINISHED_SHOWN + 1 : 0);

  const left = $derived(planner.plan.three.length + planner.plan.more);
  const all = $derived(left + planner.plan.finished.length);

  /* ---------- A finished one makes room ---------- */

  /** So long the check is seen before the rows move, and so long the pointer rests first. */
  const SEEN_MS = 600;
  const REST_MS = 250;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let due = 0;
  function settleIn(ms: number) {
    due = Math.max(due, performance.now() + ms);
    clearTimeout(timer);
    timer = setTimeout(settle, due - performance.now());
  }
  function settle() {
    clearTimeout(timer);
    kept = null;
    due = 0;
  }
  onDestroy(() => clearTimeout(timer));

  let card: HTMLElement;
  let before: Stood | undefined;
  $effect.pre(() => {
    void [rows, finished, isUnfolded];
    before = untrack(() => (card && !order ? stood(card) : undefined));
  });
  $effect(() => {
    void [rows, finished, isUnfolded];
    untrack(() => before && !order && shuffle(card, before));
  });

  let openMenu = $state<string | null>(null);
  let renamed = $state<string | null>(null);
  let draft = $state('');
  /** The task held by the mouse. */
  let held: string | null = null;

  function toggle({ key, task }: Row) {
    const stand = rows.map((row) => ({ key: row.key, id: row.task.id }));
    const were = new Set(planner.plan.finished.map((one) => one.id));
    planner.plan.toggle(task.id);
    const ticked = planner.plan.finished.find((one) => !were.has(one.id));
    kept = stand.map((row) => (row.key === key && ticked ? { key, id: ticked.id } : row));
    settleIn(SEEN_MS);
  }
  function add(event: SubmitEvent) {
    event.preventDefault();
    const title = draft.trim();
    draft = '';
    if (!title) return;
    settle();
    planner.plan.addToday(title);
  }
  function rename(task: TodayTask, input: HTMLInputElement) {
    const title = input.value.trim();
    renamed = null;
    if (!title || title === task.t) return;
    planner.plan.rename(task.id, title);
  }
  /** Put the task where another one is; the ones between move over. */
  const place = (id: string, to: number) => planner.plan.place(id, to);
  function dragStart(task: TodayTask) {
    settle();
    held = task.id;
  }
  function dragOver(event: DragEvent, to: number) {
    if (!held) return;
    event.preventDefault();
    if (rows[to]?.key === held || !planner.plan.canPlace(held, to)) return;
    const others = rows.map(({ key }) => key).filter((key) => key !== held);
    order = [...others.slice(0, to), held, ...others.slice(to)];
  }
  /** `none`: let go outside, or taken back with Esc. */
  function dragEnd(event: DragEvent) {
    const to = event.dataTransfer?.dropEffect === 'none' ? -1 : (order?.indexOf(held ?? '') ?? -1);
    const id = held;
    held = order = null;
    if (id && to >= 0 && planner.plan.three[to]?.id !== id) place(id, to);
  }

  function optionsFor(task: TodayTask): MenuItem[] {
    const { three, canPlace } = planner.plan;
    const i = task.done ? -1 : three.findIndex(({ id }) => id === task.id);
    const canMove = (to: number) => i >= 0 && to >= 0 && to < three.length && canPlace(task.id, to);
    return [
      { name: planner.t.common.edit, icon: Pencil, run: () => planner.plan.open(task.id) },
      ...(canMove(i - 1) ? [{ name: t.moveUp, icon: ArrowUp, run: () => place(task.id, i - 1) }] : []),
      ...(canMove(i + 1) ? [{ name: t.moveDown, icon: ArrowDown, run: () => place(task.id, i + 1) }] : []),
      ...(task.done
        ? []
        : [
            {
              name: t.doLater,
              icon: Clock,
              run: () => planner.plan.move(task.id, 'later')
            }
          ]),
      {
        name: planner.t.common.remove,
        icon: Trash2,
        run: () => planner.plan.remove(task.id)
      }
    ];
  }
</script>

{#snippet options(task: TodayTask)}
  <Menu
    label={planner.t.common.optionsFor(task.t)}
    trigger="tm"
    items={optionsFor(task)}
    disabled={planner.locked}
    bind:open={
      () => openMenu === task.id,
      (open) => {
        if (open || openMenu === task.id) openMenu = open ? task.id : null;
      }
    }
  />
{/snippet}

<!-- svelte-ignore a11y_no_static_element_interactions -->
<section class={['card top3', { few: all && rows.length < ROOM - 1 }]} bind:this={card} onpointermove={(event) => kept && event.pointerType === 'mouse' && settleIn(REST_MS)}>
  <div class="ch">
    <div>
      <h2>{t.title}</h2>
      {#if all}<p>{left ? t.left(left) : t.allDone}</p>{/if}
    </div>
    <!-- The sun comes up with every task. -->
    <svg class="rise" width="50" viewBox="0 0 60 34" style:--k={all ? 1 - left / all : 0} aria-hidden="true">
      <g class="rs">
        <circle cx="30" cy="30" r="11" fill="#f0b53c" />
        {#each SUNRAYS as turn (turn)}<path transform="rotate({turn} 30 30)" d="M30 15V8" stroke="#f0b53c" stroke-width="2.2" stroke-linecap="round" />{/each}
      </g>
      <path d="M4 31.5H56" stroke="#d8a546" stroke-width="1.8" stroke-linecap="round" />
    </svg>
  </div>
  {#each rows as row, i (row.key)}
    {const task = $derived(row.task)}
    <!-- Dragging is for a mouse; the menu moves tasks for everyone. -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      class={['task', { done: task.done, first: task === first, open: openMenu === task.id }]}
      data-row={task.id}
      draggable={renamed !== task.id && !task.done && !planner.locked}
      ondragstart={() => dragStart(task)}
      ondragover={(event) => dragOver(event, i)}
      ondrop={(event) => event.preventDefault()}
      ondragend={dragEnd}
    >
      <i aria-hidden="true">{#if task.done}<span class="ck"><Check size={15} strokeWidth={2.6} /></span>{:else}{i + 1}{/if}</i>
      {#if renamed === task.id}
        <!-- svelte-ignore a11y_autofocus -->
        <input
          autofocus
          aria-label={t.task}
          value={task.t}
          onblur={(event) => rename(task, event.currentTarget)}
          onkeydown={(event) => isEnter(event) && event.currentTarget.blur()}
        />
      {:else}
        <button type="button" class="hit" aria-label={task.t} aria-describedby={task.s === undefined ? undefined : `${id}-${i}-at`} aria-pressed={!!task.done} disabled={planner.locked} onclick={() => toggle(row)}></button>
        <span class="tt"><span>{task.t}</span></span>
        {#if task.s !== undefined}<span class="at" id="{id}-{i}-at">{planner.f.clock(task.s)}</span>{/if}
      {/if}
      {@render options(task)}
    </div>
  {/each}
  {#if rows.length < ROOM}
    <form class="task new" data-row="new" onsubmit={add}>
      <i aria-hidden="true">{rows.length + 1}</i>
      <input placeholder={t.add} aria-label={t.add} enterkeyhint="done" disabled={planner.locked} bind:value={draft} />
    </form>
  {/if}
  {#if !all}
    {#each { length: ROOM - 1 }, i (i)}<div class="task waiting" aria-hidden="true"><i>{i + 2}</i></div>{/each}
  {/if}
  {#if finished.length}
    <div class="finished" id="{id}-finished" data-below>
      {#each folded && !isUnfolded ? finished.slice(0, -folded) : finished as task (task.id)}
        <div class={['fin', { open: openMenu === task.id }]} data-row={task.id} data-small>
          <Check size={14} strokeWidth={2.2} aria-hidden="true" />
          <button type="button" class="hit" aria-label={task.t} aria-pressed="true" disabled={planner.locked} onclick={() => planner.plan.toggle(task.id)}></button>
          <span>{task.t}</span>
          {@render options(task)}
        </div>
      {/each}
      {#if folded}
        <button type="button" class="lath" aria-expanded={isUnfolded} aria-controls="{id}-finished" onclick={() => (isUnfolded = !isUnfolded)}>
          {planner.t.schedule.more(folded)}<ChevronDown size={14} class={isUnfolded ? 'up' : ''} />
        </button>
      {/if}
    </div>
  {/if}
  <Later />
</section>
