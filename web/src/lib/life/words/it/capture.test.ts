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

it.each([
  ['it-IT', 'EUR'],
  ['it-CH', 'CHF']
] as const)('understands its own example in %s', (locale, currency) => {
  expect(all(planner(formatsFor('it')).quickAdd.placeholder(formatsFor(locale).money(4.5, currency)))).toEqual([
    { kind: 'event', title: 'Nuoto', date: '2026-12-31', start: 7 },
    { kind: 'expense', title: 'Caffè', amount: 4.5, category: 'food', currency },
    { kind: 'task', title: 'Chiamare la banca' }
  ]);
});

describe('days', () => {
  it.each([
    ['dentista domani', '2026-12-31', 'Dentista'],
    ['domani sera cinema', '2026-12-31', 'Cinema'],
    ['domattina corsa', '2026-12-31', 'Corsa'],
    ['dopodomani ritirare il pacco', '2027-01-01', 'Ritirare il pacco'],
    ['parrucchiere venerdì', '2027-01-01', 'Parrucchiere'],
    ['yoga lunedi mattina', '2027-01-04', 'Yoga'],
    ['martedì prossimo dal dentista', '2027-01-05', 'Dal dentista'],
    ['parrucchiere ven', '2027-01-01', 'Parrucchiere'],
    ['dentista il 3 febbraio', '2027-02-03', 'Dentista'],
    ['dentista 3 feb', '2027-02-03', 'Dentista'],
    ['dentista il 3/2', '2027-02-03', 'Dentista'],
    ['tasse entro il 30 giugno 2027', '2027-06-30', 'Tasse'],
    ["festa l'8 marzo", '2027-03-08', 'Festa'],
    ['compleanno di Anna 11 marzo', '2027-03-11', 'Compleanno di Anna']
  ])('%s', (text, date, title) => expect(one(text)).toEqual({ kind: 'event', title, date }));

  it('today stays among the tasks', () => expect(one('oggi comprare il latte')).toEqual({ kind: 'task', title: 'Comprare il latte' }));
});

describe('times', () => {
  it.each([
    ['domani alle 7 yoga', '2026-12-31', 7, 'Yoga'],
    ['domani cinema alle 8 con Anna', '2026-12-31', 20, 'Cinema con Anna'],
    ['cena alle 8 e mezza', '2026-12-30', 20.5, 'Cena'],
    ['riunione alle 11 meno un quarto', '2026-12-30', 10.75, 'Riunione'],
    ['stasera alle 9 cena da mamma', '2026-12-30', 21, 'Cena da mamma'],
    ['treno alle 18.40', '2026-12-30', 18 + 40 / 60, 'Treno'],
    ['yoga ore 19', '2026-12-30', 19, 'Yoga'],
    ['ceramica venerdì 18:30', '2027-01-01', 18.5, 'Ceramica'],
    ['corsa alle 6 di mattina', '2026-12-30', 6, 'Corsa'],
    ['chiamata alle 3', '2026-12-30', 15, 'Chiamata'],
    ["chiamata all'1", '2026-12-30', 13, 'Chiamata'],
    ['pranzo a mezzogiorno con Teo', '2026-12-30', 12, 'Pranzo con Teo'],
    ['dentista il 3 febbraio alle 9:30', '2027-02-03', 9.5, 'Dentista']
  ])('%s', (text, date, start, title) => expect(one(text)).toEqual({ kind: 'event', title, date, start: expect.closeTo(start) }));

  it.each(['camminare 2 ore', 'leggere 12 pagine', 'andare al mare', '1/2 chilo di pane', 'telefonare alle ragazze'])('none in %j', (text) =>
    expect(one(text)).toMatchObject({ kind: 'task' })
  );

  it.each([
    ['yoga il lunedì alle 19', { title: 'Yoga, ogni lunedì', date: '2027-01-04', start: 19 }],
    ['ogni venerdì pizza', { title: 'Pizza, ogni venerdì', date: '2027-01-01' }],
    ['mercatino la domenica', { title: 'Mercatino, ogni domenica', date: '2027-01-03' }]
  ])('%s goes on saying that it repeats', (text, event) => expect(one(text)).toEqual({ kind: 'event', ...event }));
});

describe('money', () => {
  it.each([
    ['caffè 1,20 €', 1.2, 'Caffè', 'food'],
    ['affitto 1.200 €', 1200, 'Affitto', 'home'],
    ['12 € per una pizza', 12, 'Una pizza', 'food'],
    ['pizza per 12 euro', 12, 'Pizza', 'food'],
    ['speso 30 € di luce', 30, 'Luce', 'home'],
    ['treno 27,50 €', 27.5, 'Treno', 'travel'],
    ['scarpe 60€', 60, 'Scarpe', 'style'],
    ['parrucchiere 42 €', 42, 'Parrucchiere', 'care'],
    ['5 €', 5, 'Qualcosa', 'fun']
  ])('%s', (text, amount, title, category) => expect(one(text)).toEqual({ kind: 'expense', title, amount, category, currency: 'EUR' }));

  it('francs are francs', () => expect(one('formaggio 12 franchi')).toMatchObject({ amount: 12, currency: 'CHF' }));
});

describe('habits and notes', () => {
  it.each<[string, Jot]>([
    ['camminare ogni giorno', { kind: 'habit', title: 'Camminare' }],
    ['ogni mattina stretching', { kind: 'habit', title: 'Stretching', when: 'Morning' }],
    ['leggere tutte le sere', { kind: 'habit', title: 'Leggere', when: 'Evening' }],
    ['abitudine bere acqua', { kind: 'habit', title: 'Bere acqua' }],
    ['nota: posto al finestrino', { kind: 'note', title: 'posto al finestrino' }],
    ['nota la ricetta della zuppa', { kind: 'note', title: 'la ricetta della zuppa' }]
  ])('%s', (text, jot) => expect(one(text)).toEqual(jot));
});

it.each([
  ['Kyoto', 'japan'],
  ['Matrimonio di Teo', 'wedding'],
  ['Compleanno della nonna', 'birthday'],
  ['Capodanno a Roma', 'party'],
  ['Settimana bianca', 'mountains'],
  ['Una settimana al mare', 'beach'],
  ['Ponte di maggio', 'balloons']
])('a countdown to %j is drawn as %s', (title, place) => expect(placeFor(title, grammar.pictures)).toBe(place));
