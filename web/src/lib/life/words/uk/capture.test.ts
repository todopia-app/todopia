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
  expect(all(planner(formatsFor('uk')).quickAdd.placeholder(formatsFor('uk-UA').money(75, 'UAH')))).toEqual([
    { kind: 'event', title: 'Басейн', date: '2026-12-31', start: 7 },
    { kind: 'expense', title: 'Кава', amount: 75, category: 'food', currency: 'UAH' },
    { kind: 'task', title: 'Подзвонити в банк' }
  ]);
});

it.each([
  ['Арія', 'Привіт, Аріє'],
  ['Олена', 'Привіт, Олено'],
  ['Наталя', 'Привіт, Наталю'],
  ['Дар’я', 'Привіт, Дар’є'],
  ['Андрій', 'Привіт, Андрію'],
  ['Ілля', 'Привіт, Ілле'],
  ['Олег', 'Привіт, Олег'],
  ['Anna', 'Привіт, Anna'],
  ['Олена й Тарас', 'Привіт, Олена й Тарас'],
  ['', 'Привіт']
])('calls %j by the name', (name, greeting) => expect(planner(formatsFor('uk')).hero.greetings.morning(name)).toBe(greeting));

describe('days', () => {
  it.each([
    ['лікар завтра', '2026-12-31', 'Лікар'],
    ['завтра ввечері кіно', '2026-12-31', 'Кіно'],
    ['післязавтра забрати посилку', '2027-01-01', 'Забрати посилку'],
    ['у п’ятницю манікюр', '2027-01-01', 'Манікюр'],
    ["в п'ятницю манікюр", '2027-01-01', 'Манікюр'],
    ['манікюр у пт', '2027-01-01', 'Манікюр'],
    ['у вівторок до лікаря', '2027-01-05', 'До лікаря'],
    ['наступної середи звіт', '2027-01-06', 'Звіт'],
    ['лікар 3 лютого', '2027-02-03', 'Лікар'],
    ['лікар 3-го лютого', '2027-02-03', 'Лікар'],
    ['лікар 03.02', '2027-02-03', 'Лікар'],
    ['здати звіт до 15 січня', '2027-01-15', 'Здати звіт'],
    ['відпустка 5 червня 2028', '2028-06-05', 'Відпустка'],
    ['день народження Каті 8 березня', '2027-03-08', 'День народження Каті'],
    ['дн мами 30 грудня', '2026-12-30', 'Дн мами']
  ])('%s', (text, date, title) => expect(one(text)).toEqual({ kind: 'event', title, date }));

  it('today stays among the tasks', () => expect(one('купити молоко сьогодні')).toEqual({ kind: 'task', title: 'Купити молоко' }));
});

describe('times', () => {
  it.each([
    ['завтра о 7 йога', '2026-12-31', 7, 'Йога'],
    ['завтра ввечері о 7 кіно', '2026-12-31', 19, 'Кіно'],
    ['сьогодні ввечері о 8 зідзвон', '2026-12-30', 20, 'Зідзвон'],
    ['лікар завтра о 15:00', '2026-12-31', 15, 'Лікар'],
    ['потяг у пт о 19.10', '2027-01-01', 19 + 1 / 6, 'Потяг'],
    ['у суботу об 11 бранч з Анею', '2027-01-02', 11, 'Бранч з Анею'],
    ['пн 10:00 стоматолог', '2027-01-04', 10, 'Стоматолог'],
    ['вечеря о 7', '2026-12-30', 19, 'Вечеря'],
    ['вечеря о пів на 8', '2026-12-30', 19.5, 'Вечеря'],
    ['зустріч о 3 годині', '2026-12-30', 15, 'Зустріч'],
    ['зустріч о 3 дня', '2026-12-30', 15, 'Зустріч'],
    ['літак завтра о 6 ранку', '2026-12-31', 6, 'Літак'],
    ['зідзвон о 7 вечора з Оленою', '2026-12-30', 19, 'Зідзвон з Оленою'],
    ['обід опівдні', '2026-12-30', 12, 'Обід'],
    ['запис на 10:30', '2026-12-30', 10.5, 'Запис']
  ])('%s', (text, date, start, title) => expect(one(text)).toEqual({ kind: 'event', title, date, start }));

  it.each(['йога 2 години', 'зібрати речі на 3 дні', 'зайти у 2 магазини', 'прочитати 12 сторінок', 'дочитати роман', 'лист бабусі'])('none in %j', (text) =>
    expect(one(text)).toMatchObject({ kind: 'task' })
  );

  it.each([
    ['йога щосереди о 19', { title: 'Йога, щосереди', date: '2027-01-06', start: 19 }],
    ['йога по середах о 19', { title: 'Йога, щосереди', date: '2027-01-06', start: 19 }],
    ['кожного понеділка планування 9:30', { title: 'Планування, щопонеділка', date: '2027-01-04', start: 9.5 }],
    ['щонеділі сауна', { title: 'Сауна, щонеділі', date: '2027-01-03' }]
  ])('%s goes on saying that it repeats', (text, event) => expect(one(text)).toEqual({ kind: 'event', ...event }));
});

