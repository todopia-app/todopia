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
  expect(all(planner(formatsFor('lt')).quickAdd.placeholder(formatsFor('lt-LT').money(3.2, 'EUR')))).toEqual([
    { kind: 'event', title: 'Baseinas', date: '2026-12-31', start: 7 },
    { kind: 'expense', title: 'Kava', amount: 3.2, category: 'food', currency: 'EUR' },
    { kind: 'task', title: 'Paskambinti į banką' }
  ]);
});

it('calls people as Lithuanians do', () => {
  const { greetings } = planner(formatsFor('lt')).hero;
  expect(['Eglė', 'Ona', 'Jonas', 'Tomas', 'Paulius', 'Darius', 'Gintaris', 'Aria', ''].map(greetings.morning)).toEqual([
    'Labas, Egle',
    'Labas, Ona',
    'Labas, Jonai',
    'Labas, Tomai',
    'Labas, Pauliau',
    'Labas, Dariau',
    'Labas, Gintari',
    'Labas, Aria',
    'Labas'
  ]);
});

it('has a genitive for every month that `Intl` names', () => {
  const f = formatsFor('lt');
  const { spentIn } = planner(f).money;
  const said = Array.from({ length: 12 }, (_, month) => spentIn(f.date(new Date(2027, month, 10), { month: 'long' })));
  expect(said.filter((text) => !/(o|ės|os) išlaidos$/.test(text))).toEqual([]);
  expect(said[11]).toBe('gruodžio išlaidos');
});

describe('days', () => {
  it.each([
    ['dantistas rytoj', '2026-12-31', 'Dantistas'],
    ['poryt atsiimti siuntą', '2027-01-01', 'Atsiimti siuntą'],
    ['penktadienį kirpykla', '2027-01-01', 'Kirpykla'],
    ['penktadieni kirpykla', '2027-01-01', 'Kirpykla'],
    ['antradienį pas gydytoją', '2027-01-05', 'Pas gydytoją'],
    ['kitą trečiadienį susitikimas', '2027-01-06', 'Susitikimas'],
    ['atiduoti ataskaitą iki trečiadienio', '2027-01-06', 'Atiduoti ataskaitą'],
    ['gydytojas vasario 3 d.', '2027-02-03', 'Gydytojas'],
    ['gydytojas vasario 3', '2027-02-03', 'Gydytojas'],
    ['mokesčiai iki sausio 15 d.', '2027-01-15', 'Mokesčiai'],
    ['atostogos 2028 m. birželio 5 d.', '2028-06-05', 'Atostogos'],
    ['Onos gimtadienis kovo 8 d.', '2027-03-08', 'Onos gimtadienis']
  ])('%s', (text, date, title) => expect(one(text)).toEqual({ kind: 'event', title, date }));

  it('today stays among the tasks', () => expect(one('nupirkti pieno šiandien')).toEqual({ kind: 'task', title: 'Nupirkti pieno' }));
});

describe('times', () => {
  it.each([
    ['rytoj 7 val. joga', '2026-12-31', 7, 'Joga'],
    ['šįvakar 8 val. paskambinti mamai', '2026-12-30', 20, 'Paskambinti mamai'],
    ['gydytojas rytoj 15:00', '2026-12-31', 15, 'Gydytojas'],
    ['gydytojas rytoj 15:30 val.', '2026-12-31', 15.5, 'Gydytojas'],
    ['susitikimas 15:30 val. su Ona', '2026-12-30', 15.5, 'Susitikimas su Ona'],
    ['joga rytoj 19.30 val.', '2026-12-31', 19.5, 'Joga'],
    ['susitikimas 19.30 val. su Ona', '2026-12-30', 19.5, 'Susitikimas su Ona'],
    ['kinas 7.30 val.', '2026-12-30', 19.5, 'Kinas'],
    ['susitikimas 15 val. su Ona', '2026-12-30', 15, 'Susitikimas su Ona'],
    ['vakarienė 7 val.', '2026-12-30', 19, 'Vakarienė'],
    ['susitikimas 3 val. dienos', '2026-12-30', 15, 'Susitikimas'],
    ['susitikimas 3 valandą', '2026-12-30', 3, 'Susitikimas'],
    ['skrydis rytoj 6 val. ryto', '2026-12-31', 6, 'Skrydis'],
    ['kinas 7 val. vakaro', '2026-12-30', 19, 'Kinas'],
    ['vasario 3 d. 9 val. gydytojas', '2027-02-03', 9, 'Gydytojas']
  ])('%s', (text, date, start, title) => expect(one(text)).toEqual({ kind: 'event', title, date, start }));

  it.each(['joga 2 val.', 'joga 1.15 val.', 'joga 2 valandas', 'susikrauti daiktus 3 dienoms', 'perskaityti 12 puslapių', 'paskambinti Liepai'])('none in %j', (text) => expect(one(text)).toMatchObject({ kind: 'task' }));

  it.each([
    ['joga trečiadieniais 19 val.', { title: 'Joga, trečiadieniais', date: '2027-01-06', start: 19 }],
    ['kiekvieną pirmadienį planavimas 9:30', { title: 'Planavimas, pirmadieniais', date: '2027-01-04', start: 9.5 }],
    ['kas sekmadienį pirtis', { title: 'Pirtis, sekmadieniais', date: '2027-01-03' }]
  ])('%s goes on saying that it repeats', (text, event) => expect(one(text)).toEqual({ kind: 'event', ...event }));
});

it.each(['Į banką', 'Pas dantistą', 'Už nuomą'])('%s keeps the small word it begins with', (title) => expect(one(title.toLowerCase())).toEqual({ kind: 'task', title }));

describe('money', () => {
  it.each([
    ['kava 3,20 €', 3.2, 'Kava', 'food'],
    ['kava 3 eurai', 3, 'Kava', 'food'],
    ['taksi 12,50 eur', 12.5, 'Taksi', 'travel'],
    ['nuoma 1 200 €', 1200, 'Nuoma', 'home'],
    ['60 € už batus', 60, 'Batus', 'style'],
    ['sumokėjau 9 eurus už šampūną', 9, 'Šampūną', 'care'],
    ['koncertas 45 €', 45, 'Koncertas', 'fun']
  ])('%s', (text, amount, title, category) => expect(one(text)).toEqual({ kind: 'expense', title, amount, category, currency: 'EUR' }));
});

it.each<[string, Jot]>([
  ['kasdien pasivaikščiojimas', { kind: 'habit', title: 'Pasivaikščiojimas' }],
  ['mankšta kas rytą', { kind: 'habit', title: 'Mankšta', when: 'Morning' }],
  ['skaityti kas vakarą', { kind: 'habit', title: 'Skaityti', when: 'Evening' }],
  ['įprotis gerti vandenį', { kind: 'habit', title: 'Gerti vandenį' }],
  ['užrašas tas sriubos receptas', { kind: 'note', title: 'tas sriubos receptas' }],
  ['Idėja: staliukas prie lango', { kind: 'note', title: 'staliukas prie lango' }]
])('%s', (text, jot) => expect(one(text)).toEqual(jot));

it.each([
  ['Kiotas', 'japan'],
  ['Onos vestuvės', 'wedding'],
  ['Mamos gimtadienis', 'birthday'],
  ['Palanga', 'beach'],
  ['Tatrai', 'mountains'],
  ['Roma gegužę', 'italy'],
  ['kažkas kita', 'balloons']
])('a countdown to %j is drawn as %s', (title, place) => expect(placeFor(title, grammar.pictures)).toBe(place));
