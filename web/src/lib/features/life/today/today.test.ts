import { describe, expect, it } from 'vitest';
import { newHabit } from '../../../life/domain/habits';
import { seeded } from '../../../life/domain/misc';
import { coverInk, longestWord, spineInk, spineSize } from './book-look';
import { phaseAt } from './breath';
import { countedDays, WEEKS } from './counted-days';
import { hourAtShare, hoursInShare, isMoonUp, keepInDay, placeCards, placeOfHour, placeOfNow, startAtShare, sunHeight } from './day-line';
import { draftOf, eventOf, fromTimeField, moveStart, toTimeField } from './event-times';
import { GlassWater, marksFor, surfaceAt } from './glass';
import { fillOf, stepOf } from './habit-step';
import { noteLine } from './note-line';
import { readGlasses, waterHabit } from './water';

describe('habits', () => {
  it('step by what makes sense for their unit', () => {
    expect(stepOf(newHabit(0, { goal: 8, unit: 'glasses' }))).toBe(1);
    expect(stepOf(newHabit(0, { goal: 40, unit: 'min' }))).toBe(5);
    expect(stepOf(newHabit(0, { goal: 6000, unit: 'steps' }))).toBe(1000);
    expect(stepOf(newHabit(0, { goal: 20, unit: 'min', step: 10 }))).toBe(10);
  });
  it('fill their card', () => {
    expect([0, 1, 2].map((val) => fillOf(newHabit(0, { goal: 2, val })))).toEqual([0, 51, 125]);
  });
  it('find the one the glass shows', () => {
    const glasses = newHabit(0, { id: 'tea', unit: 'glasses' });
    const water = newHabit(1, { id: 'water' });
    expect(waterHabit([glasses, water])?.id).toBe('water');
    expect(waterHabit([newHabit(2), glasses])?.id).toBe('tea');
    expect(waterHabit([])).toBeUndefined();
  });
  it('read a daily goal between one glass and twenty', () => {
    expect([['12', 8], ['0', 8], ['', 6], ['99', 8], ['-4', 8]].map(([text, before]) => readGlasses(text as string, before as number))).toEqual([12, 8, 6, 20, 1]);
  });
});

describe('water in a glass', () => {
  it('rises to its level and gets calm', () => {
    const water = new GlassWater(seeded(1));
    expect(water.isCalm(0.5)).toBe(false);
    let surface = water.step(1 / 60, 0.5, true);
    for (let i = 0; i < 1200; i++) surface = water.step(1 / 60, 0.5, i < 100);
    expect(surface.y).toBeCloseTo(surfaceAt(0.5), 0);
    expect(water.isCalm(0.5)).toBe(true);
    expect(surface.body).toMatch(/^M[\d.]+ [\d.]+L.*Z$/);
  });
  it('bubbles while it is poured, only under the surface', () => {
    const water = new GlassWater(seeded(2));
    let most = 0;
    for (let i = 0; i < 600; i++) {
      const { bubbles, y } = water.step(1 / 60, 0.8, true);
      const seen = bubbles.filter((bubble) => bubble !== null);
      most = Math.max(most, seen.length);
      for (const bubble of seen) expect(bubble.y).toBeGreaterThan(y - 8);
    }
    expect(most).toBeGreaterThan(5);
  });
  it('can stand still', () => {
    const surface = new GlassWater().still(1);
    expect(surface.y).toBe(86);
    expect(surface.bubbles.every((bubble) => bubble === null)).toBe(true);
  });
  it('has a line for every glass, the last one at the full level', () => {
    expect(marksFor(8)).toHaveLength(8);
    expect(marksFor(3).at(-1)?.y).toBe(surfaceAt(1));
  });
});

describe('the day as a line', () => {
  it('reads an hour from a place and back', () => {
    for (const hour of [7, 12, 18.5, 22]) expect(hourAtShare(placeOfHour(hour) / 100)).toBe(hour);
    expect(hourAtShare(-1)).toBe(6);
    expect(hourAtShare(2)).toBe(23.5);
    expect(hoursInShare(1)).toBe(19);
  });
  it('has a sun that is highest in the early afternoon, and a moon', () => {
    expect(sunHeight(13)).toBeLessThan(sunHeight(8));
    expect(sunHeight(3)).toBe(52);
    expect([3, 12, 21].map(isMoonUp)).toEqual([true, false, true]);
    expect(placeOfNow(2)).toBeGreaterThan(0);
  });
  it('keeps an event inside the day', () => {
    expect(keepInDay(23.5, { s: 10, e: 12 })).toBe(22);
    expect(keepInDay(1, { s: 10, e: 12 })).toBe(5.5);
    // One that begins at night is not pulled out of it.
    expect(keepInDay(4, { s: 3, e: 4 })).toBe(4);
    expect(keepInDay(23.75, { s: 23.5, e: 25 })).toBe(23.5);
  });

  const card = (id: string, s: number, e = s + 1) => ({ id, s, e, width: 120 });
  it('stacks cards that would touch, and gives the room to what is ahead', () => {
    const places = placeCards([card('a', 9), card('b', 9.5), card('c', 10), card('d', 10.5), card('e', 20)], 800, 10.2);
    expect(places).toMatchObject({ b: { row: 0 }, c: { row: 1 }, d: { row: 2 }, a: { row: null }, e: { row: 0 } });
  });
  it('keeps cards on a narrow screen', () => {
    const places = placeCards([card('late', 23.5), card('early', 5)], 340, 12);
    expect(places.late!.left).toBe(210);
    expect(places.early!.left).toBe(10);
    expect(placeCards([card('wide', 9)], 100, 12).wide!.left).toBe(10);
  });
});

