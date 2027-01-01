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
  expect(all(planner(formatsFor('nl')).quickAdd.placeholder(formatsFor('nl-NL').money(3.8, 'EUR')))).toEqual([
    { kind: 'event', title: 'Zwemmen', date: '2026-12-31', start: 7 },
    { kind: 'expense', title: 'Koffie', amount: 3.8, category: 'food', currency: 'EUR' },
    { kind: 'task', title: 'Bank bellen' }
  ]);
});

describe('days', () => {
  it.each([
    ['tandarts morgen', '2026-12-31', 'Tandarts'],
    ['morgenavond film', '2026-12-31', 'Film'],
    ['overmorgen pakketje ophalen', '2027-01-01', 'Pakketje ophalen'],
    ['vrijdag kapper', '2027-01-01', 'Kapper'],
    ['vrijdagavond film', '2027-01-01', 'Film'],
    ['kapper op vr', '2027-01-01', 'Kapper'],
    ['volgende dinsdag naar de dokter', '2027-01-05', 'Naar de dokter'],
    ['tandarts 3 februari', '2027-02-03', 'Tandarts'],
    ['tandarts 3e februari', '2027-02-03', 'Tandarts'],
    ['tandarts op 3 feb.', '2027-02-03', 'Tandarts'],
    ['belasting vóór 1 mei', '2027-05-01', 'Belasting'],
    ['vakantie 5 juni 2028', '2028-06-05', 'Vakantie'],
    ['verjaardag oma 8 maart', '2027-03-08', 'Verjaardag oma'],
    ['Noor jarig 30 december', '2026-12-30', 'Noor jarig']
  ])('%s', (text, date, title) => expect(one(text)).toEqual({ kind: 'event', title, date }));

  it.each([
    ['vandaag melk kopen', 'Melk kopen']
  ])('%s stays among the tasks', (text, title) => expect(one(text)).toEqual({ kind: 'task', title }));
});

describe('times', () => {
  it.each([
    ['morgen om 7 yoga', '2026-12-31', 7, 'Yoga'],
    ['morgenavond om 8 film met Ana', '2026-12-31', 20, 'Film met Ana'],
    ['vanavond om 7 uit eten', '2026-12-30', 19, 'Uit eten'],
    ['tandarts 3 februari om 9 uur', '2027-02-03', 9, 'Tandarts'],
    ['vrijdag 18:30 keramiek', '2027-01-01', 18.5, 'Keramiek'],
    ['trein om 7.30', '2026-12-30', 7.5, 'Trein'],
    ['afspraak om half 8', '2026-12-30', 7.5, 'Afspraak'],
    ['eten om half 8', '2026-12-30', 19.5, 'Eten'],
    ['bellen om 3', '2026-12-30', 15, 'Bellen'],
    ['yoga om 19 uur', '2026-12-30', 19, 'Yoga'],
    ["hardlopen om 7 uur 's ochtends", '2026-12-30', 7, 'Hardlopen'],
    ['mama bellen om 8 uur ’s avonds', '2026-12-30', 20, 'Mama bellen'],
    ['zo 11:00 brunch', '2027-01-03', 11, 'Brunch'],
    ['zaterdag om 11 brunch met Ana', '2027-01-02', 11, 'Brunch met Ana'],
    ['lunch tussen de middag', '2026-12-30', 12, 'Lunch']
  ])('%s', (text, date, start, title) => expect(one(text)).toEqual({ kind: 'event', title, date, start }));

  it.each([
    '2 uur wandelen',
    '12 pagina’s lezen',
    'bel mama op',
    'om het meer lopen'
  ])('none in %j', (text) => expect(one(text)).toMatchObject({ kind: 'task' }));

  it.each([
    ['yoga elke woensdag om 19 uur', { title: 'Yoga, elke woensdag', date: '2027-01-06', start: 19 }],
    ['elke vrijdag pizza', { title: 'Pizza, elke vrijdag', date: '2027-01-01' }],
    ['’s maandags om 9 yoga', { title: 'Yoga, elke maandag', date: '2027-01-04', start: 9 }]
  ])('%s goes on saying that it repeats', (text, event) => expect(one(text)).toEqual({ kind: 'event', ...event }));
});

it.each<[string, Jot]>([
  ['naar de bank', { kind: 'task', title: 'Naar de bank' }],
  ['in bad', { kind: 'task', title: 'In bad' }],
  ['morgen in bad', { kind: 'event', title: 'In bad', date: '2026-12-31' }]
])('%s keeps the small words it begins with', (text, jot) => expect(one(text)).toEqual(jot));

describe('money', () => {
  it.each([
    ['koffie € 3,80', 3.8, 'Koffie', 'food'],
    ['huur € 1.200', 1200, 'Huur', 'home'],
    ['12 euro voor pizza', 12, 'Pizza', 'food'],
    ['pizza voor 12 euro', 12, 'Pizza', 'food'],
    ['prijskaartje 3 €', 3, 'Prijskaartje', 'fun'],
    ['treinkaartje 27,50 euro', 27.5, 'Treinkaartje', 'travel'],
    ['30 euro aan boodschappen', 30, 'Boodschappen', 'food'],
    ['kapper 42 euro', 42, 'Kapper', 'care'],
    ['5 euro', 5, 'Uitgave', 'fun'],
    ['concert € 45', 45, 'Concert', 'fun']
  ])('%s', (text, amount, title, category) => expect(one(text)).toEqual({ kind: 'expense', title, amount, category, currency: 'EUR' }));

  it.each([
    ['kaas 12 pond', 'GBP'],
    ['koffie $4', undefined]
  ])('%s says which money it was, or nothing', (text, currency) => expect((one(text) as { currency?: string }).currency).toBe(currency));
});

describe('habits and notes', () => {
  it.each<[string, Jot]>([
    ['elke dag wandelen', { kind: 'habit', title: 'Wandelen' }],
    ['stretchen elke ochtend', { kind: 'habit', title: 'Stretchen', when: 'Morning' }],
    ['elke avond lezen', { kind: 'habit', title: 'Lezen', when: 'Evening' }],
    ['gewoonte water drinken', { kind: 'habit', title: 'Water drinken' }],
    ['notitie dat soeprecept', { kind: 'note', title: 'dat soeprecept' }],
    ['Idee: tafeltje bij het raam', { kind: 'note', title: 'tafeltje bij het raam' }]
  ])('%s', (text, jot) => expect(one(text)).toEqual(jot));
});

it.each([
  ['Kyoto', 'japan'],
  ['Bruiloft van Noor', 'wedding'],
  ['oma jarig', 'birthday'],
  ['Oud en nieuw', 'party'],
  ['Texel', 'beach'],
  ['Wintersport', 'mountains'],
  ['Koningsdag', 'party'],
  ['iets anders', 'balloons']
])('a countdown to %j is drawn as %s', (title, place) => expect(placeFor(title, grammar.pictures)).toBe(place));
