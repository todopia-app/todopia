import { describe, expect, it } from 'vitest';
import type { PlanEvent } from '../../../life/domain/types';
import { nextThing } from './next-thing';

const TODAY = '2026-12-31';
const TOMORROW = '2027-01-01';
const event = (title: string, s: number | undefined, more: Partial<PlanEvent> = {}): PlanEvent => ({ id: title, title, s, e: s === undefined ? undefined : s + 1, date: TODAY, c: '', ...more });
/** What stands on a day, in the order `Plan.on` gives it. */
const on = (day: string, events: PlanEvent[]) => events.filter(({ date }) => date === day).sort((a, b) => (a.allDay ? -1 : a.s!) - (b.allDay ? -1 : b.s!));
const at = (hour: number, ...events: PlanEvent[]) => nextThing(on(TODAY, events), on(TOMORROW, events), hour);

describe('the next thing of the day', () => {
  const coffee = event('Coffee', 8.5);
  const shoot = event('Shoot', 11, { e: 15 });
  const dinner = event('Dinner', 19, { e: 21 });

  it('moves on as time passes', () => {
    const said = [7, 8.5, 10.99, 11, 12, 18.99, 19, 20.9, 21].map((hour) => at(hour, dinner, shoot, coffee));
    expect(said.map((thing) => (thing && 'hour' in thing ? `${thing.kind} ${thing.title} ${thing.hour}` : thing?.kind))).toEqual([
      'next Coffee 8.5',
      'next Shoot 11',
      'next Shoot 11',
      'next Dinner 19',
      'next Dinner 19',
      'next Dinner 19',
      'now Dinner 21',
      'now Dinner 21',
      'over'
    ]);
  });
  it('what is on is named only when nothing follows it', () => {
    expect(at(12, shoot)).toEqual({ kind: 'now', title: 'Shoot', hour: 15 });
    expect(at(12, shoot, dinner)).toMatchObject({ kind: 'next', title: 'Dinner' });
  });
  it('an event without an end lasts an hour', () => {
    expect(at(14.5, event('Call', 14, { e: undefined }))).toEqual({ kind: 'now', title: 'Call', hour: 15 });
  });
  it('what is done is neither ahead nor going on', () => {
    const task = event('Bank', 15);
    expect(at(9, task, dinner)).toMatchObject({ title: 'Bank' });
    expect(at(9, { ...task, done: true }, dinner)).toMatchObject({ title: 'Dinner' });
    expect(at(15.2, task)).toEqual({ kind: 'now', title: 'Bank', hour: 16 });
    expect(at(15.2, { ...task, done: true })).toEqual({ kind: 'over' });
  });
  it('a whole day is named when no hour is left to wait for', () => {
    const birthday = event('Birthday', undefined, { allDay: true });
    expect(at(9, birthday, dinner)).toMatchObject({ title: 'Dinner' });
    expect(at(9, birthday)).toEqual({ kind: 'today', title: 'Birthday' });
    expect(at(22, birthday, dinner)).toEqual({ kind: 'today', title: 'Birthday' });
    expect(at(22, { ...birthday, done: true })).toBeNull();
  });
  it('looks at tomorrow when today has nothing left, over the turn of the year, too', () => {
    const swim = event('Swim', 9, { date: TOMORROW });
    expect(at(22, dinner, event('Late', 20, { date: TOMORROW }), swim)).toEqual({ kind: 'tomorrow', title: 'Swim', hour: 9 });
    expect(at(8, swim)).toMatchObject({ kind: 'tomorrow' });
    expect(at(8, swim, dinner)).toMatchObject({ kind: 'next' });
    expect(at(8, event('New year', undefined, { date: TOMORROW, allDay: true }))).toEqual({ kind: 'tomorrow', title: 'New year', hour: undefined });
    expect(at(8, event('Trip', 9, { date: '2027-01-02' }))).toBeNull();
  });
  it('has nothing to say about an empty planner', () => {
    expect(at(12)).toBeNull();
  });
});
