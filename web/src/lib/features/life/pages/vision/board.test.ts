import { describe, expect, it } from 'vitest';
import { seeded } from '../../../../life/domain/misc';
import type { Pin } from '../../../../life/domain/types';
import { boardHeight, droppedPin, foldFor, placeOf, raised, ratioOf, spotOf, widened } from './board';

const pin = (patch: Partial<Pin>): Pin => ({ id: 'p', x: 3, y: 34, w: 18.5, r: 0, cap: 'Sea', art: 'sea', ...patch });
const PHONE = 370;

describe('a wide board', () => {
  it('shows pins exactly where they are', () => {
    expect(spotOf(pin({}), null)).toEqual({ x: 3, y: 34, w: 18.5 });
  });

  it('keeps them inside its edges', () => {
    expect(placeOf({ x: -30, y: -5, w: 20 }, null)).toEqual({ x: -2, y: 0, w: 20 });
    expect(placeOf({ x: 99, y: 5, w: 20 }, null)).toEqual({ x: 88, y: 5, w: 20 });
  });

  it('is as tall as its lowest pin needs', () => {
    expect(boardHeight([], null)).toBe(660);
    expect(boardHeight([pin({ y: 548 })], null)).toBe(848);
  });
});

describe('a folded board', () => {
  const left = pin({ id: 'left' });
  const right = pin({ id: 'right', x: 75, y: 56, w: 22, art: 'desk' });
  const fold = foldFor([left, right], PHONE);

  it('doubles the width of a pin and hangs the right half under the left', () => {
    expect(spotOf(left, fold)).toMatchObject({ x: 6, w: 37 });
    expect(spotOf(right, fold)).toMatchObject({ x: 50, w: 44 });
    expect(spotOf(right, fold).y).toBeGreaterThan(spotOf(left, fold).y + 200);
  });

  it('starts at the top when the left half is empty', () => {
    expect(foldFor([right], PHONE).at).toBe(0);
  });

  it('has room for everything', () => {
    expect(boardHeight([], foldFor([], PHONE))).toBe(420);
    expect(boardHeight([left, right], fold)).toBeGreaterThan(spotOf(right, fold).y + 100);
  });

  it('puts a pin exactly where the finger left it', () => {
    const random = seeded(5);
    const between = (low: number, high: number) => low + random() * (high - low);
    for (let round = 0; round < 100; round++) {
      const spot = { x: between(-2, 57), y: Math.round(between(0, 1500)), w: between(18, 40) };
      const shown = spotOf({ ...left, ...placeOf(spot, fold) }, fold);
      expect(shown.x).toBeCloseTo(spot.x);
      expect(shown.y).toBeCloseTo(spot.y);
      expect(shown.w).toBeCloseTo(spot.w);
    }
  });

  it('never lets a pin leave the screen sideways', () => {
    const wide = pin({ x: 40, w: 46 });
    const spot = spotOf(wide, fold);
    expect(spot.x + spot.w).toBeLessThanOrEqual(100);
    expect(placeOf({ x: 90, y: 0, w: 37 }, fold).x).toBe(30);
  });
});

describe('pins', () => {
  it('grow and shrink within limits', () => {
    expect(widened(pin({ w: 20 }), 5, null)).toBe(25);
    expect(widened(pin({ w: 20 }), 5, { scale: 1, at: 0 })).toBe(22.5);
    expect(widened(pin({ w: 20 }), 90, null)).toBe(46);
    expect(widened(pin({ w: 20 }), -90, null)).toBe(9);
  });

  it('know the shape of their picture', () => {
    expect([ratioOf(pin({})), ratioOf(pin({ art: 'desk' })), ratioOf(pin({ ar: 2 })), ratioOf(pin({ art: undefined }))]).toEqual([0.8, 1.4, 2, 1.4]);
  });

  it('come to the top when touched', () => {
    const pins = [pin({ id: 'a' }), pin({ id: 'b' })];
    expect(raised(pins, 'a').map(({ id }) => id)).toEqual(['b', 'a']);
    expect(raised(pins, 'b')).toBe(pins);
  });

  it('land in view with what they carry', () => {
    expect(droppedPin('new', { words: 'Hello' }, () => 0.5)).toEqual({ id: 'new', x: 21, y: 90, w: 20, r: 0, words: 'Hello' });
  });
});
