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
  expect(all(planner(formatsFor('et')).quickAdd.placeholder(formatsFor('et-EE').money(3.8, 'EUR')))).toEqual([
    { kind: 'event', title: 'Ujuma', date: '2026-12-31', start: 7 },
    { kind: 'expense', title: 'Kohv', amount: 3.8, category: 'food', currency: 'EUR' },
    { kind: 'task', title: 'Helistada panka' }
  ]);
});

it('hangs its endings on the months', () => {
  const f = formatsFor('et');
  const { spentIn } = planner(f).money;
  const each = (options: Intl.DateTimeFormatOptions) => Array.from({ length: 12 }, (_, month) => f.date(new Date(2027, month, 10), options));
  expect(each({ month: 'long' }).map((month) => spentIn(month).split(' ')[1])).toEqual([
    'jaanuaris',
    'veebruaris',
    'märtsis',
    'aprillis',
    'mais',
    'juunis',
    'juulis',
    'augustis',
    'septembris',
    'oktoobris',
    'novembris',
    'detsembris'
  ]);
});

describe('days', () => {
  it.each([
    ['hambaarst homme', '2026-12-31', 'Hambaarst'],
    ['ülehomme pakk ära tuua', '2027-01-01', 'Pakk ära tuua'],
    ['reedel juuksur', '2027-01-01', 'Juuksur'],
    ['laupaeval turg', '2027-01-02', 'Turg'],
    ['teisipäeval arsti juurde', '2027-01-05', 'Arsti juurde'],
    ['järgmisel kolmapäeval koosolek', '2027-01-06', 'Koosolek'],
    ['aruanne kolmapäevaks', '2027-01-06', 'Aruanne'],
    ['arst 3. veebruaril', '2027-02-03', 'Arst'],
    ['arst 03.02', '2027-02-03', 'Arst'],
    ['maksud 15. jaanuariks', '2027-01-15', 'Maksud'],
    ['puhkus 5. juunil 2028', '2028-06-05', 'Puhkus'],
    ['Anna sünnipäev 8. märtsil', '2027-03-08', 'Anna sünnipäev']
  ])('%s', (text, date, title) => expect(one(text)).toEqual({ kind: 'event', title, date }));

  it('today stays among the tasks', () => expect(one('osta täna piima')).toEqual({ kind: 'task', title: 'Osta piima' }));
});

describe('times', () => {
  it.each([
    ['homme kell 7 jooga', '2026-12-31', 7, 'Jooga'],
    ['täna õhtul kell 8 emale helistada', '2026-12-30', 20, 'Emale helistada'],
    ['arst homme kell 15:00', '2026-12-31', 15, 'Arst'],
    ['arst homme kell 15.30', '2026-12-31', 15.5, 'Arst'],
    ['arst homme kella 9ks', '2026-12-31', 9, 'Arst'],
    ['õhtusöök kell 7', '2026-12-30', 19, 'Õhtusöök'],
    ['õhtusöök kell pool 8', '2026-12-30', 19.5, 'Õhtusöök'],
    ['koosolek kell 3 pärastlõunal', '2026-12-30', 15, 'Koosolek'],
    ['lend homme kell 6 hommikul', '2026-12-31', 6, 'Lend'],
    ['kino Annaga kell 19', '2026-12-30', 19, 'Kino Annaga']
  ])('%s', (text, date, start, title) => expect(one(text)).toEqual({ kind: 'event', title, date, start }));

  it.each(['jooga 2 tundi', 'pakkida 3 päevaks', 'lugeda 12 lehekülge', 'osta 10 muna', 'osta vitamiin E', 'helistada Maile'])('none in %j', (text) => expect(one(text)).toMatchObject({ kind: 'task' }));

  it.each([
    ['jooga kolmapäeviti kell 19:00', { title: 'Jooga, kolmapäeviti', date: '2027-01-06', start: 19 }],
    ['igal esmaspäeval planeerimine 9:30', { title: 'Planeerimine, esmaspäeviti', date: '2027-01-04', start: 9.5 }],
    ['igal pühapäeval saun', { title: 'Saun, pühapäeviti', date: '2027-01-03' }]
  ])('%s goes on saying that it repeats', (text, event) => expect(one(text)).toEqual({ kind: 'event', ...event }));
});

describe('money', () => {
  it.each([
    ['kohv 3,80 €', 3.8, 'Kohv', 'food'],
    ['kohv 4 eurot', 4, 'Kohv', 'food'],
    ['takso 12,50 eur', 12.5, 'Takso', 'travel'],
    ['üür 1 200 €', 1200, 'Üür', 'home'],
    ['saapad 60 € eest', 60, 'Saapad', 'style'],
    ['maksin 9 eurot šampooni eest', 9, 'Šampooni', 'care'],
    ['kontsert 45 €', 45, 'Kontsert', 'fun']
  ])('%s', (text, amount, title, category) => expect(one(text)).toEqual({ kind: 'expense', title, amount, category, currency: 'EUR' }));
});

it.each<[string, Jot]>([
  ['iga päev jalutuskäik', { kind: 'habit', title: 'Jalutuskäik' }],
  ['venitus igal hommikul', { kind: 'habit', title: 'Venitus', when: 'Morning' }],
  ['lugeda igal õhtul', { kind: 'habit', title: 'Lugeda', when: 'Evening' }],
  ['harjumus juua vett', { kind: 'habit', title: 'Juua vett' }],
  ['märge see supiretsept', { kind: 'note', title: 'see supiretsept' }],
  ['Idee: laud akna alla', { kind: 'note', title: 'laud akna alla' }]
])('%s', (text, jot) => expect(one(text)).toEqual(jot));

it.each([
  ['Kyoto', 'japan'],
  ['Anna pulmad', 'wedding'],
  ['Ema sünnipäev', 'birthday'],
  ['Pärnu', 'beach'],
  ['Alpid', 'mountains'],
  ['Rooma mais', 'italy'],
  ['midagi muud', 'balloons']
])('a countdown to %j is drawn as %s', (title, place) => expect(placeFor(title, grammar.pictures)).toBe(place));
