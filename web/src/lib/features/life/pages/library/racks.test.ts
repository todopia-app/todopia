import { describe, expect, it } from 'vitest';
import { nearest, placeByKey, slotsOf, type Place, type Rack, type Slot } from './racks';

/** A shelf that holds four books of 80 with 20 between them on one board, each board 200 below the last. */
const want: Rack = { shelf: 'want', left: 10, top: 1000, width: 400, gap: 20, pitch: 200 };
const own = { book: 80, stand: 80 };
const at = (slots: Slot[]) => slots.map(({ x, y }) => [x, y]);

describe('the places for a held book', () => {
  it('are where the book itself would stand, one more than there are books', () => {
    expect(at(slotsOf(want, [80, 80], own))).toEqual([[50, 1100], [150, 1100], [250, 1100]]);
    expect(slotsOf(want, [80, 80], own).map(({ shelf, index }) => [shelf, index])).toEqual([['want', 0], ['want', 1], ['want', 2]]);
  });
  it('have the size of this shelf, whatever the others take', () => {
    expect(at(slotsOf(want, [30, 130], { book: 100, stand: 150 }))).toEqual([[60, 1100], [110, 1100], [260, 1100]]);
  });
  it('go on along the next board when the one above is full', () => {
    expect(at(slotsOf(want, [80, 80, 80, 80, 80], own))).toEqual([[50, 1100], [150, 1100], [250, 1100], [350, 1100], [50, 1300], [150, 1300]]);
    // The wide one does not fit any more, though a narrow one still did.
    expect(at(slotsOf(want, [80, 80, 80, 40], { book: 90, stand: 90 })).at(-1)).toEqual([55, 1300]);
  });
  it('are one on an empty shelf', () => expect(at(slotsOf(want, [], own))).toEqual([[50, 1100]]));
});

describe('the place under a held book', () => {
  const now = slotsOf({ ...want, shelf: 'now', top: 700 }, [], own);
  const slots = [...now, ...slotsOf(want, [80, 80, 80, 80, 80], own)];
  const of = (x: number, y: number, from: Place) => {
    const { shelf, index } = nearest(slots, x, y, from)!;
    return `${shelf} ${index}`;
  };
  const first = { shelf: 'want', index: 0 } as const;

  it('is the nearest one on the nearest board', () => {
    expect([-500, 50, 140, 260, 9999].map((x) => of(x, 1100, first))).toEqual(['want 0', 'want 0', 'want 1', 'want 2', 'want 3']);
    expect(of(9999, 1290, first)).toBe('want 5');
    expect(of(9999, 9999, first)).toBe('want 5');
    expect(of(300, -50, first)).toBe('now 0');
  });
  it('does not change to and fro on a border', () => {
    for (const x of [97, 100, 103]) {
      expect(of(x, 1100, { shelf: 'want', index: 0 })).toBe('want 0');
      expect(of(x, 1100, { shelf: 'want', index: 1 })).toBe('want 1');
    }
    // Half way between the shelves.
    for (const y of [945, 950, 955]) {
      expect(of(50, y, { shelf: 'now', index: 0 })).toBe('now 0');
      expect(of(50, y, first)).toBe('want 0');
    }
    expect(of(112, 1100, first)).toBe('want 1');
  });
  it('on two shelves side by side is on the one it is over', () => {
    const left = { ...want, width: 400 };
    const right: Rack = { ...want, shelf: 'done', left: 430, width: 500 };
    const both = [...slotsOf(left, [80], own), ...slotsOf(right, [30], own)];
    const over = (x: number, from: Place) => nearest(both, x, 1100, from)!.shelf;
    expect(over(390, first)).toBe('want');
    expect(over(900, first)).toBe('done');
    expect(over(450, first)).toBe('done');
    // Between them it stays where it was.
    for (const x of [415, 420]) expect([over(x, first), over(x, { shelf: 'done', index: 0 })]).toEqual(['want', 'done']);
  });
  it('is found again when the place it had is gone', () => expect(of(150, 1100, { shelf: 'done', index: 7 })).toBe('want 1'));
});

describe('arrow keys', () => {
  it('take a book along its shelf, to its ends', () => {
    expect(placeByKey('ArrowLeft', { shelf: 'want', index: 1 }, 3)).toEqual({ shelf: 'want', index: 0 });
    expect(placeByKey('ArrowRight', { shelf: 'want', index: 1 }, 3)).toEqual({ shelf: 'want', index: 2 });
    expect(placeByKey('ArrowLeft', { shelf: 'want', index: 0 }, 3)).toBeUndefined();
    expect(placeByKey('ArrowRight', { shelf: 'want', index: 2 }, 3)).toBeUndefined();
  });
  it('take it to the shelf above and below, first', () => {
    expect(placeByKey('ArrowDown', { shelf: 'now', index: 1 }, 2)).toEqual({ shelf: 'want', index: 0 });
    expect(placeByKey('ArrowUp', { shelf: 'done', index: 4 }, 9)).toEqual({ shelf: 'want', index: 0 });
    expect(placeByKey('ArrowUp', { shelf: 'now', index: 0 }, 2)).toBeUndefined();
    expect(placeByKey('ArrowDown', { shelf: 'done', index: 0 }, 2)).toBeUndefined();
  });
  it('are the only ones', () => expect(placeByKey('Enter', { shelf: 'now', index: 0 }, 2)).toBeUndefined());
});
