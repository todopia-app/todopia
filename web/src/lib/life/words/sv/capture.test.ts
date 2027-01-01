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
  const f = formatsFor('sv-SE');
  expect(readJotsIn(grammar, planner(formatsFor('sv')).quickAdd.placeholder(f.money(42, 'SEK')), now, { currency: 'SEK', sign: f.symbol('SEK') })).toEqual([
    { kind: 'event', title: 'Simma', date: '2026-12-31', start: 7 },
    { kind: 'expense', title: 'Kaffe', amount: 42, category: 'food', currency: 'SEK' },
    { kind: 'task', title: 'Ring banken' }
  ]);
});

describe('days', () => {
  it.each([
    ['tandläkare imorgon', '2026-12-31', 'Tandläkare'],
    ['i morgon kväll bio', '2026-12-31', 'Bio'],
    ['i övermorgon hämta paket', '2027-01-01', 'Hämta paket'],
    ['på fredag frisör', '2027-01-01', 'Frisör'],
    ['fredagskväll bio', '2027-01-01', 'Bio'],
    ['frisör på fre', '2027-01-01', 'Frisör'],
    ['nästa tisdag läkare', '2027-01-05', 'Läkare'],
    ['tandläkare den 3 februari', '2027-02-03', 'Tandläkare'],
    ['tandläkare 3:e feb', '2027-02-03', 'Tandläkare'],
    ['tandläkare 3/2', '2027-02-03', 'Tandläkare'],
    ['deklarera senast 2 maj', '2027-05-02', 'Deklarera'],
    ['Annas födelsedag 8 mars', '2027-03-08', 'Annas födelsedag']
  ])('%s', (text, date, title) => expect(one(text)).toEqual({ kind: 'event', title, date }));

  it('today stays among the tasks', () => expect(one('köpa mjölk idag')).toEqual({ kind: 'task', title: 'Köpa mjölk' }));
});

describe('times', () => {
  it.each([
    ['imorgon kl 7 yoga', '2026-12-31', 7, 'Yoga'],
    ['imorgon bitti kl 7 simma', '2026-12-31', 7, 'Simma'],
    ['i morgon kväll kl 8 bio med Anna', '2026-12-31', 20, 'Bio med Anna'],
    ['ikväll kl 7 äta ute', '2026-12-30', 19, 'Äta ute'],
    ['imorgon bitti kl 6 simma', '2026-12-31', 6, 'Simma'],
    ['simma fredag morgon kl 6 med Anna', '2027-01-01', 6, 'Simma med Anna'],
    ['tandläkare den 3 februari klockan 9', '2027-02-03', 9, 'Tandläkare'],
    ['fredag 18:30 keramik', '2027-01-01', 18.5, 'Keramik'],
    ['fredag 19.30 keramik', '2027-01-01', 19.5, 'Keramik'],
    ['bio imorgon kväll 8', '2026-12-31', 20, 'Bio'],
    ['tåg kl 7.30', '2026-12-30', 7.5, 'Tåg'],
    ['möte halv 8', '2026-12-30', 7.5, 'Möte'],
    ['middag halv 8', '2026-12-30', 19.5, 'Middag'],
    ['samtal kl 3', '2026-12-30', 15, 'Samtal'],
    ['springa 6 på morgonen', '2026-12-30', 6, 'Springa'],
    ['ringa mamma 8 på kvällen', '2026-12-30', 20, 'Ringa mamma']
  ])('%s', (text, date, start, title) => expect(one(text)).toEqual({ kind: 'event', title, date, start }));

  it.each(['vandra 3 timmar', 'läsa 12 sidor', 'hälsa på mormor', 'vid sjön med en bok'])('none in %j', (text) => expect(one(text)).toMatchObject({ kind: 'task' }));

  it('goes on saying that it repeats', () => {
    expect(one('varje fredag pizza')).toEqual({ kind: 'event', title: 'Pizza, varje fredag', date: '2027-01-01' });
    expect(one('yoga på måndagar kl 19')).toEqual({ kind: 'event', title: 'Yoga, varje måndag', date: '2027-01-04', start: 19 });
  });
});

describe('money', () => {
  it.each([
    ['kaffe 42 kr', 42, 'Kaffe', 'food'],
    ['hyra 8 500 kr', 8500, 'Hyra', 'home'],
    ['betalade 120 kr för pizza', 120, 'Pizza', 'food'],
    ['pizza för 120 kronor', 120, 'Pizza', 'food'],
    ['tågbiljett 275:-', 275, 'Tågbiljett', 'travel'],
    ['kappa 740 kr', 740, 'Kappa', 'style'],
    ['frisör 550 kr', 550, 'Frisör', 'care'],
    ['50 kr', 50, 'Utgift', 'fun']
  ])('%s', (text, amount, title, category) => expect(one(text)).toEqual({ kind: 'expense', title, amount, category }));

  it('euros are euros', () => expect(one('hotell 60 €')).toMatchObject({ amount: 60, currency: 'EUR' }));
});

describe('habits and notes', () => {
  it.each<[string, Jot]>([
    ['promenera varje dag', { kind: 'habit', title: 'Promenera' }],
    ['varje morgon stretcha', { kind: 'habit', title: 'Stretcha', when: 'Morning' }],
    ['läsa varje kväll', { kind: 'habit', title: 'Läsa', when: 'Evening' }],
    ['vana dricka vatten', { kind: 'habit', title: 'Dricka vatten' }],
    ['anteckning: fönsterplats', { kind: 'note', title: 'fönsterplats' }],
    ['notera receptet på soppan', { kind: 'note', title: 'receptet på soppan' }]
  ])('%s', (text, jot) => expect(one(text)).toEqual(jot));
});

it.each([
  ['Kyoto', 'japan'],
  ['Emmas bröllop', 'wedding'],
  ['Mormors födelsedag', 'birthday'],
  ['Midsommar', 'party'],
  ['Fjällvandring', 'mountains'],
  ['Julafton', 'christmas'],
  ['Studenten', 'study']
])('a countdown to %j is drawn as %s', (title, place) => expect(placeFor(title, grammar.pictures)).toBe(place));
