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
  expect(all(planner(formatsFor('cs')).quickAdd.placeholder(formatsFor('cs-CZ').money(75, 'CZK')))).toEqual([
    { kind: 'event', title: 'Plavání', date: '2026-12-31', start: 7 },
    { kind: 'expense', title: 'Kafe', amount: 75, category: 'food', currency: 'CZK' },
    { kind: 'task', title: 'Zavolat do banky' }
  ]);
});

it('calls people as Czechs do', () => {
  const { greetings } = planner(formatsFor('cs')).hero;
  expect(['Petra', 'Lucie', 'Dagmar', 'Aria', ''].map(greetings.morning)).toEqual(['Ahoj, Petro', 'Ahoj, Lucie', 'Ahoj, Dagmar', 'Ahoj, Ario', 'Ahoj']);
});

describe('days', () => {
  it.each([
    ['zubař zítra', '2026-12-31', 'Zubař'],
    ['zitra vecer kino', '2026-12-31', 'Kino'],
    ['pozítří vyzvednout balík', '2027-01-01', 'Vyzvednout balík'],
    ['v pátek kadeřnice', '2027-01-01', 'Kadeřnice'],
    ['v patek kadeřnice', '2027-01-01', 'Kadeřnice'],
    ['kadeřnice v pá', '2027-01-01', 'Kadeřnice'],
    ['v úterý k doktorovi', '2027-01-05', 'K doktorovi'],
    ['příští středu porada', '2027-01-06', 'Porada'],
    ['odevzdat zprávu do středy', '2027-01-06', 'Odevzdat zprávu'],
    ['doktor 3. února', '2027-02-03', 'Doktor'],
    ['doktor 03.02', '2027-02-03', 'Doktor'],
    ['daně do 15. ledna', '2027-01-15', 'Daně'],
    ['dovolená 5. června 2028', '2028-06-05', 'Dovolená'],
    ['narozeniny Kláry 8. března', '2027-03-08', 'Narozeniny Kláry']
  ])('%s', (text, date, title) => expect(one(text)).toEqual({ kind: 'event', title, date }));

  it('today stays among the tasks', () => expect(one('koupit mléko dnes')).toEqual({ kind: 'task', title: 'Koupit mléko' }));
});

describe('times', () => {
  it.each([
    ['zítra v 7 jóga', '2026-12-31', 7, 'Jóga'],
    ['dnes večer v 8 zavolat mámě', '2026-12-30', 20, 'Zavolat mámě'],
    ['doktor zítra v 15:00', '2026-12-31', 15, 'Doktor'],
    ['vlak v pá v 19.10', '2027-01-01', 19 + 10 / 60, 'Vlak'],
    ['po 10:00 zubař', '2027-01-04', 10, 'Zubař'],
    ['večeře v 7', '2026-12-30', 19, 'Večeře'],
    ['večeře v půl 8', '2026-12-30', 19.5, 'Večeře'],
    ['porada ve 3 odpoledne', '2026-12-30', 15, 'Porada'],
    ['schůzka v 9 hodin', '2026-12-30', 9, 'Schůzka'],
    ['letadlo zítra v 6 ráno', '2026-12-31', 6, 'Letadlo'],
    ['oběd s Klárou v poledne', '2026-12-30', 12, 'Oběd s Klárou']
  ])('%s', (text, date, start, title) => expect(one(text)).toEqual({ kind: 'event', title, date, start }));

  it.each(['jóga 2 hodiny', 'sbalit se na 3 dny', 'přečíst 12 stran', 'půl kila mouky', 'zavolat Květě'])('none in %j', (text) => expect(one(text)).toMatchObject({ kind: 'task' }));

  it.each([
    ['jóga každou středu v 19:00', { title: 'Jóga, každou středu', date: '2027-01-06', start: 19 }],
    ['ve středy jóga', { title: 'Jóga, každou středu', date: '2027-01-06' }],
    ['každé pondělí plánování 9:30', { title: 'Plánování, každé pondělí', date: '2027-01-04', start: 9.5 }]
  ])('%s goes on saying that it repeats', (text, event) => expect(one(text)).toEqual({ kind: 'event', ...event }));
});

it.each(['Do banky', 'Na nákup', 'K zubaři'])('%s keeps the small word it begins with', (title) => expect(one(title.toLowerCase())).toEqual({ kind: 'task', title }));

describe('money', () => {
  it.each([
    ['káva 75 Kč', 75, 'Káva', 'food'],
    ['kafe 75kc', 75, 'Kafe', 'food'],
    ['taxík 232,50 Kč', 232.5, 'Taxík', 'travel'],
    ['nájem 12 400 korun', 12400, 'Nájem', 'home'],
    ['1200 Kč za boty', 1200, 'Boty', 'style'],
    ['utratila jsem 135 Kč za šampon', 135, 'Šampon', 'care'],
    ['koncert 890 Kč', 890, 'Koncert', 'fun']
  ])('%s', (text, amount, title, category) => expect(one(text)).toEqual({ kind: 'expense', title, amount, category, currency: 'CZK' }));
  it('euros are euros', () => expect(one('oběd 12 euro')).toMatchObject({ currency: 'EUR' }));
});

it.each<[string, Jot]>([
  ['každý den procházka', { kind: 'habit', title: 'Procházka' }],
  ['protažení každé ráno', { kind: 'habit', title: 'Protažení', when: 'Morning' }],
  ['číst každý večer', { kind: 'habit', title: 'Číst', when: 'Evening' }],
  ['návyk pít vodu', { kind: 'habit', title: 'Pít vodu' }],
  ['poznámka ten recept na polévku', { kind: 'note', title: 'ten recept na polévku' }],
  ['Nápad: stolek u okna', { kind: 'note', title: 'stolek u okna' }]
])('%s', (text, jot) => expect(one(text)).toEqual(jot));

it.each([
  ['Kjóto', 'japan'],
  ['Svatba Terezy', 'wedding'],
  ['Mámy narozeniny', 'birthday'],
  ['Chorvatsko', 'beach'],
  ['Krkonoše', 'mountains'],
  ['Řím v květnu', 'italy'],
  ['něco jiného', 'balloons']
])('a countdown to %j is drawn as %s', (title, place) => expect(placeFor(title, grammar.pictures)).toBe(place));