describe('names keep the small words they begin with', () => {
  it.each([
    ['в банк', 'В банк'],
    ['за хлібом', 'За хлібом'],
    ['до лікаря', 'До лікаря']
  ])('%s', (text, title) => expect(one(text)).toEqual({ kind: 'task', title }));
  it('also behind a day', () => expect(one('завтра в банк')).toEqual({ kind: 'event', title: 'В банк', date: '2026-12-31' }));
});

describe('money', () => {
  it.each([
    ['кава 75 ₴', 75, 'Кава', 'food'],
    ['кава 75грн', 75, 'Кава', 'food'],
    ['таксі 180 грн.', 180, 'Таксі', 'travel'],
    ['оренда 15 000 гривень', 15000, 'Оренда', 'home'],
    ['2 400 ₴ на кросівки', 2400, 'Кросівки', 'style'],
    ['витратила 210,50 грн на шампунь', 210.5, 'Шампунь', 'care'],
    ['кава за 75 грн', 75, 'Кава', 'food'],
    ['300 грн', 300, 'Витрата', 'fun'],
    ['концерт 900 ₴', 900, 'Концерт', 'fun']
  ])('%s', (text, amount, title, category) => expect(one(text)).toEqual({ kind: 'expense', title, amount, category, currency: 'UAH' }));

  it('dollars say nothing about the country', () => expect(one('кава 4 $')).not.toHaveProperty('currency'));

  it.each([
    ['обід 12 євро', 'EUR'],
    ['обід 40 злотих', 'PLN'],
    ['кава 25 zł', 'PLN']
  ])('%s says which money it was', (text, currency) => expect(one(text)).toMatchObject({ kind: 'expense', currency }));
});

describe('habits and notes', () => {
  it.each<[string, Jot]>([
    ['щодня гуляти', { kind: 'habit', title: 'Гуляти' }],
    ['розтяжка щоранку', { kind: 'habit', title: 'Розтяжка', when: 'Morning' }],
    ['читати щовечора', { kind: 'habit', title: 'Читати', when: 'Evening' }],
    ['звичка пити воду', { kind: 'habit', title: 'Пити воду' }],
    ['нотатка той рецепт супу', { kind: 'note', title: 'той рецепт супу' }],
    ['Ідея: місце біля вікна', { kind: 'note', title: 'місце біля вікна' }]
  ])('%s', (text, jot) => expect(one(text)).toEqual(jot));
});

it.each([
  ['Кіото', 'japan'],
  ['Весілля Олени', 'wedding'],
  ['др мами', 'birthday'],
  ['Новий рік', 'party'],
  ['Відпустка на морі', 'beach'],
  ['Карпати', 'mountains'],
  ['інше', 'balloons']
])('a countdown to %j is drawn as %s', (title, place) => expect(placeFor(title, grammar.pictures)).toBe(place));
