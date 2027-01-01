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
  expect(all(planner(formatsFor('sl')).quickAdd.placeholder(formatsFor('sl-SI').money(2.2, 'EUR')))).toEqual([
    { kind: 'event', title: 'Plavanje', date: '2026-12-31', start: 7 },
    { kind: 'expense', title: 'Kava', amount: 2.2, category: 'food', currency: 'EUR' },
    { kind: 'task', title: 'Poklicati na banko' }
  ]);
});

describe('days', () => {
  it.each([
    ['zobar jutri', '2026-12-31', 'Zobar'],
    ['pojutrišnjem prevzeti paket', '2027-01-01', 'Prevzeti paket'],
    ['v petek frizer', '2027-01-01', 'Frizer'],
    ['frizer v pet', '2027-01-01', 'Frizer'],
    ['v torek k zdravniku', '2027-01-05', 'K zdravniku'],
    ['naslednjo sredo sestanek', '2027-01-06', 'Sestanek'],
    ['oddati poročilo do srede', '2027-01-06', 'Oddati poročilo'],
    ['zdravnik 3. februarja', '2027-02-03', 'Zdravnik'],
    ['zdravnik 03.02', '2027-02-03', 'Zdravnik'],
    ['davki do 15. januarja', '2027-01-15', 'Davki'],
    ['dopust 5. junija 2028', '2028-06-05', 'Dopust'],
    ['Anin rojstni dan 8. marca', '2027-03-08', 'Anin rojstni dan']
  ])('%s', (text, date, title) => expect(one(text)).toEqual({ kind: 'event', title, date }));

  it('today stays among the tasks', () => expect(one('kupiti mleko danes')).toEqual({ kind: 'task', title: 'Kupiti mleko' }));
});

describe('times', () => {
  it.each([
    ['jutri ob 7 joga', '2026-12-31', 7, 'Joga'],
    ['nocoj ob 8 poklicati mamo', '2026-12-30', 20, 'Poklicati mamo'],
    ['zdravnik jutri ob 15:00', '2026-12-31', 15, 'Zdravnik'],
    ['vlak v pet ob 19.10', '2027-01-01', 19 + 10 / 60, 'Vlak'],
    ['pon 10:00 zobar', '2027-01-04', 10, 'Zobar'],
    ['vecerja ob 7', '2026-12-30', 19, 'Vecerja'],
    ['večerja ob pol 8', '2026-12-30', 19.5, 'Večerja'],
    ['sestanek ob 9. uri', '2026-12-30', 9, 'Sestanek'],
    ['trening ob 19h', '2026-12-30', 19, 'Trening'],
    ['sestanek ob 3 popoldne', '2026-12-30', 15, 'Sestanek'],
    ['let jutri ob 6 zjutraj', '2026-12-31', 6, 'Let'],
    ['kosilo z Ano opoldne', '2026-12-30', 12, 'Kosilo z Ano']
  ])('%s', (text, date, start, title) => expect(one(text)).toEqual({ kind: 'event', title, date, start }));

  it.each(['joga 2 uri', 'joga 2h', 'spakirati za 3 dni', 'prebrati 12 strani', 'pol kile moke', 'poklicati Majo'])('none in %j', (text) => expect(one(text)).toMatchObject({ kind: 'task' }));

  it.each([
    ['joga ob sredah ob 19:00', { title: 'Joga, vsako sredo', date: '2027-01-06', start: 19 }],
    ['vsak ponedeljek načrtovanje 9:30', { title: 'Načrtovanje, vsak ponedeljek', date: '2027-01-04', start: 9.5 }],
    ['vsako nedeljo savna', { title: 'Savna, vsako nedeljo', date: '2027-01-03' }]
  ])('%s goes on saying that it repeats', (text, event) => expect(one(text)).toEqual({ kind: 'event', ...event }));
});

it.each(['Do banke', 'Na tržnico', 'K zobarju'])('%s keeps the small word it begins with', (title) => expect(one(title.toLowerCase())).toEqual({ kind: 'task', title }));

describe('money', () => {
  it.each([
    ['kava 2,20 €', 2.2, 'Kava', 'food'],
    ['kava 2 evra', 2, 'Kava', 'food'],
    ['taksi 12,50 evrov', 12.5, 'Taksi', 'travel'],
    ['najemnina 1.200 €', 1200, 'Najemnina', 'home'],
    ['60 € za čevlje', 60, 'Čevlje', 'style'],
    ['plačala sem 9 evrov za šampon', 9, 'Šampon', 'care'],
    ['koncert 45 €', 45, 'Koncert', 'fun']
  ])('%s', (text, amount, title, category) => expect(one(text)).toEqual({ kind: 'expense', title, amount, category, currency: 'EUR' }));
});

it.each<[string, Jot]>([
  ['vsak dan sprehod', { kind: 'habit', title: 'Sprehod' }],
  ['raztezanje vsako jutro', { kind: 'habit', title: 'Raztezanje', when: 'Morning' }],
  ['brati vsak večer', { kind: 'habit', title: 'Brati', when: 'Evening' }],
  ['navada piti vodo', { kind: 'habit', title: 'Piti vodo' }],
  ['zapisek tisti recept za juho', { kind: 'note', title: 'tisti recept za juho' }],
  ['Ideja: mizica ob oknu', { kind: 'note', title: 'mizica ob oknu' }]
])('%s', (text, jot) => expect(one(text)).toEqual(jot));

it.each([
  ['Kjoto', 'japan'],
  ['Anina poroka', 'wedding'],
  ['Mamin rojstni dan', 'birthday'],
  ['Hvar', 'beach'],
  ['Bohinj', 'mountains'],
  ['Rim maja', 'italy'],
  ['nekaj drugega', 'balloons']
])('a countdown to %j is drawn as %s', (title, place) => expect(placeFor(title, grammar.pictures)).toBe(place));
