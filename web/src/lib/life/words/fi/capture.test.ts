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
const { goals, money, quickAdd } = planner(formatsFor('fi'));

it('understands its own example', () => {
  expect(all(quickAdd.placeholder(formatsFor('fi-FI').money(3.5, 'EUR')))).toEqual([
    { kind: 'event', title: 'Uimaan', date: '2026-12-31', start: 7 },
    { kind: 'expense', title: 'Kahvi', amount: 3.5, category: 'food', currency: 'EUR' },
    { kind: 'task', title: 'Soita pankkiin' }
  ]);
});

it('gives the months their endings', () => {
  expect(money.leftIn('joulukuu')).toBe('jäi yli joulukuussa');
  expect(['kesä 2027', 'syyskuu 2027', 'ennen joulua'].map(goals.by)).toEqual(['kesäkuu 2027', 'syyskuu 2027', 'ennen joulua']);
});

describe('days', () => {
  it.each([
    ['hammaslääkäri huomenna', '2026-12-31', 'Hammaslääkäri'],
    ['huomenna illalla leffa', '2026-12-31', 'Leffa'],
    ['ylihuomenna hae paketti', '2027-01-01', 'Hae paketti'],
    ['perjantaina kampaaja', '2027-01-01', 'Kampaaja'],
    ['perjantai-iltana leffa', '2027-01-01', 'Leffa'],
    ['kampaaja pe', '2027-01-01', 'Kampaaja'],
    ['ensi tiistaina lääkäri', '2027-01-05', 'Lääkäri'],
    ['ensi viikon tiistaina lääkäri', '2027-01-05', 'Lääkäri'],
    ['hammaslääkäri 3. helmikuuta', '2027-02-03', 'Hammaslääkäri'],
    ['hammaslääkäri 3.2.', '2027-02-03', 'Hammaslääkäri'],
    ['veroilmoitus viimeistään 4. toukokuuta', '2027-05-04', 'Veroilmoitus'],
    ['Annan synttärit 8.3.', '2027-03-08', 'Annan synttärit']
  ])('%s', (text, date, title) => expect(one(text)).toEqual({ kind: 'event', title, date }));

  it('today stays among the tasks', () => expect(one('osta maitoa tänään')).toEqual({ kind: 'task', title: 'Osta maitoa' }));
});

describe('times', () => {
  it.each([
    ['huomenna klo 7 jooga', '2026-12-31', 7, 'Jooga'],
    ['huomenna illalla klo 8 leffa', '2026-12-31', 20, 'Leffa'],
    ['huomenna aamulla klo 6 lenkki', '2026-12-31', 6, 'Lenkki'],
    ['tänään illalla klo 7 syömään', '2026-12-30', 19, 'Syömään'],
    ['jooga klo 7 Annan kanssa', '2026-12-30', 7, 'Jooga Annan kanssa'],
    ['hammaslääkäri 3. helmikuuta klo 9', '2027-02-03', 9, 'Hammaslääkäri'],
    ['perjantaina 18.30 keramiikka', '2027-01-01', 18.5, 'Keramiikka'],
    ['juna klo 7.30', '2026-12-30', 7.5, 'Juna'],
    ['palaveri klo 14', '2026-12-30', 14, 'Palaveri'],
    ['tapaaminen puoli 9', '2026-12-30', 8.5, 'Tapaaminen'],
    ['soita äidille illalla 8', '2026-12-30', 20, 'Soita äidille'],
    ['leffa la klo 20', '2027-01-02', 20, 'Leffa']
  ])('%s', (text, date, start, title) => expect(one(text)).toEqual({ kind: 'event', title, date, start }));

  it.each(['kävele 3 tuntia', 'lue 12 sivua', 'soita mummolle', 'puoli kiloa kahvia'])('none in %j', (text) => expect(one(text)).toMatchObject({ kind: 'task' }));

  it('goes on saying that it repeats', () => {
    expect(one('joka perjantai pizzaa')).toEqual({ kind: 'event', title: 'Pizzaa, perjantaisin', date: '2027-01-01' });
    expect(one('jooga maanantaisin klo 19')).toEqual({ kind: 'event', title: 'Jooga, maanantaisin', date: '2027-01-04', start: 19 });
  });
});

describe('money', () => {
  it.each([
    ['kahvi 3,50 €', 3.5, 'Kahvi', 'food'],
    ['vuokra 780 euroa', 780, 'Vuokra', 'home'],
    ['vuokra 1 200 €', 1200, 'Vuokra', 'home'],
    ['pizza 12e', 12, 'Pizza', 'food'],
    ['junalippu 27,50 €', 27.5, 'Junalippu', 'travel'],
    ['takki 74 €', 74, 'Takki', 'style'],
    ['kampaaja 55 €', 55, 'Kampaaja', 'care'],
    ['5 €', 5, 'Kulu', 'fun']
  ])('%s', (text, amount, title, category) => expect(one(text)).toEqual({ kind: 'expense', title, amount, category, currency: 'EUR' }));
});

describe('habits and notes', () => {
  it.each<[string, Jot]>([
    ['kävely joka päivä', { kind: 'habit', title: 'Kävely' }],
    ['joka aamu venyttely', { kind: 'habit', title: 'Venyttely', when: 'Morning' }],
    ['lue iltaisin', { kind: 'habit', title: 'Lue', when: 'Evening' }],
    ['rutiini juo vettä', { kind: 'habit', title: 'Juo vettä' }],
    ['muistiinpano: ikkunapaikka', { kind: 'note', title: 'ikkunapaikka' }],
    ['muista: keiton ohje', { kind: 'note', title: 'keiton ohje' }]
  ])('%s', (text, jot) => expect(one(text)).toEqual(jot));
});

it.each([
  ['Kioto', 'japan'],
  ['Emman häät', 'wedding'],
  ['Mummon synttärit', 'birthday'],
  ['Juhannus', 'beach'],
  ['Lappi', 'mountains'],
  ['Jouluaatto', 'christmas'],
  ['Lakkiaiset', 'study']
])('a countdown to %j is drawn as %s', (title, place) => expect(placeFor(title, grammar.pictures)).toBe(place));
