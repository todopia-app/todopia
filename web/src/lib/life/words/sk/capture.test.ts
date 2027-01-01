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
  expect(all(planner(formatsFor('sk')).quickAdd.placeholder(formatsFor('sk-SK').money(3.2, 'EUR')))).toEqual([
    { kind: 'event', title: 'Plávanie', date: '2026-12-31', start: 7 },
    { kind: 'expense', title: 'Káva', amount: 3.2, category: 'food', currency: 'EUR' },
    { kind: 'task', title: 'Zavolať do banky' }
  ]);
});

describe('days', () => {
  it.each([
    ['zubár zajtra', '2026-12-31', 'Zubár'],
    ['zajtra vecer kino', '2026-12-31', 'Kino'],
    ['pozajtra vyzdvihnúť balík', '2027-01-01', 'Vyzdvihnúť balík'],
    ['v piatok kaderníčka', '2027-01-01', 'Kaderníčka'],
    ['kaderníčka v pi', '2027-01-01', 'Kaderníčka'],
    ['v utorok k doktorovi', '2027-01-05', 'K doktorovi'],
    ['budúcu stredu porada', '2027-01-06', 'Porada'],
    ['odovzdať správu do stredy', '2027-01-06', 'Odovzdať správu'],
    ['doktor 3. februára', '2027-02-03', 'Doktor'],
    ['doktor 03.02', '2027-02-03', 'Doktor'],
    ['dane do 15. januára', '2027-01-15', 'Dane'],
    ['dovolenka 5. júna 2028', '2028-06-05', 'Dovolenka'],
    ['meniny Kláry 12. augusta', '2027-08-12', 'Meniny Kláry']
  ])('%s', (text, date, title) => expect(one(text)).toEqual({ kind: 'event', title, date }));

  it('today stays among the tasks', () => expect(one('kúpiť mlieko dnes')).toEqual({ kind: 'task', title: 'Kúpiť mlieko' }));
});

describe('times', () => {
  it.each([
    ['zajtra o 7 joga', '2026-12-31', 7, 'Joga'],
    ['dnes večer o 8 zavolať mame', '2026-12-30', 20, 'Zavolať mame'],
    ['doktor zajtra o 15:00', '2026-12-31', 15, 'Doktor'],
    ['vlak v pi o 19.10', '2027-01-01', 19 + 10 / 60, 'Vlak'],
    ['po 10:00 zubár', '2027-01-04', 10, 'Zubár'],
    ['večera o 7', '2026-12-30', 19, 'Večera'],
    ['večera o pol 8', '2026-12-30', 19.5, 'Večera'],
    ['porada o 3 poobede', '2026-12-30', 15, 'Porada'],
    ['stretnutie o 9 hodine', '2026-12-30', 9, 'Stretnutie'],
    ['lietadlo zajtra o 6 ráno', '2026-12-31', 6, 'Lietadlo']
  ])('%s', (text, date, start, title) => expect(one(text)).toEqual({ kind: 'event', title, date, start }));

  it.each(['joga 2 hodiny', 'zbaliť sa na 3 dni', 'prečítať 12 strán', 'pol kila múky', 'zavolať Marcelovi'])('none in %j', (text) => expect(one(text)).toMatchObject({ kind: 'task' }));

  it.each([
    ['joga každú stredu o 19:00', { title: 'Joga, každú stredu', date: '2027-01-06', start: 19 }],
    ['v stredy joga', { title: 'Joga, každú stredu', date: '2027-01-06' }],
    ['každý pondelok plánovanie 9:30', { title: 'Plánovanie, každý pondelok', date: '2027-01-04', start: 9.5 }]
  ])('%s goes on saying that it repeats', (text, event) => expect(one(text)).toEqual({ kind: 'event', ...event }));
});

it.each(['Do banky', 'Na nákup', 'K zubárovi'])('%s keeps the small word it begins with', (title) => expect(one(title.toLowerCase())).toEqual({ kind: 'task', title }));

describe('money', () => {
  it.each([
    ['káva 3,20 €', 3.2, 'Káva', 'food'],
    ['káva 3€', 3, 'Káva', 'food'],
    ['taxík 12,50 eur', 12.5, 'Taxík', 'travel'],
    ['nájom 1 200 eur', 1200, 'Nájom', 'home'],
    ['60 € za topánky', 60, 'Topánky', 'style'],
    ['minula som 9 eur za šampón', 9, 'Šampón', 'care'],
    ['koncert 45 €', 45, 'Koncert', 'fun']
  ])('%s', (text, amount, title, category) => expect(one(text)).toEqual({ kind: 'expense', title, amount, category, currency: 'EUR' }));
  it('crowns may be of any country', () => expect(one('obed 300 korún')).not.toHaveProperty('currency'));
});

it.each<[string, Jot]>([
  ['každý deň prechádzka', { kind: 'habit', title: 'Prechádzka' }],
  ['strečing každé ráno', { kind: 'habit', title: 'Strečing', when: 'Morning' }],
  ['čítať každý večer', { kind: 'habit', title: 'Čítať', when: 'Evening' }],
  ['návyk piť vodu', { kind: 'habit', title: 'Piť vodu' }],
  ['poznámka ten recept na polievku', { kind: 'note', title: 'ten recept na polievku' }],
  ['Nápad: stolík pri okne', { kind: 'note', title: 'stolík pri okne' }]
])('%s', (text, jot) => expect(one(text)).toEqual(jot));

it.each([
  ['Kjóto', 'japan'],
  ['Svadba Terezy', 'wedding'],
  ['Mamine narodeniny', 'birthday'],
  ['Chorvátsko', 'beach'],
  ['Vysoké Tatry', 'mountains'],
  ['Rím v máji', 'italy'],
  ['niečo iné', 'balloons']
])('a countdown to %j is drawn as %s', (title, place) => expect(placeFor(title, grammar.pictures)).toBe(place));
