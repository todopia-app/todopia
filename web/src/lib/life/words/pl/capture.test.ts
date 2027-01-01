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
  expect(all(planner(formatsFor('pl')).quickAdd.placeholder(formatsFor('pl-PL').money(14, 'PLN')))).toEqual([
    { kind: 'event', title: 'Basen', date: '2026-12-31', start: 7 },
    { kind: 'expense', title: 'Kawa', amount: 14, category: 'food', currency: 'PLN' },
    { kind: 'task', title: 'Zadzwonić do banku' }
  ]);
});

describe('days', () => {
  it.each([
    ['dentysta jutro', '2026-12-31', 'Dentysta'],
    ['jutro wieczorem kino', '2026-12-31', 'Kino'],
    ['pojutrze odebrać paczkę', '2027-01-01', 'Odebrać paczkę'],
    ['w piątek fryzjer', '2027-01-01', 'Fryzjer'],
    ['w piatek fryzjer', '2027-01-01', 'Fryzjer'],
    ['fryzjer w pt', '2027-01-01', 'Fryzjer'],
    ['we wtorek do lekarza', '2027-01-05', 'Do lekarza'],
    ['w przyszłą środę raport', '2027-01-06', 'Raport'],
    ['lekarz 3 lutego', '2027-02-03', 'Lekarz'],
    ['lekarz 3. lutego', '2027-02-03', 'Lekarz'],
    ['lekarz 03.02', '2027-02-03', 'Lekarz'],
    ['oddać raport do 15 stycznia', '2027-01-15', 'Oddać raport'],
    ['urlop 5 czerwca 2028', '2028-06-05', 'Urlop'],
    ['urodziny Kasi 8 marca', '2027-03-08', 'Urodziny Kasi']
  ])('%s', (text, date, title) => expect(one(text)).toEqual({ kind: 'event', title, date }));

  it.each([
    ['kupić mleko dzisiaj', 'Kupić mleko']
  ])('%s stays among the tasks', (text, title) => expect(one(text)).toEqual({ kind: 'task', title }));
});

describe('times', () => {
  it.each([
    ['jutro o 7 joga', '2026-12-31', 7, 'Joga'],
    ['jutro wieczorem o 7 kino', '2026-12-31', 19, 'Kino'],
    ['dziś wieczorem o 8 telefon do mamy', '2026-12-30', 20, 'Telefon do mamy'],
    ['lekarz jutro o 15:00', '2026-12-31', 15, 'Lekarz'],
    ['pociąg w pt o 19.10', '2027-01-01', 19 + 10 / 60, 'Pociąg'],
    ['w sobotę o 11 brunch z Anią', '2027-01-02', 11, 'Brunch z Anią'],
    ['pon. 10:00 dentysta', '2027-01-04', 10, 'Dentysta'],
    ['kolacja o 7', '2026-12-30', 19, 'Kolacja'],
    ['kolacja o wpół do 8', '2026-12-30', 19.5, 'Kolacja'],
    ['spotkanie o godz. 15', '2026-12-30', 15, 'Spotkanie'],
    ['spotkanie o 3 po południu', '2026-12-30', 15, 'Spotkanie'],
    ['samolot jutro o 6 rano', '2026-12-31', 6, 'Samolot'],
    ['telefon o 7 wieczorem z Olą', '2026-12-30', 19, 'Telefon z Olą'],
    ['obiad w południe', '2026-12-30', 12, 'Obiad']
  ])('%s', (text, date, start, title) => expect(one(text)).toEqual({ kind: 'event', title, date, start }));

  it.each([
    'joga 2 godziny',
    'spakować się na 3 dni',
    'przeczytać 12 stron',
    'co kupić mamie',
    'zadzwonić do Mai'
  ])('none in %j', (text) => expect(one(text)).toMatchObject({ kind: 'task' }));

  it.each([
    ['joga w środy o 19', { title: 'Joga, co środę', date: '2027-01-06', start: 19 }],
    ['co środę joga o 19', { title: 'Joga, co środę', date: '2027-01-06', start: 19 }],
    ['w każdy poniedziałek planowanie 9:30', { title: 'Planowanie, co poniedziałek', date: '2027-01-04', start: 9.5 }],
    ['co niedzielę sauna', { title: 'Sauna, co niedzielę', date: '2027-01-03' }]
  ])('%s goes on saying that it repeats', (text, event) => expect(one(text)).toEqual({ kind: 'event', ...event }));
});

it.each<[string, Jot]>([
  ['do banku', { kind: 'task', title: 'Do banku' }],
  ['po chleb', { kind: 'task', title: 'Po chleb' }],
  ['na zakupy', { kind: 'task', title: 'Na zakupy' }],
  ['jutro w góry', { kind: 'event', title: 'W góry', date: '2026-12-31' }]
])('%s keeps the small words it begins with', (text, jot) => expect(one(text)).toEqual(jot));

describe('money', () => {
  it.each([
    ['kawa 14 zł', 14, 'Kawa', 'food'],
    ['kawa 14zł', 14, 'Kawa', 'food'],
    ['taksówka 32,50 zł', 32.5, 'Taksówka', 'travel'],
    ['czynsz 2 400 zł', 2400, 'Czynsz', 'home'],
    ['1200 zł na buty', 1200, 'Buty', 'style'],
    ['wydałam 35,90 zł na szampon', 35.9, 'Szampon', 'care'],
    ['kawa za 14 zł', 14, 'Kawa', 'food'],
    ['300 zł', 300, 'Wydatek', 'fun'],
    ['koncert 180 zł', 180, 'Koncert', 'fun']
  ])('%s', (text, amount, title, category) => expect(one(text)).toEqual({ kind: 'expense', title, amount, category, currency: 'PLN' }));

  it.each([
    ['kawa 4 $', undefined],
    ['obiad 12 euro', 'EUR'],
    ['obiad 300 koron', undefined]
  ])('%s says which money it was, or nothing', (text, currency) => expect((one(text) as { currency?: string }).currency).toBe(currency));
});

describe('habits and notes', () => {
  it.each<[string, Jot]>([
    ['codziennie spacer', { kind: 'habit', title: 'Spacer' }],
    ['rozciąganie co rano', { kind: 'habit', title: 'Rozciąganie', when: 'Morning' }],
    ['czytać co wieczór', { kind: 'habit', title: 'Czytać', when: 'Evening' }],
    ['codziennie rano joga', { kind: 'habit', title: 'Joga', when: 'Morning' }],
    ['nawyk pić wodę', { kind: 'habit', title: 'Pić wodę' }],
    ['notatka tamten przepis na zupę', { kind: 'note', title: 'tamten przepis na zupę' }],
    ['Pomysł: stolik przy oknie', { kind: 'note', title: 'stolik przy oknie' }]
  ])('%s', (text, jot) => expect(one(text)).toEqual(jot));
});

it.each([
  ['Kioto', 'japan'],
  ['Ślub Oli', 'wedding'],
  ['Urodziny mamy', 'birthday'],
  ['Nowy Rok', 'party'],
  ['Wakacje w Chorwacji', 'beach'],
  ['Tatry', 'mountains'],
  ['Rzym w maju', 'italy'],
  ['coś innego', 'balloons'],
  ['Zabieg', 'balloons'],
  ['Górnik', 'balloons']
])('a countdown to %j is drawn as %s', (title, place) => expect(placeFor(title, grammar.pictures)).toBe(place));