describe('a task held over the day', () => {
  const at = (hour: number) => placeOfHour(hour) / 100;
  it('starts on a step of the clock, where it is held', () => {
    expect(startAtShare(at(13.1), 1, 0.25)).toBe(13);
    expect(startAtShare(at(13.2), 1, 0.25)).toBe(13.25);
    expect(startAtShare(at(13.2), 1, 0.5)).toBe(13);
  });
  it('ends the same day, and never starts before the line does', () => {
    expect(startAtShare(1, 1, 0.25)).toBe(23);
    expect(startAtShare(1, 3, 0.25)).toBe(21);
    expect(startAtShare(0, 1, 0.25)).toBe(5.5);
  });
});

describe('times of an event', () => {
  it('fit a time field', () => {
    expect([7.5, 0, 23.75, 24, 25].map(toTimeField)).toEqual(['07:30', '00:00', '23:45', '23:59', '23:59']);
    expect(fromTimeField('07:30')).toBe(7.5);
    expect(fromTimeField('')).toBeNull();
  });
  it('start at ten, or where the person tapped', () => {
    expect(draftOf({}, '2027-01-04')).toEqual({ title: '', date: '2027-01-04', s: 10, e: 11, allDay: false });
    expect(draftOf({ s: 18, title: 'Yoga' }, '2027-01-04')).toMatchObject({ s: 18, e: 19, title: 'Yoga' });
    expect(draftOf({ date: '2027-02-01', allDay: true }, '2027-01-04')).toMatchObject({ date: '2027-02-01', allDay: true, s: 10 });
  });
  it('keep their length when the start moves, and end the same day', () => {
    const draft = draftOf({ s: 10, e: 12.5 }, '2027-01-04');
    expect(moveStart(draft, 14)).toMatchObject({ s: 14, e: 16.5 });
    expect(moveStart(draft, 23)).toMatchObject({ s: 23, e: 24 });
  });
  it('are saved without hours for a whole day, and never end before they begin', () => {
    const draft = { ...draftOf({ title: ' Swim ', s: 10 }, '2027-01-04'), e: 9 };
    expect(eventOf(draft)).toMatchObject({ title: 'Swim', s: 10, e: 10.25 });
    expect(eventOf({ ...draft, allDay: true })).toEqual({ title: 'Swim', date: '2027-01-04' });
  });
});

describe('breathing', () => {
  it('goes through a pattern and starts again', () => {
    expect([0, 3, 4, 9, 10].map((second) => phaseAt('Calm', second))).toEqual([
      { word: 'In', seconds: 4, left: 4, isFull: true },
      { word: 'In', seconds: 4, left: 1, isFull: true },
      { word: 'Out', seconds: 6, left: 6, isFull: false },
      { word: 'Out', seconds: 6, left: 1, isFull: false },
      { word: 'In', seconds: 4, left: 4, isFull: true }
    ]);
  });
  it('holds full lungs, then empty ones', () => {
    expect(phaseAt('Focus', 5)).toMatchObject({ word: 'Hold', isFull: true });
    expect(phaseAt('Focus', 13)).toMatchObject({ word: 'Hold', isFull: false });
  });
});

describe('days that counted', () => {
  const days = countedDays('2027-01-06', { '2027-01-05': 0.5, '2027-01-06': 1, '2026-12-01': 1 }, 0.25);
  it('end with this week', () => {
    expect(days).toHaveLength(WEEKS * 7);
    expect(days.findIndex(({ when }) => when === 'today')).toBe((WEEKS - 1) * 7 + 2);
    expect(days.at(-1)).toMatchObject({ day: '2027-01-10', when: 'ahead', strength: 0, title: '' });
  });
  it('take today from the habits, not from the history', () => {
    expect(days.find(({ day }) => day === '2027-01-06')).toMatchObject({ strength: 48, title: 'Wednesday 6 January: 25%' });
    expect(days.find(({ day }) => day === '2027-01-05')?.strength).toBe(65);
    expect(days.find(({ day }) => day === '2027-01-04')?.strength).toBe(0);
  });
});

describe('books', () => {
  it('have a spine of their own that never changes', () => {
    expect(spineSize('Emma')).toEqual(spineSize('Emma'));
    for (const title of ['', 'Emma', 'Kokoro', 'こころ']) {
      const { width, height } = spineSize(title);
      expect(width).toBeGreaterThanOrEqual(27);
      expect(height).toBeLessThan(156);
    }
  });
  it('wear letters that read on their colour', () => {
    expect(coverInk('#f3efe2')).toBe('#3b2d18');
    expect(spineInk('#14323b').ink).toBe('#f7ecd0');
    expect(spineInk('#f3efe2').ink).toBe('#4a3a20');
    expect(coverInk('#14323b')).toBe('#fdf6e6');
    expect(['Frankenstein', 'The Self-Help Shelf', '', '吾輩は猫である', '아몬드 나무'].map(longestWord)).toEqual([12, 5, 1, 1, 6]);
  });
});

it('a note becomes one line', () => {
  expect(noteLine('- North light\n- A **big** sink\n\n2. Bikes 24/7')).toBe('North light, A big sink, Bikes 24/7');
  expect(noteLine('12 eggs')).toBe('12 eggs');
});
