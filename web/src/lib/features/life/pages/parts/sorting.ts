/** An item of a list as it lay when one was taken hold of. */
export interface Slot {
  left: number;
  top: number;
  width: number;
  height: number;
}
export interface Way {
  x: number;
  y: number;
}
/** How the items of a list lie, and so where one goes that is carried. */
export interface Layout {
  /** The place the item `from` takes when it is carried by `way`. */
  placeAt: (slots: readonly Slot[], from: number, way: Way) => number;
  /** How far each lies from its old place once `from` stands at `to`; the held one's own is where it comes to rest. */
  shifts: (slots: readonly Slot[], from: number, to: number) => Way[];
}

const middle = ({ left, top, width, height }: Slot): Way => ({ x: left + width / 2, y: top + height / 2 });

/** One under another, of any height. An item is passed once the leading edge has crossed its middle. */
export const COLUMN: Layout = {
  placeAt(slots, from, { y }) {
    const held = slots[from]!;
    if (y > 0) return from + slots.slice(from + 1).filter((slot) => held.top + held.height + y > middle(slot).y).length;
    return from - slots.slice(0, from).filter((slot) => held.top + y < middle(slot).y).length;
  },
  shifts(slots, from, to) {
    const gap = slots.length > 1 ? slots[1]!.top - slots[0]!.top - slots[0]!.height : 0;
    const tall = (some: readonly Slot[]) => some.reduce((sum, { height }) => sum + height + gap, 0);
    const room = slots[from]!.height + gap;
    return slots.map((_, i) => {
      if (i === from) return { x: 0, y: to > from ? tall(slots.slice(from + 1, to + 1)) : 0 - tall(slots.slice(to, from)) };
      if (i > from && i <= to) return { x: 0, y: -room };
      return { x: 0, y: i < from && i >= to ? room : 0 };
    });
  }
};

/** Side by side in rows, all of one size; in a single column it is a list as well. The nearest place takes it. */
export const GRID: Layout = {
  placeAt(slots, from, way) {
    const held = middle(slots[from]!);
    const far = slots.map((slot) => Math.hypot(middle(slot).x - held.x - way.x, middle(slot).y - held.y - way.y));
    return far.indexOf(Math.min(...far));
  },
  shifts(slots, from, to) {
    return slots.map((slot, i) => {
      const at = i === from ? to : i > from && i <= to ? i - 1 : i < from && i >= to ? i + 1 : i;
      return { x: slots[at]!.left - slot.left, y: slots[at]!.top - slot.top };
    });
  }
};
