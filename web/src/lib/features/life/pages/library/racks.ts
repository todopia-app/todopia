import type { Book } from '../../../../life/domain/types';

export type Shelf = Book['shelf'];

/** A place between the books of a shelf: before the book that stands at `index` now. */
export interface Place {
  shelf: Shelf;
  index: number;
}

/** Where the held book would stand, if it went to this place: the middle of the book across, the middle of its board's row down. */
export interface Slot extends Place {
  x: number;
  y: number;
  /** Where its shelf begins and ends across: two may stand side by side. */
  from: number;
  to: number;
}

export interface Rack {
  shelf: Shelf;
  /** Where its first book stands. */
  left: number;
  top: number;
  /** The room for books on one board, and what stays free between two of them. */
  width: number;
  gap: number;
  /** From one board to the next. */
  pitch: number;
}

/**
 * Every place the held book could take on a rack whose other books are `others` wide. Each is where the book itself would
 * then stand, so it can be chosen by what lies nearest, and the choice never moves the places it is made from.
 * `own.book` is the book alone, `own.stand` all it takes on the board.
 */
export function slotsOf(rack: Rack, others: readonly number[], own: { book: number; stand: number }): Slot[] {
  let x = 0;
  let row = 0;
  /** Books go on along the board, and to the next one when they no longer fit. */
  const fit = (width: number) => (x > 0 && x + width > rack.width + 0.5 ? { x: 0, row: row + 1 } : { x, row });
  const slots: Slot[] = [];
  for (let index = 0; index <= others.length; index++) {
    const at = fit(own.stand);
    slots.push({ shelf: rack.shelf, index, x: rack.left + at.x + own.book / 2, y: rack.top + (at.row + 0.5) * rack.pitch, from: rack.left, to: rack.left + rack.width });
    if (index === others.length) break;
    ({ x, row } = fit(others[index]!));
    x += others[index]! + rack.gap;
  }
  return slots;
}

/** So much nearer another place has to be before the book leaves the one it has: a hand on a border does not make the books tremble. */
const STAY = { across: 12, down: 24 };

/** The place for a book held with its middle at `x`, `y`: first the nearest board, then the nearest place on it. */
export function nearest(slots: readonly Slot[], x: number, y: number, now: Place): Slot | undefined {
  const current = slots.find(({ shelf, index }) => shelf === now.shelf && index === now.index);
  const choose = (among: readonly Slot[], away: (slot: Slot) => number, stay: number) => {
    const best = among.reduce<Slot | undefined>((best, slot) => (best && away(best) <= away(slot) ? best : slot), undefined);
    return best && current && among.includes(current) && away(current) - away(best) < stay ? current : best;
  };
  const board = choose(slots, (slot) => Math.abs(slot.y - y), STAY.down);
  const level = slots.filter((slot) => board && Math.abs(slot.y - board.y) < 1);
  // Of two shelves at one height it is the one the book is over, however far from its last book.
  const side = choose(level, ({ from, to }) => Math.max(0, from - x, x - to), STAY.across);
  return choose(level.filter((slot) => slot.shelf === side?.shelf), (slot) => Math.abs(slot.x - x), STAY.across);
}

export const SHELF_ORDER: readonly Shelf[] = ['now', 'want', 'done'];

/** Where the arrow keys take a book: along its shelf, or to the shelf above or below; undefined at an end. */
export function placeByKey(key: string, from: Place, count: number): Place | undefined {
  if (key === 'ArrowLeft') return from.index > 0 ? { ...from, index: from.index - 1 } : undefined;
  if (key === 'ArrowRight') return from.index < count - 1 ? { ...from, index: from.index + 1 } : undefined;
  const step = { ArrowUp: -1, ArrowDown: 1 }[key];
  const shelf = step && SHELF_ORDER[SHELF_ORDER.indexOf(from.shelf) + step];
  return shelf ? { shelf, index: 0 } : undefined;
}
