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
  expect(all(planner(formatsFor('bg')).quickAdd.placeholder(formatsFor('bg-BG').money(2.5, 'EUR')))).toEqual([
    { kind: 'event', title: 'Басейн', date: '2026-12-31', start: 7 },
    { kind: 'expense', title: 'Кафе', amount: 2.5, category: 'food', currency: 'EUR' },
    { kind: 'task', title: 'Да звънна в банката' }
  ]);
});

describe('days', () => {
  it.each([
    ['зъболекар утре', '2026-12-31', 'Зъболекар'],
    ['utre зъболекар', '2026-12-31', 'Зъболекар'],
    ['вдругиден да взема пратката', '2027-01-01', 'Да взема пратката'],
    ['в петък фризьор', '2027-01-01', 'Фризьор'],
    ['фризьор в пт', '2027-01-01', 'Фризьор'],
    ['във вторник на лекар', '2027-01-05', 'На лекар'],
    ['следващата сряда отчет', '2027-01-06', 'Отчет'],
    ['да пратя отчета до сряда', '2027-01-06', 'Да пратя отчета'],
    ['лекар на 3 февруари', '2027-02-03', 'Лекар'],
    ['лекар 3-ти февруари', '2027-02-03', 'Лекар'],
    ['лекар 03.02', '2027-02-03', 'Лекар'],
    ['данъци до 15 януари', '2027-01-15', 'Данъци'],
    ['отпуск 5 юни 2028', '2028-06-05', 'Отпуск'],
    ['рожден ден на Ани 8 март', '2027-03-08', 'Рожден ден на Ани']
  ])('%s', (text, date, title) => expect(one(text)).toEqual({ kind: 'event', title, date }));

  it('today stays among the tasks', () => expect(one('да купя мляко днес')).toEqual({ kind: 'task', title: 'Да купя мляко' }));
});

describe('times', () => {
  it.each([
    ['утре в 7 йога', '2026-12-31', 7, 'Йога'],
    ['довечера в 8 да звънна на мама', '2026-12-30', 20, 'Да звънна на мама'],
    ['лекар утре в 15:00', '2026-12-31', 15, 'Лекар'],
    ['лекар утре в 9 часа', '2026-12-31', 9, 'Лекар'],
    ['среща в 15 ч.', '2026-12-30', 15, 'Среща'],
    ['влак в пт в 19.10', '2027-01-01', 19 + 10 / 60, 'Влак'],
    ['вечеря в 7', '2026-12-30', 19, 'Вечеря'],
    ['вечеря в 7 и половина', '2026-12-30', 19.5, 'Вечеря'],
    ['среща в 11 без 15', '2026-12-30', 10.75, 'Среща'],
    ['среща в 3 следобед', '2026-12-30', 15, 'Среща'],
    ['полет утре в 6 сутринта', '2026-12-31', 6, 'Полет']
  ])('%s', (text, date, start, title) => expect(one(text)).toEqual({ kind: 'event', title, date, start }));

  it.each(['йога 2 часа', 'багаж за 3 дни', 'да прочета 12 страници', 'май е време за почивка', 'да звънна на Мая'])('none in %j', (text) => expect(one(text)).toMatchObject({ kind: 'task' }));

  it.each([
    ['йога всяка сряда в 19:00', { title: 'Йога, всяка сряда', date: '2027-01-06', start: 19 }],
    ['всеки понеделник планиране 9:30', { title: 'Планиране, всеки понеделник', date: '2027-01-04', start: 9.5 }],
    ['всяка неделя сауна', { title: 'Сауна, всяка неделя', date: '2027-01-03' }]
  ])('%s goes on saying that it repeats', (text, event) => expect(one(text)).toEqual({ kind: 'event', ...event }));
});

it.each(['До банката', 'На пазар', 'За хляб'])('%s keeps the small word it begins with', (title) => expect(one(title.toLowerCase())).toEqual({ kind: 'task', title }));

describe('money', () => {
  it.each([
    ['кафе 2,50 €', 2.5, 'Кафе', 'food'],
    ['кафе 2 евро', 2, 'Кафе', 'food'],
    ['такси 12,50 евро', 12.5, 'Такси', 'travel'],
    ['наем 1 200 €', 1200, 'Наем', 'home'],
    ['60 € за обувки', 60, 'Обувки', 'style'],
    ['платих 9 евро за шампоан', 9, 'Шампоан', 'care'],
    ['концерт 45 €', 45, 'Концерт', 'fun']
  ])('%s', (text, amount, title, category) => expect(one(text)).toEqual({ kind: 'expense', title, amount, category, currency: 'EUR' }));
  it('levs are a price, too', () => expect(one('обяд 14 лв.')).toEqual({ kind: 'expense', title: 'Обяд', amount: 14, category: 'food' }));
});

it.each<[string, Jot]>([
  ['всеки ден разходка', { kind: 'habit', title: 'Разходка' }],
  ['разтягане всяка сутрин', { kind: 'habit', title: 'Разтягане', when: 'Morning' }],
  ['четене всяка вечер', { kind: 'habit', title: 'Четене', when: 'Evening' }],
  ['навик пия вода', { kind: 'habit', title: 'Пия вода' }],
  ['бележка онази рецепта за супа', { kind: 'note', title: 'онази рецепта за супа' }],
  ['Идея: масичка до прозореца', { kind: 'note', title: 'масичка до прозореца' }]
])('%s', (text, jot) => expect(one(text)).toEqual(jot));

it.each([
  ['Киото', 'japan'],
  ['Сватбата на Ели', 'wedding'],
  ['Рожденият ден на мама', 'birthday'],
  ['Созопол', 'beach'],
  ['Банско', 'mountains'],
  ['Рим през май', 'italy'],
  ['нещо друго', 'balloons']
])('a countdown to %j is drawn as %s', (title, place) => expect(placeFor(title, grammar.pictures)).toBe(place));
