import { describe, expect, it } from 'vitest';
import { COLUMN, GRID, type Slot } from './sorting';

const at = (left: number, top: number, height = 40): Slot => ({ left, top, width: 100, height });
const down = (y: number) => ({ x: 0, y });

describe('a row that is carried in a column', () => {
  // The last has no bar and is lower.
  const ROWS = [at(0, 0), at(0, 50), at(0, 100), at(0, 150, 20)];

  it('takes a place once its edge is over the middle of the row there', () => {
    expect([0, 29, 31, 79, 81, 500].map((y) => COLUMN.placeAt(ROWS, 0, down(y)))).toEqual([0, 0, 1, 1, 2, 3]);
    expect([-9, -31, -500].map((y) => COLUMN.placeAt(ROWS, 3, down(y)))).toEqual([3, 2, 0]);
  });

  it('has the others make exactly its own room, and comes to rest where they leave it', () => {
    expect(COLUMN.shifts(ROWS, 0, 2).map(({ y }) => y)).toEqual([100, -50, -50, 0]);
    expect(COLUMN.shifts(ROWS, 3, 1).map(({ y }) => y)).toEqual([0, 30, 30, -100]);
    expect(COLUMN.shifts(ROWS, 1, 1).map(({ y }) => y)).toEqual([0, 0, 0, 0]);
  });
});

describe('a cell that is carried in a grid', () => {
  // Three in a row, two in the next.
  const CELLS = [at(0, 0), at(110, 0), at(220, 0), at(0, 50), at(110, 50)];

  it('takes the nearest place', () => {
    expect(GRID.placeAt(CELLS, 0, { x: 50, y: 0 })).toBe(0);
    expect(GRID.placeAt(CELLS, 0, { x: 60, y: 0 })).toBe(1);
    expect(GRID.placeAt(CELLS, 4, { x: -115, y: -60 })).toBe(0);
  });

  it('sends the others on by one place, over the end of a row too', () => {
    expect(GRID.shifts(CELLS, 3, 1)).toEqual([
      { x: 0, y: 0 },
      { x: 110, y: 0 },
      { x: -220, y: 50 },
      { x: 110, y: -50 },
      { x: 0, y: 0 }
    ]);
  });
});
