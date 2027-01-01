import { describe, expect, it } from 'vitest';
import { rainTile, snowTile } from './fall';
import { FAIR, inkUnder, under, weatherIn } from './weather';

const LOOK = { s1: '#69b1e6', s2: '#b5dcf1', h1: '#b3d69a', ink: '#22365c' };
const light = (hex: string): number => [1, 3, 5].reduce((sum, at, i) => sum + parseInt(hex.slice(at, at + 2), 16) * [0.3, 0.59, 0.11][i]!, 0);
const colour = (hex: string): number => {
  const all = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
  return Math.max(...all) - Math.min(...all);
};

describe('the weather in a scene', () => {
  it('leaves a fair or unknown sky as it was drawn', () => {
    expect(weatherIn(undefined)).toEqual(FAIR);
    expect(weatherIn('made up' as never)).toEqual(FAIR);
    expect(under(LOOK, weatherIn('clear'), ['h1'], 0)).toEqual(LOOK);
  });

  it('takes the colour from the sky under clouds, not its light, and never touches the words', () => {
    const grey = under(LOOK, weatherIn('cloudy'), ['h1'], 0);
    expect(colour(grey.s1)).toBeLessThan(colour(LOOK.s1) / 2);
    expect(Math.abs(light(grey.s1) - light(LOOK.s1))).toBeLessThan(16);
    expect(grey.ink).toBe(LOOK.ink);
  });

  it('lays snow on the land and darkens the sky behind the flakes', () => {
    const snowy = under(LOOK, weatherIn('snow'), ['h1'], 0);
    expect(light(snowy.h1)).toBeGreaterThan(light(LOOK.h1));
    expect(light(snowy.s2)).toBeLessThan(light(LOOK.s2));
  });

  it('turns the words light where clouds make the evening too dark for dark ones', () => {
    const cloudy = weatherIn('cloudy');
    expect(inkUnder('#22365c', '#4a5570', FAIR)).toBe('#22365c');
    expect(inkUnder('#22365c', '#4a5570', cloudy)).toBe('#ffffff');
    expect(inkUnder('#22365c', '#b5dcf1', cloudy)).toBe('#22365c');
  });

  it('draws the same drops every time', () => {
    expect(rainTile(3, 5, true, '#ffffff')).toEqual(rainTile(3, 5, true, '#ffffff'));
    expect(decodeURIComponent(snowTile(4, 12, 2, '#ffffff').image).match(/<circle/g)).toHaveLength(12);
  });
});
