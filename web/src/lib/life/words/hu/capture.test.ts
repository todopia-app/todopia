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
const { money, quickAdd } = planner(formatsFor('hu'));

it('understands its own example', () => {
  expect(all(quickAdd.placeholder(formatsFor('hu-HU').money(900, 'HUF')))).toEqual([
    { kind: 'event', title: 'Úszás', date: '2026-12-31', start: 7 },
    { kind: 'expense', title: 'Kávé', amount: 900, category: 'food', currency: 'HUF' },
    { kind: 'task', title: 'Felhívni a bankot' }
  ]);
});

it('gives the months their endings', () => {
  expect(['január', 'augusztus', 'október', 'december'].map(money.leftIn)).toEqual(['maradt januárban', 'maradt augusztusban', 'maradt októberben', 'maradt decemberben']);
});

describe('days', () => {
  it.each([
    ['holnap fogorvos', '2026-12-31', 'Fogorvos'],
    ['holnap este mozi', '2026-12-31', 'Mozi'],
    ['holnapután csomag', '2027-01-01', 'Csomag'],
    ['pénteken fodrász', '2027-01-01', 'Fodrász'],
    ['penteken fodrasz', '2027-01-01', 'Fodrasz'],
    ['jövő kedden orvos', '2027-01-05', 'Orvos'],
    ['fogorvos február 3.', '2027-02-03', 'Fogorvos'],
    ['fogorvos február 3-án', '2027-02-03', 'Fogorvos'],
    ['2027. február 3-án fogorvos', '2027-02-03', 'Fogorvos'],
    ['fogorvos feb. 3', '2027-02-03', 'Fogorvos'],
    ['fogorvos 2/3', '2027-02-03', 'Fogorvos'],
    ['fogorvos 02.03.', '2027-02-03', 'Fogorvos'],
    ['fogorvos 2027.02.03.', '2027-02-03', 'Fogorvos'],
    ['Anna születésnapja március 8', '2027-03-08', 'Anna születésnapja']
  ])('%s', (text, date, title) => expect(one(text)).toEqual({ kind: 'event', title, date }));

  it('today stays among the tasks', () => expect(one('ma tejet venni')).toEqual({ kind: 'task', title: 'Tejet venni' }));
});

describe('times', () => {
  it.each([
    ['holnap 7-kor jóga', '2026-12-31', 7, 'Jóga'],
    ['holnap este 8-kor mozi Annával', '2026-12-31', 20, 'Mozi Annával'],
    ['ma este 7-kor vacsora', '2026-12-30', 19, 'Vacsora'],
    ['február 3-án 9-kor fogorvos', '2027-02-03', 9, 'Fogorvos'],
    ['pénteken 18:30-kor kerámia', '2027-01-01', 18.5, 'Kerámia'],
    ['repülő 5:30-kor', '2026-12-30', 5.5, 'Repülő'],
    ['megbeszélés fél 8-kor', '2026-12-30', 7.5, 'Megbeszélés'],
    ['vacsora fél 8-kor', '2026-12-30', 19.5, 'Vacsora'],
    ['háromnegyed 9-kor vonat', '2026-12-30', 8.75, 'Vonat'],
    ['reggel 6-kor futás', '2026-12-30', 6, 'Futás'],
    ['délután 5 órakor fodrász', '2026-12-30', 17, 'Fodrász'],
    ['telefon 3-kor', '2026-12-30', 15, 'Telefon'],
    ['délben ebéd Teóval', '2026-12-30', 12, 'Ebéd Teóval']
  ])('%s', (text, date, start, title) => expect(one(text)).toEqual({ kind: 'event', title, date, start }));

  it.each(['3 óra túrázás', '12 oldalt olvasni', 'felhívni anyát', 'elvinni a kabátot'])('none in %j', (text) => expect(one(text)).toMatchObject({ kind: 'task' }));

  it('goes on saying that it repeats', () => {
    expect(one('minden pénteken pizza')).toEqual({ kind: 'event', title: 'Pizza, minden pénteken', date: '2027-01-01' });
    expect(one('jóga hétfőnként 19:00')).toEqual({ kind: 'event', title: 'Jóga, minden hétfőn', date: '2027-01-04', start: 19 });
  });
});

describe('money', () => {
  it.each([
    ['kávé 900 Ft', 900, 'Kávé', 'food'],
    ['lakbér 180 000 Ft', 180_000, 'Lakbér', 'home'],
    ['lakbér 180 ezer forint', 180_000, 'Lakbér', 'home'],
    ['pizza 3200 forintért', 3200, 'Pizza', 'food'],
    ['vonatjegy 2.500 ft', 2500, 'Vonatjegy', 'travel'],
    ['kabát 24 000 Ft', 24_000, 'Kabát', 'style'],
    ['fodrász 9000 Ft', 9000, 'Fodrász', 'care'],
    ['500 Ft', 500, 'Kiadás', 'fun']
  ])('%s', (text, amount, title, category) => expect(one(text)).toEqual({ kind: 'expense', title, amount, category, currency: 'HUF' }));
});

describe('habits and notes', () => {
  it.each<[string, Jot]>([
    ['minden nap séta', { kind: 'habit', title: 'Séta' }],
    ['nyújtás minden reggel', { kind: 'habit', title: 'Nyújtás', when: 'Morning' }],
    ['esténként olvasás', { kind: 'habit', title: 'Olvasás', when: 'Evening' }],
    ['szokás vízivás', { kind: 'habit', title: 'Vízivás' }],
    ['jegyzet: ablak melletti hely', { kind: 'note', title: 'ablak melletti hely' }],
    ['jegyzet a leves receptje', { kind: 'note', title: 'a leves receptje' }]
  ])('%s', (text, jot) => expect(one(text)).toEqual(jot));
});

it.each([
  ['Kiotó', 'japan'],
  ['Eszter esküvője', 'wedding'],
  ['Anna szülinapja', 'birthday'],
  ['Balaton', 'beach'],
  ['Szilveszter Rómában', 'party'],
  ['Tátra', 'mountains'],
  ['Ballagás', 'study']
])('a countdown to %j is drawn as %s', (title, place) => expect(placeFor(title, grammar.pictures)).toBe(place));
