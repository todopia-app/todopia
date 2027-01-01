import { describe, expect, it } from 'vitest';
import { newHabit } from '../../../../life/domain/habits';
import { seeded } from '../../../../life/domain/misc';
import { ButterflyFlight, type Pose } from './butterfly';
import { landingSpots, MOST_PLANTS, plantHabits } from './plants';
import { contrastRatio } from '../../../../ui/contrast';
import { inkUnder, under, weatherIn } from '../weather';
import { behindWords, greeting, LIGHT_INK, skyAt, skyStyle } from './sky';

describe('the sky', () => {
  it('is day at noon and night at midnight', () => {
    expect(skyAt(12)).toMatchObject({ night: 0, isDay: true });
    expect(skyAt(24)).toMatchObject({ night: 1, isDay: false });
    expect(skyAt(24).colours.s1).toBe('#0f1843');
  });
  it('carries its words in every minute and under every sky: dark ones turn light at once, once an evening', () => {
    const rgba = (hex: string) => ({ r: parseInt(hex.slice(1, 3), 16) / 255, g: parseInt(hex.slice(3, 5), 16) / 255, b: parseInt(hex.slice(5, 7), 16) / 255, a: 1 });
    for (const weather of (['clear', 'cloudy', 'fog', 'rain', 'snow'] as const).map(weatherIn)) {
      let turns = 0;
      let wasLight = false;
      for (let time = 5; time <= 24; time += 0.05) {
        const { night, colours } = skyAt(time);
        const sky = behindWords(under(colours, weather, [], night));
        const ink = inkUnder(colours.ink, sky, weather, LIGHT_INK);
        // Large words: WCAG asks for 3, and where the two meet neither reaches it on every sky.
        expect(contrastRatio(rgba(ink), rgba(sky)), `at ${time.toFixed(2)}`).toBeGreaterThan(2.8);
        if ((ink === LIGHT_INK) !== wasLight && time > 12) turns++;
        wasLight = ink === LIGHT_INK;
      }
      expect(turns).toBe(1);
    }
  });
  it('changes without jumps, and stays the same outside the day', () => {
    for (let time = 5; time < 24; time += 0.05) expect(Math.abs(skyAt(time + 0.05).night - skyAt(time).night)).toBeLessThan(0.03);
    expect(skyAt(-3)).toEqual(skyAt(5));
    expect(skyAt(99)).toEqual(skyAt(24));
  });
  it('carries the sun from one shore to the other', () => {
    expect(skyAt(6).x).toBeLessThan(skyAt(12).x);
    expect(skyAt(12).y).toBeLessThan(skyAt(6).y);
    expect(skyAt(12).x).toBeLessThan(skyAt(19).x);
  });
  it('is written as custom properties', () => {
    expect(skyStyle(skyAt(24))).toMatch(/^--n:1\.000;--sx:920\.8px;--sy:102\.6px;--s1:#0f1843;/);
  });
  it('greets by the hour', () => expect([8, 14, 19, 23].map(greeting)).toEqual(['Hello', 'Good afternoon', 'Easy evening', 'Sleep well']));
});

describe('plants', () => {
  const habits = (count: number) => Array.from({ length: count }, (_, i) => newHabit(i, { val: i % 2 }));

  it('stand along the whole shore, near and far in turn', () => {
    const plants = plantHabits(habits(12));
    expect(plants.map(({ x }) => Math.round(x)).slice(0, 2)).toEqual([74, 191]);
    expect(plants.at(-1)?.x).toBe(1364);
    expect(plants.filter(({ isBack }) => isBack)).toHaveLength(6);
  });
  it('make room for each other, up to a limit', () => {
    expect(plantHabits(habits(26))[0]!.scale).toBeCloseTo(plantHabits(habits(5))[0]!.scale / 2);
    expect(plantHabits(habits(200))).toHaveLength(MOST_PLANTS);
    expect(plantHabits([])).toEqual([]);
    expect(plantHabits(habits(1))[0]!.x).toBe(74);
  });
  it('offer their open flowers to butterflies', () => {
    expect(landingSpots(plantHabits(habits(4)))).toHaveLength(2);
  });
});

describe('a butterfly', () => {
  const FRAME = 1 / 60;
  const meadow = landingSpots(plantHabits([newHabit(0, { val: 1 }), newHabit(1, { val: 1 })]));
  /** Lives through `minutes` and keeps every pose. */
  function watch(seed: number, minutes: number, spots = meadow, calls = true) {
    const flight = new ButterflyFlight(seeded(seed));
    return Array.from({ length: minutes * 3600 }, () => flight.step(FRAME, spots, calls));
  }
  const visits = (poses: (Pose | null)[]) => poses.filter((pose, i) => pose && !poses[i - 1]).length;

  it('comes now and then, and leaves again', () => {
    const poses = watch(3, 20);
    expect(visits(poses)).toBeGreaterThan(3);
    expect(visits(poses)).toBeLessThan(20);
    expect(poses.filter(Boolean).length).toBeLessThan(poses.length / 2);
  });
  it('sleeps at night', () => expect(watch(3, 5, meadow, false).every((pose) => pose === null)).toBe(true));
  it('sits on open flowers', () => {
    const poses = watch(1, 20).filter((pose) => pose !== null);
    const sitting = poses.filter(({ x, y }) => meadow.some((spot) => Math.hypot(spot.x - x, spot.y - y) < 4));
    expect(sitting.length).toBeGreaterThan(120);
  });
  it('never gets lost, whatever its luck', () => {
    for (let seed = 1; seed <= 30; seed++) {
      const lost = watch(seed, 4, seed % 2 ? meadow : []).filter((pose) => {
        if (!pose) return false;
        const isDrawable = Object.values(pose).every((value) => typeof value === 'string' || Number.isFinite(value));
        return !isDrawable || pose.x <= -200 || pose.x >= 1640 || pose.y <= -200 || pose.y >= 700;
      });
      expect(lost, `seed ${seed}`).toEqual([]);
    }
  });
  it('flies off when its flower closes', () => {
    const flight = new ButterflyFlight(seeded(1));
    let spots = meadow;
    let sat = 0;
    let left = false;
    for (let i = 0; i < 20 * 3600 && !left; i++) {
      const pose = flight.step(FRAME, spots, true);
      const isSitting = pose && meadow.some((spot) => Math.hypot(spot.x - pose.x, spot.y - pose.y) < 4);
      if (isSitting && ++sat === 60) spots = [];
      if (sat >= 60 && !isSitting) left = true;
    }
    expect(left).toBe(true);
  });
});
