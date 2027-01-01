import { tick } from 'svelte';
import { clamp } from '../../../../life/domain/misc';
import { wantsLessMotion } from '../../art/pause';
import { dragFrom } from './pointer';
import type { Layout, Slot, Way } from './sorting';

export interface Sortable {
  layout: Layout;
  /** Those on screen that can change places, in order. */
  items: () => HTMLElement[];
  /** Nothing moves while it is false. */
  isOn: () => boolean;
  /** `to` is the place among all, once it has left its own. */
  put: (from: number, to: number) => void;
}

/** So far past the outermost items one can be carried. */
const SLACK = 8;

/**
 * Items that change places by pointer (a finger holds first) and by Alt + arrows. The others make room while one is
 * carried; the order changes once, when it is let go.
 */
export function useSorter({ layout, items, isOn, put }: Sortable) {
  let held = $state.raw<{ from: number; to: number; way: Way; slots: Slot[] } | null>(null);
  let wasSorted = $state(false);
  const shifts = $derived(held && layout.shifts(held.slots, held.from, held.to));

  /** The others stand where they will be; only the held one still has a little way. */
  async function drop() {
    if (!held || !shifts) return;
    const { from, to, way } = held;
    const rest = { x: way.x - shifts[from]!.x, y: way.y - shifts[from]!.y };
    if (to !== from) put(from, to);
    held = null;
    await tick();
    if (!wantsLessMotion()) items()[to]?.animate([{ transform: `translate(${rest.x}px, ${rest.y}px)` }, { transform: 'none' }], { duration: 220, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
  }

  return {
    /** The one that is carried. */
    get held() {
      return held?.from ?? null;
    },
    /** Something has moved: what grows or fades in at first must not do it again when its item changes places. */
    get wasSorted() {
      return wasSorted;
    },
    /** The `transform` of an item. */
    placeOf(i: number): string | undefined {
      const way = i === held?.from ? held.way : shifts?.[i];
      return way && (way.x || way.y) ? `translate(${way.x}px, ${way.y}px)` : undefined;
    },
    carry(down: PointerEvent, from: number) {
      if (!isOn() || items().length < 2) return;
      dragFrom(down, {
        start: 'hold',
        onstart: () => {
          wasSorted = true;
          const slots = items().map((item) => ({ left: item.offsetLeft, top: item.offsetTop, width: item.offsetWidth, height: item.offsetHeight }));
          held = { from, to: from, way: { x: 0, y: 0 }, slots };
        },
        onmove: (dx, dy) => {
          if (!held) return;
          const { slots } = held;
          const own = slots[from]!;
          const [left, top] = [Math.min(...slots.map((slot) => slot.left)), Math.min(...slots.map((slot) => slot.top))];
          const [right, bottom] = [Math.max(...slots.map((slot) => slot.left + slot.width)), Math.max(...slots.map((slot) => slot.top + slot.height))];
          const isColumn = slots.every((slot) => slot.left === own.left);
          const way = {
            x: isColumn ? 0 : clamp(dx, left - own.left - SLACK, right - own.left - own.width + SLACK),
            y: clamp(dy, top - own.top - SLACK, bottom - own.top - own.height + SLACK)
          };
          held = { ...held, way, to: layout.placeAt(slots, from, way) };
        },
        ondrop: () => void drop(),
        oncancel: () => (held = null)
      });
    },
    async nudge(key: KeyboardEvent, from: number) {
      const by = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 }[key.key];
      const to = from + (by ?? 0);
      if (!by || !key.altKey || !isOn() || !items()[to]) return;
      key.preventDefault();
      const button = key.currentTarget as HTMLElement;
      wasSorted = true;
      put(from, to);
      await tick();
      button.focus();
    }
  };
}
