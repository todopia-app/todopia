import { describe, expect, it } from 'vitest';
import { paler, twilight } from './twilight';

describe('the crossing from dark words to light ones', () => {
  it('lets clouds darken the sky only once the words are light', () => {
    for (const hour of [5, 12, 17, 17.9]) expect(twilight(hour, 17.6, 18.4)).toMatchObject({ isLight: false, dusk: 0 });
    for (const hour of [18.1, 19, 24]) expect(twilight(hour, 17.6, 18.4)).toMatchObject({ isLight: true, dusk: 1 });
    expect(twilight(18, 17.6, 18.4).dusk).toBeCloseTo(0.5);
  });

  it('makes a clouded sky paler behind dark words only', () => {
    expect(paler('#606080', { night: 0.3, dusk: 0, cover: 1 }) > '#606080').toBe(true);
    expect(paler('#606080', { night: 0.3, dusk: 1, cover: 1 })).toBe('#606080');
    expect(paler('#606080', { night: 0.3, dusk: 0, cover: 0 })).toBe('#606080');
  });

  it('keeps the hours outside it as they are', () => {
    expect(twilight(12, 17.6, 18.4).hour).toBe(12);
    expect(twilight(22, 17.6, 18.4).hour).toBe(22);
  });
});
