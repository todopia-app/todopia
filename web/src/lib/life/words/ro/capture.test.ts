import { describe, expect, it } from 'vitest';
import { readJotsIn, type Jot } from '../../domain/jots';
import { placeFor } from '../../domain/trip-places';
import { formatsFor } from '../formats';
import { grammar } from './capture';
import { planner } from './planner';

/** Wednesday 30 December 2026, ten in the morning. */
const now = new Date(2026, 11, 30, 10);
const all = (text: string) => readJotsIn(grammar, text, now);
function one(text: string): Jot {
  const jots = all(text);
  expect(jots).toHaveLength(1);
  return jots[0]!;
}

it('understands its own example', () => {
  expect(all(planner(formatsFor('ro')).quickAdd.placeholder(formatsFor('ro-RO').money(18, 'RON')))).toEqual([
    { kind: 'event', title: 'Înot', date: '2026-12-31', start: 7 },
    { kind: 'expense', title: 'Cafea', amount: 18, category: 'food' },
    { kind: 'task', title: 'Sună la bancă' }
  ]);
});

describe('days', () => {
  it.each([
    ['dentist mâine', '2026-12-31', 'Dentist'],
    ['mâine seară cinema', '2026-12-31', 'Cinema'],
    ['maine dimineata piata', '2026-12-31', 'Piata'],
    ['poimâine iau coletul', '2027-01-01', 'Iau coletul'],
    ['vineri la coafor', '2027-01-01', 'La coafor'],
    ['vineri seara film', '2027-01-01', 'Film'],
    ['sambata la mama', '2027-01-02', 'La mama'],
    ['marti dentist', '2027-01-05', 'Dentist'],
    ['dentist pe 3 februarie', '2027-02-03', 'Dentist'],
    ['dentist 3.02', '2027-02-03', 'Dentist'],
    ['dentist 3/2', '2027-02-03', 'Dentist'],
    ['declarația până la 25 mai', '2027-05-25', 'Declarația'],
    ['ziua lui Teo 8 martie', '2027-03-08', 'Ziua lui Teo']
  ])('%s', (text, date, title) => expect(one(text)).toEqual({ kind: 'event', title, date }));

  it('today stays among the tasks', () => expect(one('azi cumpăr lapte')).toEqual({ kind: 'task', title: 'Cumpăr lapte' }));
});

describe('times', () => {
  it.each([
    ['mâine la 7 yoga', '2026-12-31', 7, 'Yoga'],
    ['mâine seară la 8 film cu Ana', '2026-12-31', 20, 'Film cu Ana'],
    ['diseară la 7 cină', '2026-12-30', 19, 'Cină'],
    ['dentist pe 3 februarie la ora 9', '2027-02-03', 9, 'Dentist'],
    ['vineri 18:30 ceramică', '2027-01-01', 18.5, 'Ceramică'],
    ['întâlnire la 7 și jumătate', '2026-12-30', 7.5, 'Întâlnire'],
    ['cină la 8 fără un sfert', '2026-12-30', 19.75, 'Cină'],
    ['mâine dimineață la 6 alergat', '2026-12-31', 6, 'Alergat'],
    ['telefon la 3', '2026-12-30', 15, 'Telefon'],
    ['tren la 5 dimineața', '2026-12-30', 5, 'Tren'],
    ['sună-l pe Teo la 8 seara', '2026-12-30', 20, 'Sună-l pe Teo'],
    ['coafor la 5 după-amiaza', '2026-12-30', 17, 'Coafor']
  ])('%s', (text, date, start, title) => expect(one(text)).toEqual({ kind: 'event', title, date, start }));

  it.each(['3 ore de mers pe munte', 'citesc 12 pagini', 'sună la bancă', 'am 2 colete de luat', 'ies la plimbare'])('none in %j', (text) =>
    expect(one(text)).toMatchObject({ kind: 'task' })
  );

  it('goes on saying that it repeats', () => {
    expect(one('în fiecare vineri pizza')).toEqual({ kind: 'event', title: 'Pizza, în fiecare vineri', date: '2027-01-01' });
    expect(one('yoga lunea la 19')).toEqual({ kind: 'event', title: 'Yoga, în fiecare luni', date: '2027-01-04', start: 19 });
  });
});

describe('money', () => {
  it.each([
    ['cafea 18 lei', 18, 'Cafea', 'food'],
    ['chirie 1.800 lei', 1800, 'Chirie', 'home'],
    ['am dat 20 de lei pe covrigi', 20, 'Covrigi', 'food'],
    ['pizza cu 45 lei', 45, 'Pizza', 'food'],
    ['bilet de tren 27,50 lei', 27.5, 'Bilet de tren', 'travel'],
    ['palton 300 lei', 300, 'Palton', 'style'],
    ['tuns 80 lei', 80, 'Tuns', 'care'],
    ['5 lei', 5, 'Cheltuială', 'fun']
  ])('%s', (text, amount, title, category) => expect(one(text)).toEqual({ kind: 'expense', title, amount, category }));

  it('euros are euros', () => expect(one('hotel 60 de euro')).toMatchObject({ amount: 60, currency: 'EUR' }));
});

describe('habits and notes', () => {
  it.each<[string, Jot]>([
    ['în fiecare zi mă plimb', { kind: 'habit', title: 'Mă plimb' }],
    ['întinderi în fiecare dimineață', { kind: 'habit', title: 'Întinderi', when: 'Morning' }],
    ['citesc in fiecare seara', { kind: 'habit', title: 'Citesc', when: 'Evening' }],
    ['obicei beau apă', { kind: 'habit', title: 'Beau apă' }],
    ['notiță: loc la geam', { kind: 'note', title: 'loc la geam' }],
    ['notita rețeta de supă', { kind: 'note', title: 'rețeta de supă' }]
  ])('%s', (text, jot) => expect(one(text)).toEqual(jot));
});

it.each([
  ['Kyoto', 'japan'],
  ['Nunta Ioanei', 'wedding'],
  ['Ziua lui Teo', 'birthday'],
  ['Revelion la munte', 'party'],
  ['Thassos', 'greece'],
  ['Vama Veche', 'beach'],
  ['Cabană la Sinaia', 'mountains']
])('a countdown to %j is drawn as %s', (title, place) => expect(placeFor(title, grammar.pictures)).toBe(place));
