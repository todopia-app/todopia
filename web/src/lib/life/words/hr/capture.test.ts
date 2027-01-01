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
  expect(all(planner(formatsFor('hr')).quickAdd.placeholder(formatsFor('hr-HR').money(2.2, 'EUR')))).toEqual([
    { kind: 'event', title: 'Plivanje', date: '2026-12-31', start: 7 },
    { kind: 'expense', title: 'Kava', amount: 2.2, category: 'food', currency: 'EUR' },
    { kind: 'task', title: 'Nazvati banku' }
  ]);
});

it('knows the one month that changes behind „za”', () => {
  const { spentIn } = planner(formatsFor('hr')).money;
  expect([spentIn('veljača'), spentIn('prosinac'), spentIn('studeni')]).toEqual(['Troškovi za veljaču', 'Troškovi za prosinac', 'Troškovi za studeni']);
});

describe('days', () => {
  it.each([
    ['zubar sutra', '2026-12-31', 'Zubar'],
    ['prekosutra pokupiti paket', '2027-01-01', 'Pokupiti paket'],
    ['u petak frizer', '2027-01-01', 'Frizer'],
    ['frizer u pet', '2027-01-01', 'Frizer'],
    ['u utorak kod doktora', '2027-01-05', 'Kod doktora'],
    ['iduću srijedu sastanak', '2027-01-06', 'Sastanak'],
    ['predati izvještaj do srijede', '2027-01-06', 'Predati izvještaj'],
    ['doktor 3. veljače', '2027-02-03', 'Doktor'],
    ['doktor 03.02', '2027-02-03', 'Doktor'],
    ['porez do 15. siječnja', '2027-01-15', 'Porez'],
    ['godišnji 5. lipnja 2028', '2028-06-05', 'Godišnji'],
    ['Anin rođendan 8. ožujka', '2027-03-08', 'Anin rođendan']
  ])('%s', (text, date, title) => expect(one(text)).toEqual({ kind: 'event', title, date }));

  it('today stays among the tasks', () => expect(one('kupiti mlijeko danas')).toEqual({ kind: 'task', title: 'Kupiti mlijeko' }));
});

describe('times', () => {
  it.each([
    ['sutra u 7 joga', '2026-12-31', 7, 'Joga'],
    ['veceras u 8 nazvati mamu', '2026-12-30', 20, 'Nazvati mamu'],
    ['doktor sutra u 15:00', '2026-12-31', 15, 'Doktor'],
    ['vlak u pet u 19.10', '2027-01-01', 19 + 10 / 60, 'Vlak'],
    ['pon 10:00 zubar', '2027-01-04', 10, 'Zubar'],
    ['večera u 7', '2026-12-30', 19, 'Večera'],
    ['večera u pola 8', '2026-12-30', 19.5, 'Večera'],
    ['trening 19h', '2026-12-30', 19, 'Trening'],
    ['sastanak u 15 sati', '2026-12-30', 15, 'Sastanak'],
    ['sastanak u 3 popodne', '2026-12-30', 15, 'Sastanak'],
    ['let sutra u 6 ujutro', '2026-12-31', 6, 'Let'],
    ['ručak s Anom u podne', '2026-12-30', 12, 'Ručak s Anom']
  ])('%s', (text, date, start, title) => expect(one(text)).toEqual({ kind: 'event', title, date, start }));

  it.each(['joga 2 sata', 'joga 2h', 'spakirati se za 3 dana', 'pročitati 12 stranica', 'pola kile brašna', 'nazvati Svibora'])('none in %j', (text) => expect(one(text)).toMatchObject({ kind: 'task' }));

  it.each([
    ['joga srijedom u 19:00', { title: 'Joga, svake srijede', date: '2027-01-06', start: 19 }],
    ['svaki ponedjeljak planiranje 9:30', { title: 'Planiranje, svakog ponedjeljka', date: '2027-01-04', start: 9.5 }],
    ['svake nedjelje sauna', { title: 'Sauna, svake nedjelje', date: '2027-01-03' }]
  ])('%s goes on saying that it repeats', (text, event) => expect(one(text)).toEqual({ kind: 'event', ...event }));
});

it.each(['Do banke', 'Na plac', 'U šetnju'])('%s keeps the small word it begins with', (title) => expect(one(title.toLowerCase())).toEqual({ kind: 'task', title }));

describe('money', () => {
  it.each([
    ['kava 2,20 €', 2.2, 'Kava', 'food'],
    ['kava 2 eura', 2, 'Kava', 'food'],
    ['taksi 12,50 eura', 12.5, 'Taksi', 'travel'],
    ['najam 1.200 €', 1200, 'Najam', 'home'],
    ['60 € za cipele', 60, 'Cipele', 'style'],
    ['platila sam 9 eura za šampon', 9, 'Šampon', 'care'],
    ['koncert 45 €', 45, 'Koncert', 'fun']
  ])('%s', (text, amount, title, category) => expect(one(text)).toEqual({ kind: 'expense', title, amount, category, currency: 'EUR' }));
});

it.each<[string, Jot]>([
  ['svaki dan šetnja', { kind: 'habit', title: 'Šetnja' }],
  ['istezanje svako jutro', { kind: 'habit', title: 'Istezanje', when: 'Morning' }],
  ['čitati svaku večer', { kind: 'habit', title: 'Čitati', when: 'Evening' }],
  ['navika piti vodu', { kind: 'habit', title: 'Piti vodu' }],
  ['bilješka onaj recept za juhu', { kind: 'note', title: 'onaj recept za juhu' }],
  ['Ideja: stolić kraj prozora', { kind: 'note', title: 'stolić kraj prozora' }]
])('%s', (text, jot) => expect(one(text)).toEqual(jot));

it.each([
  ['Kyoto', 'japan'],
  ['Anino vjenčanje', 'wedding'],
  ['Mamin rođendan', 'birthday'],
  ['Hvar', 'beach'],
  ['Velebit', 'mountains'],
  ['Rim u svibnju', 'italy'],
  ['nešto drugo', 'balloons']
])('a countdown to %j is drawn as %s', (title, place) => expect(placeFor(title, grammar.pictures)).toBe(place));
