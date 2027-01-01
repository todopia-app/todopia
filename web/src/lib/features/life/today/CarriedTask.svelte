<script lang="ts">
  import { flushSync, onDestroy, tick } from 'svelte';
  import { prefersReducedMotion } from 'svelte/motion';
  import type { Task } from '../../../life/domain/types';
  import { usePlanner } from '../../../life/planner.svelte';
  import { dragFrom } from '../pages/parts/pointer';
  import { useCarry } from './carry.svelte';

  /** The task in the hand, as the card it becomes on the day. */
  const planner = usePlanner();
  const carry = useCarry()!;
  const EASING = 'cubic-bezier(0.22, 0.8, 0.3, 1)';
  /** So near to the edge of the page, in pixels, it begins to roll. */
  const EDGE = 90;
  /** At least so much of the card stays on each side of the pointer. */
  const HOLD = 12;

  interface Point {
    x: number;
    y: number;
  }
  let flying = $state<HTMLElement>();
  /** What its card says: it stays while the card glides to its place. */
  let hour = $state.raw<number | null>(null);
  let gliding: Animation | undefined;
  let frame = 0;
  let pointer: Point = { x: 0, y: 0 };
  let at: Point = { x: 0, y: 0 };

  function moveTo(to: Point) {
    at = to;
    flying!.style.transform = `translate(${to.x}px, ${to.y}px)`;
  }
  /** Nothing is in the air any more. */
  function settle() {
    cancelAnimationFrame(frame);
    gliding?.cancel();
    gliding = undefined;
    carry.task = carry.hour = carry.landing = hour = null;
  }
  onDestroy(settle);

  const nameOf = (element: ParentNode | null | undefined) => element?.querySelector('.name span, b');
  const rowOf = (task: Task) => document.querySelector<HTMLElement>(`[data-waiting="${CSS.escape(task.id)}"]`);
  const isSeen = ({ top, bottom }: DOMRect) => bottom > 0 && top < innerHeight;

  carry.take = (down, task) => {
    if (planner.locked) return;
    const row = down.currentTarget as HTMLElement;
    const scroller = row.closest<HTMLElement>('.app');
    let grip: Point = { x: 0, y: 0 };
    /** One hand at a time: a second finger takes nothing. */
    let isMine = false;
    /** Where it was taken is no edge yet. */
    const edge = { top: 0, bottom: 0 };

    const look = () => {
      const next = carry.day?.hourAt(pointer.x, pointer.y) ?? null;
      if (next !== carry.hour) carry.hour = hour = next;
    };
    let rolled = scroller?.scrollTop ?? 0;
    const roll = () => {
      frame = requestAnimationFrame(roll);
      if (!scroller) return;
      const { top, bottom } = scroller.getBoundingClientRect();
      const by = Math.min(0, pointer.y - top - edge.top) + Math.max(0, pointer.y - bottom + edge.bottom);
      if (by) scroller.scrollTop += by / 7;
      if (scroller.scrollTop !== rolled) look();
      rolled = scroller.scrollTop;
    };

    dragFrom(down, {
      start: 'hold',
      onstart() {
        if (carry.task && !gliding) return;
        settle();
        isMine = true;
        const name = nameOf(row)!.getBoundingClientRect();
        flushSync(() => (carry.task = task));
        pointer = { x: down.clientX, y: down.clientY };
        // Its name stays where it was read; a long one is shorter on the card, which then comes under the pointer.
        const card = flying!.getBoundingClientRect();
        const own = nameOf(flying)!.getBoundingClientRect();
        const within = (value: number, size: number) => Math.min(Math.max(value, Math.min(HOLD, size / 2)), Math.max(size - HOLD, size / 2));
        grip = { x: within(pointer.x - name.left + own.left - card.left, card.width), y: within(pointer.y - name.top + own.top - card.top, card.height) };
        moveTo({ x: pointer.x - grip.x, y: pointer.y - grip.y });
        if (!prefersReducedMotion.current) flying!.firstElementChild!.animate({ opacity: [0.3, 1], transform: ['scale(0.97)', 'none'] }, { duration: 120, easing: EASING });
        if (scroller) {
          const { top, bottom } = scroller.getBoundingClientRect();
          edge.top = Math.max(0, Math.min(EDGE, pointer.y - top));
          edge.bottom = Math.max(0, Math.min(EDGE, bottom - pointer.y));
        }
        roll();
      },
      onmove(_dx, _dy, event) {
        if (!isMine) return;
        pointer = { x: event.clientX, y: event.clientY };
        moveTo({ x: pointer.x - grip.x, y: pointer.y - grip.y });
        look();
      },
      ondrop() {
        if (!isMine) return;
        // Finished or dated on another device meanwhile: there is nothing to put down.
        if (carry.hour === null || !planner.plan.later.some(({ id }) => id === task.id)) return void back(task);
        void putDown(task, carry.hour);
      },
      oncancel: () => isMine && void back(task)
    });
  };

  async function putDown(task: Task, start: number) {
    cancelAnimationFrame(frame);
    carry.hour = null;
    carry.brought.add(task.id);
    carry.landing = task.id;
    carry.day!.put(task, start);
    await tick();
    glide(carry.day?.placeOf(task.id));
  }
  /** Back to its row, if that is still in sight. */
  function back(task: Task) {
    cancelAnimationFrame(frame);
    carry.hour = hour = null;
    flushSync();
    const name = nameOf(rowOf(task))?.getBoundingClientRect();
    const own = nameOf(flying)!.getBoundingClientRect();
    glide(name && isSeen(name) ? { x: at.x + name.left - own.left, y: at.y + name.top - own.top } : undefined, [1, 0.2]);
  }
  /** To its place; without one it is gone where it was let go. */
  function glide(to: Point | undefined, opacity: number[] = [1, 1]) {
    const isStill = prefersReducedMotion.current;
    const from = flying!.style.transform;
    if (to) moveTo({ x: to.x, y: to.y });
    const duration = isStill ? 0 : to ? 200 : 140;
    gliding = flying!.animate({ transform: [from, flying!.style.transform], opacity: to ? opacity : [1, 0] }, { duration, easing: EASING, fill: 'forwards' });
    gliding.onfinish = settle;
  }
</script>

{#if carry.task}
  <div class="flying" aria-hidden="true" inert bind:this={flying}>
    <div class="ev" style:--c={carry.task.c}>
      <span class="tick"><span class="o"></span></span>
      <span class="what">
        <b>{carry.task.t || planner.t.common.untitled}</b>
        {#if hour !== null}<small>{planner.f.clock(hour)}</small>{/if}
      </span>
      {#if hour !== null}<i style:width="{Math.min(100, planner.plan.taskHours * 38)}%"></i>{/if}
    </div>
  </div>
{/if}

<style>
  .flying {
    position: fixed;
    z-index: 40;
    left: 0;
    top: 0;
    pointer-events: none;
    will-change: transform;
  }
  .flying .ev {
    position: relative;
    width: max-content;
    animation: none;
  }
  /* With less motion the app turns every transition into a very short one, and the card would follow the hand a frame late. */
  .flying,
  .flying .ev {
    transition: none !important;
  }
</style>
