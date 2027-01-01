import { describe, expect, it } from 'vitest';
import { readJotsIn, type Jot } from '../../domain/jots';
import { placeFor } from '../../domain/trip-places';
import { formatsFor } from '../formats';
import { tagOf } from '../locale';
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
  const f = formatsFor(`${tagOf('sr')}-RS`);
  expect(readJotsIn(grammar, planner(f).quickAdd.placeholder(f.money(250, 'RSD')), now, { currency: 'RSD', sign: f.symbol('RSD') })).toEqual([
    { kind: 'event', title: 'Plivanje', date: '2026-12-31', start: 7 },
    { kind: 'expense', title: 'Kafa', amount: 250, category: 'food', currency: 'RSD' },
    { kind: 'task', title: 'Zvati banku' }
  ]);
});

describe('days', () => {
  it.each([
    ['zubar sutra', '2026-12-31', 'Zubar'],
    ['prekosutra pokupiti paket', '2027-01-01', 'Pokupiti paket'],
    ['u petak frizer', '2027-01-01', 'Frizer'],
    ['frizer u pet', '2027-01-01', 'Frizer'],
    ['u cetvrtak kod doktora', '2026-12-31', 'Kod doktora'],
    ['sledeće srede sastanak', '2027-01-06', 'Sastanak'],
    ['predati izveštaj do srede', '2027-01-06', 'Predati izveštaj'],
    ['doktor 3. februara', '2027-02-03', 'Doktor'],
    ['doktor 03.02', '2027-02-03', 'Doktor'],
    ['porez do 15. januara', '2027-01-15', 'Porez'],
    ['odmor 5. juna 2028', '2028-06-05', 'Odmor'],
    ['Anin rodjendan 8. marta', '2027-03-08', 'Anin rodjendan'],
    ['зубар сутра', '2026-12-31', 'Зубар'],
    ['доктор 3. фебруара', '2027-02-03', 'Доктор']
  ])('%s', (text, date, title) => expect(one(text)).toEqual({ kind: 'event', title, date }));

  it('today stays among the tasks', () => expect(one('kupiti mleko danas')).toEqual({ kind: 'task', title: 'Kupiti mleko' }));
});

describe('times', () => {
  it.each([
    ['sutra u 7 joga', '2026-12-31', 7, 'Joga'],
    ['сутра у 7 јога', '2026-12-31', 7, 'Јога'],
    ['večeras u 8 zvati mamu', '2026-12-30', 20, 'Zvati mamu'],
    ['doktor sutra u 15:00', '2026-12-31', 15, 'Doktor'],
    ['voz u pet u 19.10', '2027-01-01', 19 + 10 / 60, 'Voz'],
    ['pon 10:00 zubar', '2027-01-04', 10, 'Zubar'],
    ['večera u 7', '2026-12-30', 19, 'Večera'],
    ['večera u pola 8', '2026-12-30', 19.5, 'Večera'],
    ['trening 19h', '2026-12-30', 19, 'Trening'],
    ['sastanak u 15 časova', '2026-12-30', 15, 'Sastanak'],
    ['sastanak u 3 popodne', '2026-12-30', 15, 'Sastanak'],
    ['let sutra u 6 ujutru', '2026-12-31', 6, 'Let'],
    ['ručak s Anom u podne', '2026-12-30', 12, 'Ručak s Anom']
  ])('%s', (text, date, start, title) => expect(one(text)).toEqual({ kind: 'event', title, date, start }));

  it.each(['joga 2 sata', 'joga 2h', 'spakovati se za 3 dana', 'pročitati 12 strana', 'pola kile brašna', 'zvati Maju'])('none in %j', (text) => expect(one(text)).toMatchObject({ kind: 'task' }));

  it.each([
    ['joga sredom u 19:00', { title: 'Joga, svake srede', date: '2027-01-06', start: 19 }],
    ['svaki ponedeljak planiranje 9:30', { title: 'Planiranje, svakog ponedeljka', date: '2027-01-04', start: 9.5 }],
    ['svake nedelje sauna', { title: 'Sauna, svake nedelje', date: '2027-01-03' }]
  ])('%s goes on saying that it repeats', (text, event) => expect(one(text)).toEqual({ kind: 'event', ...event }));
});

it.each(['Do banke', 'Na pijacu', 'U šetnju'])('%s keeps the small word it begins with', (title) => expect(one(title.toLowerCase())).toEqual({ kind: 'task', title }));

describe('money', () => {
  it.each([
    ['kafa 250 din', 250, 'Kafa', 'food'],
    ['кафа 250 динара', 250, 'Кафа', 'food'],
    ['taksi 650 RSD', 650, 'Taksi', 'travel'],
    ['kirija 40.000 dinara', 40000, 'Kirija', 'home'],
    ['6000 din za cipele', 6000, 'Cipele', 'style'],
    ['platila sam 900 dinara za šampon', 900, 'Šampon', 'care'],
    ['koncert 3500 din.', 3500, 'Koncert', 'fun']
  ])('%s', (text, amount, title, category) => expect(one(text)).toEqual({ kind: 'expense', title, amount, category, currency: 'RSD' }));
  it('euros are euros', () => expect(one('kirija 350 evra')).toMatchObject({ amount: 350, currency: 'EUR' }));
});

it.each<[string, Jot]>([
  ['svaki dan šetnja', { kind: 'habit', title: 'Šetnja' }],
  ['istezanje svako jutro', { kind: 'habit', title: 'Istezanje', when: 'Morning' }],
  ['čitati svako veče', { kind: 'habit', title: 'Čitati', when: 'Evening' }],
  ['navika piti vodu', { kind: 'habit', title: 'Piti vodu' }],
  ['beleška onaj recept za supu', { kind: 'note', title: 'onaj recept za supu' }],
  ['Ideja: stočić pored prozora', { kind: 'note', title: 'stočić pored prozora' }]
])('%s', (text, jot) => expect(one(text)).toEqual(jot));

it.each([
  ['Kjoto', 'japan'],
  ['Anina svadba', 'wedding'],
  ['Mamin rođendan', 'birthday'],
  ['Budva', 'beach'],
  ['Копаоник', 'mountains'],
  ['Rim u maju', 'italy'],
  ['nešto drugo', 'balloons']
])('a countdown to %j is drawn as %s', (title, place) => expect(placeFor(title, grammar.pictures)).toBe(place));
