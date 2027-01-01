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
  expect(all(planner(formatsFor('ru')).quickAdd.placeholder(formatsFor('ru-RU').money(240, 'RUB')))).toEqual([
    { kind: 'event', title: 'Бассейн', date: '2026-12-31', start: 7 },
    { kind: 'expense', title: 'Кофе', amount: 240, category: 'food', currency: 'RUB' },
    { kind: 'task', title: 'Позвонить в банк' }
  ]);
});

describe('days', () => {
  it.each([
    ['врач завтра', '2026-12-31', 'Врач'],
    ['завтра вечером кино', '2026-12-31', 'Кино'],
    ['послезавтра забрать посылку', '2027-01-01', 'Забрать посылку'],
    ['в пятницу маникюр', '2027-01-01', 'Маникюр'],
    ['маникюр в пт', '2027-01-01', 'Маникюр'],
    ['во вторник к врачу', '2027-01-05', 'К врачу'],
    ['в следующую среду отчёт', '2027-01-06', 'Отчёт'],
    ['врач 3 февраля', '2027-02-03', 'Врач'],
    ['врач 3-го февраля', '2027-02-03', 'Врач'],
    ['врач 03.02', '2027-02-03', 'Врач'],
    ['врач 3 фев', '2027-02-03', 'Врач'],
    ['сдать отчёт до 15 января', '2027-01-15', 'Сдать отчёт'],
    ['отпуск 5 июня 2028', '2028-06-05', 'Отпуск'],
    ['день рождения Кати 8 марта', '2027-03-08', 'День рождения Кати'],
    ['др мамы 30 декабря', '2026-12-30', 'Др мамы']
  ])('%s', (text, date, title) => expect(one(text)).toEqual({ kind: 'event', title, date }));

  it('today stays among the tasks', () => expect(one('купить молоко сегодня')).toEqual({ kind: 'task', title: 'Купить молоко' }));
});

describe('times', () => {
  it.each([
    ['завтра в 7 йога', '2026-12-31', 7, 'Йога'],
    ['завтра вечером в 7 кино', '2026-12-31', 19, 'Кино'],
    ['сегодня вечером в 8 созвон', '2026-12-30', 20, 'Созвон'],
    ['врач завтра в 15:00', '2026-12-31', 15, 'Врач'],
    ['поезд в пт в 19.10', '2027-01-01', 19 + 1 / 6, 'Поезд'],
    ['в субботу в 11 бранч с Аней', '2027-01-02', 11, 'Бранч с Аней'],
    ['пн 10:00 стоматолог', '2027-01-04', 10, 'Стоматолог'],
    ['ужин в 7', '2026-12-30', 19, 'Ужин'],
    ['встреча в 3 часа дня', '2026-12-30', 15, 'Встреча'],
    ['встреча в 3 дня', '2026-12-30', 15, 'Встреча'],
    ['встреча в 10 часов', '2026-12-30', 10, 'Встреча'],
    ['самолёт завтра в 6 утра', '2026-12-31', 6, 'Самолёт'],
    ['созвон в 7 вечера с Леной', '2026-12-30', 19, 'Созвон с Леной'],
    ['обед в полдень', '2026-12-30', 12, 'Обед'],
    ['запись на 10:30', '2026-12-30', 10.5, 'Запись']
  ])('%s', (text, date, start, title) => expect(one(text)).toEqual({ kind: 'event', title, date, start }));

  it.each(['йога 2 часа', 'собрать вещи на 3 дня', 'зайти в 2 магазина', 'прочитать 12 страниц', 'почта России', 'дочитать роман'])('none in %j', (text) =>
    expect(one(text)).toMatchObject({ kind: 'task' })
  );

  it.each([
    ['йога по средам в 19', { title: 'Йога, каждую среду', date: '2027-01-06', start: 19 }],
    ['каждый понедельник планёрка 9:30', { title: 'Планёрка, каждый понедельник', date: '2027-01-04', start: 9.5 }],
    ['каждое воскресенье баня', { title: 'Баня, каждое воскресенье', date: '2027-01-03' }]
  ])('%s goes on saying that it repeats', (text, event) => expect(one(text)).toEqual({ kind: 'event', ...event }));
});

describe('names keep the small words they begin with', () => {
  it.each([
    ['в банк', 'В банк'],
    ['за хлебом', 'За хлебом'],
    ['к врачу', 'К врачу']
  ])('%s', (text, title) => expect(one(text)).toEqual({ kind: 'task', title }));
  it('also behind a day', () => expect(one('завтра в банк')).toEqual({ kind: 'event', title: 'В банк', date: '2026-12-31' }));
});

describe('money', () => {
  it.each([
    ['кофе 200 ₽', 200, 'Кофе', 'food'],
    ['кофе 200р', 200, 'Кофе', 'food'],
    ['такси 450 руб.', 450, 'Такси', 'travel'],
    ['аренда 45 000 рублей', 45000, 'Аренда', 'home'],
    ['1 200 ₽ на кроссовки', 1200, 'Кроссовки', 'style'],
    ['потратила 350,50 р на шампунь', 350.5, 'Шампунь', 'care'],
    ['кофе за 200 р', 200, 'Кофе', 'food'],
    ['300 р', 300, 'Трата', 'fun'],
    ['концерт 2500 ₽', 2500, 'Концерт', 'fun']
  ])('%s', (text, amount, title, category) => expect(one(text)).toEqual({ kind: 'expense', title, amount, category, currency: 'RUB' }));

  it('dollars say nothing about the country', () => expect(one('кофе 4 $')).not.toHaveProperty('currency'));

  it.each([
    ['12 евро обед', 'EUR'],
    ['обед 12€', 'EUR'],
    ['кофе 90 грн', 'UAH'],
    ['кофе 45 лей', 'MDL'],
    ['кофе 1 200 тенге', 'KZT'],
    ['кофе 8 ₾', 'GEL']
  ])('%s says which money it was', (text, currency) => expect(one(text)).toMatchObject({ kind: 'expense', currency }));
});

describe('habits and notes', () => {
  it.each<[string, Jot]>([
    ['каждый день гулять', { kind: 'habit', title: 'Гулять' }],
    ['растяжка каждое утро', { kind: 'habit', title: 'Растяжка', when: 'Morning' }],
    ['читать по вечерам', { kind: 'habit', title: 'Читать', when: 'Evening' }],
    ['привычка пить воду', { kind: 'habit', title: 'Пить воду' }],
    ['заметка тот рецепт супа', { kind: 'note', title: 'тот рецепт супа' }],
    ['Идея: место у окна', { kind: 'note', title: 'место у окна' }]
  ])('%s', (text, jot) => expect(one(text)).toEqual(jot));
});

it.each([
  ['Киото', 'japan'],
  ['Свадьба Лены', 'wedding'],
  ['др мамы', 'birthday'],
  ['Новый год', 'party'],
  ['Отпуск на море', 'beach'],
  ['другое', 'balloons']
])('a countdown to %j is drawn as %s', (title, place) => expect(placeFor(title, grammar.pictures)).toBe(place));
