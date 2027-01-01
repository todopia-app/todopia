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
  expect(all(planner(formatsFor('lv')).quickAdd.placeholder(formatsFor('lv-LV').money(3.2, 'EUR')))).toEqual([
    { kind: 'event', title: 'Peldēšana', date: '2026-12-31', start: 7 },
    { kind: 'expense', title: 'Kafija', amount: 3.2, category: 'food', currency: 'EUR' },
    { kind: 'task', title: 'Piezvanīt uz banku' }
  ]);
});

it('calls people as Latvians do', () => {
  const { greetings } = planner(formatsFor('lv')).hero;
  expect(['Anna', 'Ilze', 'Jānis', 'Roberts', 'Mārtiņš', 'Agnese', 'Aria', ''].map(greetings.morning)).toEqual([
    'Čau, Anna',
    'Čau, Ilze',
    'Čau, Jāni',
    'Čau, Robert',
    'Čau, Mārtiņ',
    'Čau, Agnese',
    'Čau, Aria',
    'Čau'
  ]);
});

it('bends the months', () => {
  const f = formatsFor('lv');
  const { spentIn } = planner(f).money;
  const each = (options: Intl.DateTimeFormatOptions) => Array.from({ length: 12 }, (_, month) => f.date(new Date(2027, month, 10), options));
  expect(each({ month: 'long' }).map((month) => spentIn(month).split(' ')[1])).toEqual([
    'janvārī',
    'februārī',
    'martā',
    'aprīlī',
    'maijā',
    'jūnijā',
    'jūlijā',
    'augustā',
    'septembrī',
    'oktobrī',
    'novembrī',
    'decembrī'
  ]);
});

describe('days', () => {
  it.each([
    ['zobārsts rīt', '2026-12-31', 'Zobārsts'],
    ['zobarsts rit', '2026-12-31', 'Zobarsts'],
    ['parīt izņemt sūtījumu', '2027-01-01', 'Izņemt sūtījumu'],
    ['piektdien frizieris', '2027-01-01', 'Frizieris'],
    ['frizieris pk', '2027-01-01', 'Frizieris'],
    ['otrdien pie ārsta', '2027-01-05', 'Pie ārsta'],
    ['nākamo trešdien sapulce', '2027-01-06', 'Sapulce'],
    ['nodot atskaiti līdz trešdienai', '2027-01-06', 'Nodot atskaiti'],
    ['ārsts 3. februārī', '2027-02-03', 'Ārsts'],
    ['ārsts 03.02', '2027-02-03', 'Ārsts'],
    ['nodokļi līdz 15. janvārim', '2027-01-15', 'Nodokļi'],
    ['atvaļinājums 5. jūnijā 2028', '2028-06-05', 'Atvaļinājums'],
    ['atvaļinājums 2028. gada 5. jūnijā', '2028-06-05', 'Atvaļinājums'],
    ['nodokļi līdz 2028. gada 15. janvārim', '2028-01-15', 'Nodokļi'],
    ['Annas dzimšanas diena 8. martā', '2027-03-08', 'Annas dzimšanas diena']
  ])('%s', (text, date, title) => expect(one(text)).toEqual({ kind: 'event', title, date }));

  it('today stays among the tasks', () => expect(one('nopirkt pienu šodien')).toEqual({ kind: 'task', title: 'Nopirkt pienu' }));
});

describe('times', () => {
  it.each([
    ['rīt plkst. 7 joga', '2026-12-31', 7, 'Joga'],
    ['rīt 9os joga', '2026-12-31', 9, 'Joga'],
    ['šovakar plkst. 8 piezvanīt mammai', '2026-12-30', 20, 'Piezvanīt mammai'],
    ['ārsts rīt 15:00', '2026-12-31', 15, 'Ārsts'],
    ['ārsts rīt plkst. 15.30', '2026-12-31', 15.5, 'Ārsts'],
    ['vakariņas 7os', '2026-12-30', 19, 'Vakariņas'],
    ['vakariņas pus 8', '2026-12-30', 19.5, 'Vakariņas'],
    ['sapulce 3os pēcpusdienā', '2026-12-30', 15, 'Sapulce'],
    ['reiss rīt 6os no rīta', '2026-12-31', 6, 'Reiss'],
    ['kino ar Annu plkst. 19', '2026-12-30', 19, 'Kino ar Annu']
  ])('%s', (text, date, start, title) => expect(one(text)).toEqual({ kind: 'event', title, date, start }));

  it.each(['joga 2 stundas', 'sakrāmēt mantas 3 dienām', 'izlasīt 12 lappuses', 'nopirkt 10 olas', 'piezvanīt Maijai'])('none in %j', (text) => expect(one(text)).toMatchObject({ kind: 'task' }));

  it.each([
    ['joga trešdienās plkst. 19:00', { title: 'Joga, trešdienās', date: '2027-01-06', start: 19 }],
    ['katru pirmdienu plānošana 9:30', { title: 'Plānošana, pirmdienās', date: '2027-01-04', start: 9.5 }],
    ['katru svētdienu pirts', { title: 'Pirts, svētdienās', date: '2027-01-03' }]
  ])('%s goes on saying that it repeats', (text, event) => expect(one(text)).toEqual({ kind: 'event', ...event }));
});

it.each(['Uz banku', 'Pie zobārsta', 'Par īri'])('%s keeps the small word it begins with', (title) => expect(one(title.toLowerCase())).toEqual({ kind: 'task', title }));

describe('money', () => {
  it.each([
    ['kafija 3,20 €', 3.2, 'Kafija', 'food'],
    ['kafija 3 eiro', 3, 'Kafija', 'food'],
    ['taksometrs 12,50 eur', 12.5, 'Taksometrs', 'travel'],
    ['īre 1 200 €', 1200, 'Īre', 'home'],
    ['60 € par kurpes', 60, 'Kurpes', 'style'],
    ['samaksāju 9 eiro par šampūnu', 9, 'Šampūnu', 'care'],
    ['koncerts 45 €', 45, 'Koncerts', 'fun']
  ])('%s', (text, amount, title, category) => expect(one(text)).toEqual({ kind: 'expense', title, amount, category, currency: 'EUR' }));
});

it.each<[string, Jot]>([
  ['katru dienu pastaiga', { kind: 'habit', title: 'Pastaiga' }],
  ['izstaipīšanās katru rītu', { kind: 'habit', title: 'Izstaipīšanās', when: 'Morning' }],
  ['lasīt katru vakaru', { kind: 'habit', title: 'Lasīt', when: 'Evening' }],
  ['ieradums dzert ūdeni', { kind: 'habit', title: 'Dzert ūdeni' }],
  ['piezīme tā zupas recepte', { kind: 'note', title: 'tā zupas recepte' }],
  ['Ideja: galdiņš pie loga', { kind: 'note', title: 'galdiņš pie loga' }]
])('%s', (text, jot) => expect(one(text)).toEqual(jot));

it.each([
  ['Kioto', 'japan'],
  ['Annas kāzas', 'wedding'],
  ['Mammas dzimšanas diena', 'birthday'],
  ['Jūrmala', 'beach'],
  ['Alpi', 'mountains'],
  ['Roma maijā', 'italy'],
  ['kaut kas cits', 'balloons']
])('a countdown to %j is drawn as %s', (title, place) => expect(placeFor(title, grammar.pictures)).toBe(place));
