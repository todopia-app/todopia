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
  const f = formatsFor('da-DK');
  expect(readJotsIn(grammar, planner(formatsFor('da')).quickAdd.placeholder(f.money(38, 'DKK')), now, { currency: 'DKK', sign: f.symbol('DKK') })).toEqual([
    { kind: 'event', title: 'Svømme', date: '2026-12-31', start: 7 },
    { kind: 'expense', title: 'Kaffe', amount: 38, category: 'food', currency: 'DKK' },
    { kind: 'task', title: 'Ringe til banken' }
  ]);
});

describe('days', () => {
  it.each([
    ['tandlæge i morgen', '2026-12-31', 'Tandlæge'],
    ['i morgen aften biograf', '2026-12-31', 'Biograf'],
    ['i overmorgen hente pakke', '2027-01-01', 'Hente pakke'],
    ['på fredag frisør', '2027-01-01', 'Frisør'],
    ['fredag aften film', '2027-01-01', 'Film'],
    ['frisør på fre', '2027-01-01', 'Frisør'],
    ['næste tirsdag læge', '2027-01-05', 'Læge'],
    ['tandlæge den 3. februar', '2027-02-03', 'Tandlæge'],
    ['tandlæge 3. feb.', '2027-02-03', 'Tandlæge'],
    ['tandlæge 3/2', '2027-02-03', 'Tandlæge'],
    ['tandlæge 3.2.', '2027-02-03', 'Tandlæge'],
    ['selvangivelse senest 1. maj', '2027-05-01', 'Selvangivelse'],
    ['Annas fødselsdag 8. marts', '2027-03-08', 'Annas fødselsdag']
  ])('%s', (text, date, title) => expect(one(text)).toEqual({ kind: 'event', title, date }));

  it('today stays among the tasks', () => expect(one('købe mælk i dag')).toEqual({ kind: 'task', title: 'Købe mælk' }));
});

describe('times', () => {
  it.each([
    ['i morgen kl. 7 yoga', '2026-12-31', 7, 'Yoga'],
    ['i morgen aften kl. 8 biograf med Anna', '2026-12-31', 20, 'Biograf med Anna'],
    ['i aften kl. 7 spise ude', '2026-12-30', 19, 'Spise ude'],
    ['i morgen tidlig kl. 6 løbe', '2026-12-31', 6, 'Løbe'],
    ['løbe fredag morgen kl. 6 med Anna', '2027-01-01', 6, 'Løbe med Anna'],
    ['tidlig middag kl. 5', '2026-12-30', 17, 'Tidlig middag'],
    ['tandlæge den 3. februar klokken 9', '2027-02-03', 9, 'Tandlæge'],
    ['fredag 18.30 keramik', '2027-01-01', 18.5, 'Keramik'],
    ['fredag 18:30 keramik', '2027-01-01', 18.5, 'Keramik'],
    ['tog kl. 7.30', '2026-12-30', 7.5, 'Tog'],
    ['møde halv 8', '2026-12-30', 7.5, 'Møde'],
    ['aftensmad halv 7', '2026-12-30', 18.5, 'Aftensmad'],
    ['ringe til mor kl. 3', '2026-12-30', 15, 'Ringe til mor'],
    ['løbe 6 om morgenen', '2026-12-30', 6, 'Løbe'],
    ['ringe til mor 8 om aftenen', '2026-12-30', 20, 'Ringe til mor']
  ])('%s', (text, date, start, title) => expect(one(text)).toEqual({ kind: 'event', title, date, start }));

  it.each(['vandre 3 timer', 'læse 12 sider', 'ringe til mormor', 'ved søen med en bog'])('none in %j', (text) => expect(one(text)).toMatchObject({ kind: 'task' }));

  it('goes on saying that it repeats', () => {
    expect(one('hver fredag pizza')).toEqual({ kind: 'event', title: 'Pizza, hver fredag', date: '2027-01-01' });
    expect(one('yoga om mandagen kl. 19')).toEqual({ kind: 'event', title: 'Yoga, hver mandag', date: '2027-01-04', start: 19 });
  });
});

describe('money', () => {
  it.each([
    ['kaffe 38 kr.', 38, 'Kaffe', 'food'],
    ['husleje 6.500 kr', 6500, 'Husleje', 'home'],
    ['betalte 95 kr for pizza', 95, 'Pizza', 'food'],
    ['pizza til 95 kroner', 95, 'Pizza', 'food'],
    ['togbillet 127,50 kr.', 127.5, 'Togbillet', 'travel'],
    ['frakke 740 kr', 740, 'Frakke', 'style'],
    ['frisør 450 kr', 450, 'Frisør', 'care'],
    ['50 kr', 50, 'Udgift', 'fun']
  ])('%s', (text, amount, title, category) => expect(one(text)).toEqual({ kind: 'expense', title, amount, category }));

  it('euros are euros', () => expect(one('hotel 60 €')).toMatchObject({ amount: 60, currency: 'EUR' }));
});

describe('habits and notes', () => {
  it.each<[string, Jot]>([
    ['gå en tur hver dag', { kind: 'habit', title: 'Gå en tur' }],
    ['hver morgen strække ud', { kind: 'habit', title: 'Strække ud', when: 'Morning' }],
    ['læse hver aften', { kind: 'habit', title: 'Læse', when: 'Evening' }],
    ['vane drikke vand', { kind: 'habit', title: 'Drikke vand' }],
    ['note: vinduesplads', { kind: 'note', title: 'vinduesplads' }],
    ['note opskriften på suppen', { kind: 'note', title: 'opskriften på suppen' }]
  ])('%s', (text, jot) => expect(one(text)).toEqual(jot));
});

it.each([
  ['Kyoto', 'japan'],
  ['Emmas bryllup', 'wedding'],
  ['Mormors fødselsdag', 'birthday'],
  ['Nytår i Rom', 'party'],
  ['Skiferie', 'mountains'],
  ['Juleaften', 'christmas'],
  ['Sommerhus', 'beach']
])('a countdown to %j is drawn as %s', (title, place) => expect(placeFor(title, grammar.pictures)).toBe(place));
