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
  expect(all(planner(formatsFor('de')).quickAdd.placeholder(formatsFor('de-DE').money(4.5, 'EUR')))).toEqual([
    { kind: 'event', title: 'Schwimmen', date: '2026-12-31', start: 7 },
    { kind: 'expense', title: 'Kaffee', amount: 4.5, category: 'food', currency: 'EUR' },
    { kind: 'task', title: 'Bank anrufen' }
  ]);
});

describe('days', () => {
  it.each([
    ['Zahnarzt morgen', '2026-12-31', 'Zahnarzt'],
    ['morgen Abend Kino', '2026-12-31', 'Kino'],
    ['übermorgen Paket abholen', '2027-01-01', 'Paket abholen'],
    ['am Freitag Friseur', '2027-01-01', 'Friseur'],
    ['Freitagabend Kino', '2027-01-01', 'Kino'],
    ['Friseur am Fr', '2027-01-01', 'Friseur'],
    ['nächsten Dienstag zum Arzt', '2027-01-05', 'Zum Arzt'],
    ['Zahnarzt am 3. Februar', '2027-02-03', 'Zahnarzt'],
    ['Zahnarzt 3. Feb.', '2027-02-03', 'Zahnarzt'],
    ['Zahnarzt 3.2.', '2027-02-03', 'Zahnarzt'],
    ['Steuer bis zum 31. Mai', '2027-05-31', 'Steuer'],
    ['Annas Geburtstag 8. März', '2027-03-08', 'Annas Geburtstag']
  ])('%s', (text, date, title) => expect(one(text)).toEqual({ kind: 'event', title, date }));

  it('today stays among the tasks', () => expect(one('heute Milch kaufen')).toEqual({ kind: 'task', title: 'Milch kaufen' }));
});

describe('times', () => {
  it.each([
    ['morgen um 7 Yoga', '2026-12-31', 7, 'Yoga'],
    ['morgen Abend um 8 Kino mit Ana', '2026-12-31', 20, 'Kino mit Ana'],
    ['heute Abend um 7 essen gehen', '2026-12-30', 19, 'Essen gehen'],
    ['Zahnarzt am 3. Februar um 9 Uhr', '2027-02-03', 9, 'Zahnarzt'],
    ['Freitag 18:30 Uhr Töpfern', '2027-01-01', 18.5, 'Töpfern'],
    ['Zug 7.30 Uhr', '2026-12-30', 7.5, 'Zug'],
    ['Treffen um halb 8', '2026-12-30', 7.5, 'Treffen'],
    ['Abendessen um halb 8', '2026-12-30', 19.5, 'Abendessen'],
    ['Anruf um 3', '2026-12-30', 15, 'Anruf'],
    ['Yoga um 19', '2026-12-30', 19, 'Yoga'],
    ['Laufen 7 Uhr morgens', '2026-12-30', 7, 'Laufen'],
    ['Telefonat 8 Uhr abends', '2026-12-30', 20, 'Telefonat'],
    ['So 11 Uhr Brunch', '2027-01-03', 11, 'Brunch']
  ])('%s', (text, date, start, title) => expect(one(text)).toEqual({ kind: 'event', title, date, start }));

  it.each(['3 Stunden wandern', '12 Seiten lesen', 'Mama rufen wir an', 'das Morgenlicht fotografieren', 'um den See laufen'])('none in %j', (text) =>
    expect(one(text)).toMatchObject({ kind: 'task' })
  );

  it.each([
    ['Yoga montags um 19', { title: 'Yoga, jeden Montag', date: '2027-01-04', start: 19 }],
    ['jeden Freitag Pizza', { title: 'Pizza, jeden Freitag', date: '2027-01-01' }]
  ])('%s goes on saying that it repeats', (text, event) => expect(one(text)).toEqual({ kind: 'event', ...event }));
});

it('a name keeps the small word it begins with', () => {
  expect(one('zum Arzt')).toEqual({ kind: 'task', title: 'Zum Arzt' });
  expect(one('morgen am See lesen')).toEqual({ kind: 'event', title: 'Am See lesen', date: '2026-12-31' });
  expect(one('Mama ruft an')).toEqual({ kind: 'task', title: 'Mama ruft an' });
});

describe('money', () => {
  it.each([
    ['Kaffee 4,50 €', 4.5, 'Kaffee', 'food'],
    ['Miete 1.200 €', 1200, 'Miete', 'home'],
    ['12 € für Pizza', 12, 'Pizza', 'food'],
    ['Pizza für 12 Euro', 12, 'Pizza', 'food'],
    ['Eis 3€', 3, 'Eis', 'food'],
    ['Preisschild 3 €', 3, 'Preisschild', 'fun'],
    ['Zugticket 27,50 €', 27.5, 'Zugticket', 'travel'],
    ['Anzug 90 €', 90, 'Anzug', 'style'],
    ['Mantel 74 €', 74, 'Mantel', 'style'],
    ['Friseur 42 €', 42, 'Friseur', 'care'],
    ['5 €', 5, 'Ausgabe', 'fun']
  ])('%s', (text, amount, title, category) => expect(one(text)).toEqual({ kind: 'expense', title, amount, category, currency: 'EUR' }));

  it('francs are francs', () => expect(one('Käse 12 Franken')).toMatchObject({ amount: 12, currency: 'CHF' }));
});

describe('habits and notes', () => {
  it.each<[string, Jot]>([
    ['jeden Tag spazieren', { kind: 'habit', title: 'Spazieren' }],
    ['jeden Morgen dehnen', { kind: 'habit', title: 'Dehnen', when: 'Morning' }],
    ['jeden Abend lesen', { kind: 'habit', title: 'Lesen', when: 'Evening' }],
    ['Gewohnheit Wasser trinken', { kind: 'habit', title: 'Wasser trinken' }],
    ['Notiz: Fensterplatz', { kind: 'note', title: 'Fensterplatz' }],
    ['Notiz das Suppenrezept', { kind: 'note', title: 'das Suppenrezept' }]
  ])('%s', (text, jot) => expect(one(text)).toEqual(jot));
});

it.each([
  ['Kyoto', 'japan'],
  ['Theos Hochzeit', 'wedding'],
  ['Omas Geburtstag', 'birthday'],
  ['Silvester in Rom', 'party'],
  ['Wanderwoche', 'mountains'],
  ['Römertopf', 'balloons']
])('a countdown to %j is drawn as %s', (title, place) => expect(placeFor(title, grammar.pictures)).toBe(place));
