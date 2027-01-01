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
  const f = formatsFor('nb-NO');
  expect(readJotsIn(grammar, planner(formatsFor('nb')).quickAdd.placeholder(f.money(49, 'NOK')), now, { currency: 'NOK', sign: f.symbol('NOK') })).toEqual([
    { kind: 'event', title: 'Svømme', date: '2026-12-31', start: 7 },
    { kind: 'expense', title: 'Kaffe', amount: 49, category: 'food', currency: 'NOK' },
    { kind: 'task', title: 'Ringe banken' }
  ]);
});

describe('days', () => {
  it.each([
    ['tannlege i morgen', '2026-12-31', 'Tannlege'],
    ['i morgen kveld kino', '2026-12-31', 'Kino'],
    ['i overmorgen hente pakke', '2027-01-01', 'Hente pakke'],
    ['på fredag frisør', '2027-01-01', 'Frisør'],
    ['fredagskveld film', '2027-01-01', 'Film'],
    ['frisør på fre', '2027-01-01', 'Frisør'],
    ['neste tirsdag lege', '2027-01-05', 'Lege'],
    ['tannlege 3. februar', '2027-02-03', 'Tannlege'],
    ['tannlege den 3. feb.', '2027-02-03', 'Tannlege'],
    ['tannlege 3/2', '2027-02-03', 'Tannlege'],
    ['skattemelding innen 30. april', '2027-04-30', 'Skattemelding'],
    ['bursdagen til Anna 8. mars', '2027-03-08', 'Bursdagen til Anna']
  ])('%s', (text, date, title) => expect(one(text)).toEqual({ kind: 'event', title, date }));

  it('today stays among the tasks', () => expect(one('kjøpe melk i dag')).toEqual({ kind: 'task', title: 'Kjøpe melk' }));
});

describe('times', () => {
  it.each([
    ['i morgen kl. 7 yoga', '2026-12-31', 7, 'Yoga'],
    ['i morgen kveld kl 8 kino med Anna', '2026-12-31', 20, 'Kino med Anna'],
    ['i kveld kl. 7 spise ute', '2026-12-30', 19, 'Spise ute'],
    ['i morgen tidlig kl 6 løpe', '2026-12-31', 6, 'Løpe'],
    ['løpe fredag morgen kl 6 med Anna', '2027-01-01', 6, 'Løpe med Anna'],
    ['tannlege 3. februar klokka 9', '2027-02-03', 9, 'Tannlege'],
    ['fredag 18:30 keramikk', '2027-01-01', 18.5, 'Keramikk'],
    ['fredag 18.30 keramikk', '2027-01-01', 18.5, 'Keramikk'],
    ['tog kl. 7.30', '2026-12-30', 7.5, 'Tog'],
    ['møte halv 8', '2026-12-30', 7.5, 'Møte'],
    ['middag halv 6', '2026-12-30', 17.5, 'Middag'],
    ['ringe mamma kl. 3', '2026-12-30', 15, 'Ringe mamma'],
    ['løpe 6 om morgenen', '2026-12-30', 6, 'Løpe'],
    ['ringe mamma 8 om kvelden', '2026-12-30', 20, 'Ringe mamma']
  ])('%s', (text, date, start, title) => expect(one(text)).toEqual({ kind: 'event', title, date, start }));

  it.each(['gå 3 timer på ski', 'lese 12 sider', 'ringe mormor', 'ved vannet med en bok'])('none in %j', (text) => expect(one(text)).toMatchObject({ kind: 'task' }));

  it('goes on saying that it repeats', () => {
    expect(one('hver fredag taco')).toEqual({ kind: 'event', title: 'Taco, hver fredag', date: '2027-01-01' });
    expect(one('yoga på mandager kl. 19')).toEqual({ kind: 'event', title: 'Yoga, hver mandag', date: '2027-01-04', start: 19 });
  });
});

describe('money', () => {
  it.each([
    ['kaffe 49 kr', 49, 'Kaffe', 'food'],
    ['husleie 9 500 kr', 9500, 'Husleie', 'home'],
    ['betalte 160 kr for pizza', 160, 'Pizza', 'food'],
    ['pizza til 160 kroner', 160, 'Pizza', 'food'],
    ['togbillett 275,-', 275, 'Togbillett', 'travel'],
    ['kåpe 740 kr', 740, 'Kåpe', 'style'],
    ['frisør 650 kr', 650, 'Frisør', 'care'],
    ['50 kr', 50, 'Utgift', 'fun']
  ])('%s', (text, amount, title, category) => expect(one(text)).toEqual({ kind: 'expense', title, amount, category }));

  it('euros are euros', () => expect(one('hotell 60 €')).toMatchObject({ amount: 60, currency: 'EUR' }));
});

describe('habits and notes', () => {
  it.each<[string, Jot]>([
    ['gå en tur hver dag', { kind: 'habit', title: 'Gå en tur' }],
    ['hver morgen tøye ut', { kind: 'habit', title: 'Tøye ut', when: 'Morning' }],
    ['lese hver kveld', { kind: 'habit', title: 'Lese', when: 'Evening' }],
    ['vane drikke vann', { kind: 'habit', title: 'Drikke vann' }],
    ['notat: vindusplass', { kind: 'note', title: 'vindusplass' }],
    ['noter oppskriften på suppa', { kind: 'note', title: 'oppskriften på suppa' }]
  ])('%s', (text, jot) => expect(one(text)).toEqual(jot));
});

it.each([
  ['Kyoto', 'japan'],
  ['Bryllupet til Emma', 'wedding'],
  ['Bursdagen til mormor', 'birthday'],
  ['Nyttår i Roma', 'party'],
  ['Hyttetur', 'mountains'],
  ['Julaften', 'christmas'],
  ['Syden', 'beach']
])('a countdown to %j is drawn as %s', (title, place) => expect(placeFor(title, grammar.pictures)).toBe(place));
