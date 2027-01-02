import type { SampleTexts } from '../words/en/sample';
import { blankDay } from './roll';
import { DEFAULT_BUDGETS } from './blank';
import { priceIn, type CurrencyId } from './currency';
import { addDays, dayOf } from './dates';
import { newHabit } from './habits';
import { seeded } from './misc';
import type { Account, Book, Day, Habit, JournalDay, Move, Pin, Spend, State } from './types';

/** Aria's planner: a filled planner in the words of one language. It looks the same on every visit; only the dates follow the calendar. */
export function sampleStateIn(now: Date, t: SampleTexts, currency: CurrencyId = 'USD'): State {
  const today = dayOf(now);
  const random = seeded(11); // one stream for days, moods and stars, drawn in this order
  const heat = sampleHeat(now, random);
  const moods = sampleMoods(now, random, t);
  const tx = sampleSpending(now, t).map((spend) => ({ ...spend, ...paidByCard(spend, now), amt: priceIn(currency, spend.amt) }));
  return {
    v: 2,
    day: today,
    name: t.name,
    currency,
    live: true,
    welcomed: true,
    streak: 23,
    freezes: 2,
    habits: sampleHabits(t),
    heat,
    moods,
    tx,
    accounts: sampleAccounts(t),
    moves: sampleMoves(now, t, tx),
    rates: {},
    today: blankDay(),
    sleep: [[3, 10.75], [3.5, 11], [2.75, 10.5], [4.5, 12], [3.25, 11.25], [3, 10.5], [2.75, 11]],
    doneTasks: byRecentDay(now, [1, 2, 1, 3, 0, 2, 1]),
    books: sampleBooks(now, random, t),
    marks: [],
    budgets: DEFAULT_BUDGETS.map((budget) => ({ ...budget, max: priceIn(currency, SAMPLE_BUDGETS[budget.id] ?? 0) })),
    board: sampleBoard(t),
    trip: { t: t.trip, date: dayOf(addDays(now, 94)), pic: 'japan' },
    reset: {},
    keepsakes: Object.fromEntries(SAMPLE_KEEPSAKES.map((id, index) => [id, dayOf(addDays(now, -5 - index * 9))])),
    counters: { breaths: 14, checkIns: 9, expenses: tx.length }
  };
}

const byRecentDay = (now: Date, counts: number[]): Record<Day, number> =>
  Object.fromEntries(counts.map((count, ago) => [dayOf(addDays(now, -ago)), count]));

/** Won at some point by the planner above; newest first. */
const SAMPLE_KEEPSAKES = [
  'three-weeks',
  'bookish',
  'uphill',
  'soft-heart',
  'slow-breath',
  'quiet-wallet',
  'off-the-list',
  'daydreamer',
  'eyes-open',
  'morning-person',
  'eight-glasses',
  'inky-fingers',
  'last-page',
  'first-pot'
];

const SAMPLE_BUDGETS: Record<string, number> = { home: 880, food: 380, fun: 160, travel: 110, style: 140, care: 90 };

function sampleHabits(t: SampleTexts): Habit[] {
  const habit = (patch: Partial<Habit>, index: number): Habit => newHabit(index, { week: [1, 1, 0, 1, 1, 1], ...patch });
  const habits: Partial<Habit>[] = [
    { id: 'water', name: t.habits.water, icon: 'droplets', c: '#5f9fcf', flower: 'tulip', area: 'body', when: 'Day', goal: 8, val: 5, unit: 'glasses', streak: 16, week: [1, 1, 1, 0, 1, 1] },
    { id: 'stretch', name: t.habits.stretch, icon: 'person', c: '#e59a5c', flower: 'daisy', area: 'body', when: 'Morning', goal: 10, val: 10, unit: 'min', streak: 12, week: [1, 1, 1, 1, 1, 1] },
    { id: 'pages', name: t.habits.pages, icon: 'pen', c: '#d9776a', flower: 'poppy', area: 'mind', when: 'Morning', val: 1, streak: 6 },
    { id: 'plants', name: t.habits.plants, icon: 'sprout', c: '#77a877', flower: 'bell', area: 'home', when: 'Morning', val: 1, streak: 2, week: [0, 1, 0, 1, 1, 1] },
    { id: 'move', name: t.habits.move, icon: 'dumbbell', c: '#c9657f', flower: 'cosmos', area: 'body', when: 'Day', goal: 40, unit: 'min', streak: 4, week: [1, 0, 1, 1, 1, 1] },
    { id: 'focus', name: t.habits.focus, icon: 'target', c: '#6b7cc4', flower: 'pansy', area: 'work', when: 'Day', goal: 90, val: 30, unit: 'min', streak: 9 },
    { id: 'walk', name: t.habits.walk, icon: 'footprints', c: '#cf6f58', flower: 'tulip', area: 'body', when: 'Day', goal: 6000, val: 2000, unit: 'steps', streak: 3, week: [0, 1, 0, 1, 1, 1] },
    { id: 'friend', name: t.habits.friend, icon: 'message', c: '#d98aa8', flower: 'poppy', area: 'social', when: 'Day', streak: 7 },
    { id: 'cook', name: t.habits.cook, icon: 'cook', c: '#d9ab52', flower: 'daisy', area: 'home', when: 'Evening', streak: 4, week: [0, 0, 1, 1, 1, 1] },
    { id: 'guitar', name: t.habits.guitar, icon: 'music', c: '#9a7fc4', flower: 'pansy', area: 'growth', when: 'Evening', goal: 20, unit: 'min', streak: 5, week: [0, 1, 1, 1, 1, 1] },
    { id: 'read', name: t.habits.read, icon: 'book', c: '#b98a62', flower: 'cosmos', area: 'mind', when: 'Evening', goal: 25, val: 10, unit: 'pages', streak: 21, week: [1, 1, 1, 1, 1, 1] },
    { id: 'phone', name: t.habits.phone, icon: 'moon', c: '#7a74b8', flower: 'spire', area: 'mind', when: 'Evening', streak: 8, week: [1, 1, 1, 1, 1, 1] }
  ];
  return habits.map(habit);
}

/** Five months of days that slowly get fuller. */
function sampleHeat(now: Date, random: () => number): Record<Day, number> {
  const heat: Record<Day, number> = {};
  for (let ago = 1; ago < 150; ago++) {
    const date = addDays(now, -ago);
    const weekday = date.getDay() === 2 ? 0.13 : date.getDay() === 0 ? -0.12 : 0;
    heat[dayOf(date)] = Math.min(1, 0.42 + (150 - ago) / 520 + Math.sin(ago / 7) * 0.12 + weekday + random() * 0.2);
  }
  return heat;
}

function sampleMoods(now: Date, random: () => number, { wins, thanks }: SampleTexts): Record<Day, JournalDay> {
  const likely = [4, 3, 3, 2, 4, 1, 3, 0, 4, 2];
  const moods: Record<Day, JournalDay> = {};
  for (let ago = 1; ago < 36; ago++) {
    if (random() <= 0.2) continue;
    moods[dayOf(addDays(now, -ago))] = {
      ...blankDay(),
      mood: likely[Math.floor(random() * likely.length)]!,
      good: [wins[ago % 4]!, thanks[ago % 4]!, ''],
      checked: true
    };
  }
  return moods;
}

type SpendRow = [day: number, cat: string, name: keyof SampleTexts['expenses'], amt: number];
const THIS_MONTH: SpendRow[] = [
  [1, 'home', 'rent', 760],
  [2, 'food', 'market', 46.8],
  [3, 'home', 'electricity', 58],
  [5, 'fun', 'jazz', 24],
  [6, 'food', 'bakery', 9.4],
  [8, 'travel', 'tram', 32],
  [10, 'food', 'groceries', 63.1],
  [11, 'style', 'socks', 18.5],
  [13, 'fun', 'pottery', 38],
  [15, 'food', 'dumplings', 21.3],
  [17, 'care', 'haircut', 42],
  [18, 'food', 'groceries', 57.6],
  [20, 'style', 'coat', 74],
  [22, 'travel', 'train', 27.5],
  [23, 'food', 'cheese', 19.2],
  [25, 'fun', 'game', 29.9]
];
/** What the five months before cost, oldest first. */
const MONTHS_BEFORE = [1512, 1390, 1464, 1288, 1402];
const REGULAR: SpendRow[] = [
  [1, 'home', 'rent', 760],
  [3, 'home', 'electricity', 61.5],
  [4, 'food', 'groceries', 66.2],
  [7, 'travel', 'tram', 32],
  [9, 'fun', 'pottery', 38],
  [11, 'food', 'groceries', 58.9],
  [14, 'food', 'dinner', 41.6],
  [16, 'care', 'haircut', 42],
  [19, 'food', 'groceries', 71.3],
  [24, 'fun', 'cinema', 23]
];

function sampleSpending(now: Date, t: SampleTexts): Spend[] {
  const spends: Spend[] = [];
  const put = (monthsAgo: number, [day, cat, name, amt]: SpendRow) =>
    spends.push({ id: `sample-spend-${monthsAgo}-${day}`, date: dayOf(new Date(now.getFullYear(), now.getMonth() - monthsAgo, day)), cat, name: t.expenses[name], amt });

  const regular = REGULAR.reduce((sum, [, , , amt]) => sum + amt, 0);
  MONTHS_BEFORE.forEach((total, index) => {
    const monthsAgo = MONTHS_BEFORE.length - index;
    REGULAR.forEach((row) => put(monthsAgo, row));
    put(monthsAgo, [27, 'style', 'clothes', Math.round((total - regular) * 100) / 100]);
  });
  THIS_MONTH.filter(([day]) => day <= now.getDate()).forEach((row) => put(0, row));
  return spends;
}

/** She lives on lei, keeps some dollars and has euros left from a trip. */
const sampleAccounts = ({ accounts: t }: SampleTexts): Account[] => [
  { id: 'sample-card', name: t.main, kind: 'card', currency: 'MDL', aside: false },
  { id: 'sample-dollars', name: t.dollars, kind: 'card', currency: 'USD', aside: false },
  { id: 'sample-euros', name: t.euros, kind: 'cash', currency: 'EUR', aside: false },
  { id: 'sample-lei', name: t.lei, kind: 'cash', currency: 'MDL', aside: false },
  { id: 'sample-shares', name: t.shares, kind: 'invest', currency: 'USD', aside: true },
  { id: 'sample-deposit', name: t.savings, kind: 'savings', currency: 'USD', aside: true }
];

const noonOf = (date: Date): number => new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12).getTime();

/** The last ten days of what she bought, in lei. */
function paidByCard({ date, amt }: Spend, now: Date): Partial<Spend> {
  const day = [...Array(10).keys()].map((ago) => addDays(now, -ago)).find((one) => dayOf(one) === date);
  return day ? { at: noonOf(day), account: 'sample-card', own: Math.round(amt * 17) } : {};
}

function sampleMoves(now: Date, { accounts: t }: SampleTexts, tx: Spend[]): Move[] {
  const on = (ago: number, id: string) => ({ id: `sample-move-${id}`, date: dayOf(addDays(now, -ago)), at: noonOf(addDays(now, -ago)) + 1 });
  const check = (ago: number, account: string, sum: number): Move => ({ ...on(ago, `${account}-${ago}`), kind: 'check', account: `sample-${account}`, sum });
  const spent = tx.reduce((sum, { own = 0 }) => sum + own, 0);
  return [
    check(24, 'card', 13_600 - 9000 + 1000 + spent),
    { ...on(5, 'salary'), kind: 'income', account: 'sample-card', amt: 9000, name: t.salary },
    { ...on(3, 'cash'), kind: 'transfer', from: 'sample-card', to: 'sample-lei', out: 1000, in: 1000 },
    check(0, 'card', 13_600),
    check(24, 'lei', 2400),
    check(0, 'lei', 3400),
    check(0, 'dollars', 640),
    check(0, 'euros', 200),
    check(30, 'shares', 2190),
    check(9, 'shares', 2270),
    check(9, 'deposit', 1200)
  ];
}

type BookRow = [book: keyof SampleTexts['books'], c: string, art: Book['art'], shelf: Book['shelf'], page: number, pages?: number];
const BOOKS: BookRow[] = [
  ['garden', '#2b9482', 'hill', 'now', 142, 331],
  ['walden', '#e2603f', 'sun', 'now', 58, 352],
  ['middlemarch', '#5552b0', 'dot', 'want', 0, 880],
  ['odyssey', '#2f93c9', 'waves', 'want', 0, 541],
  ['cranford', '#e0719a', 'hill', 'want', 0, 257],
  ['kokoro', '#d63f62', 'sun', 'want', 0, 248],
  ['emma', '#e0719a', 'hill', 'done', 474],
  ['treasure', '#17788f', 'waves', 'done', 292],
  ['meditations', '#f3efe2', 'dot', 'done', 254],
  ['jane', '#3b2f63', 'sun', 'done', 532],
  ['women', '#e4574e', 'hill', 'done', 449],
  ['time', '#14323b', 'dot', 'done', 118],
  ['frankenstein', '#3f9f62', 'waves', 'done', 280],
  ['room', '#2f93c9', 'sun', 'done', 256]
];

const sampleBooks = (now: Date, random: () => number, t: SampleTexts): Book[] =>
  BOOKS.map(([book, c, art, shelf, page, pages = page], index) => ({
    id: `sample-book-${index + 1}`,
    ...t.books[book],
    c,
    art,
    shelf,
    page,
    pages,
    stars: shelf === 'done' ? 3 + Math.round(random() * 2) : 0,
    ...(shelf === 'done' && { done: dayOf(addDays(now, -20 * (index - 4))) })
  }));

const sampleBoard = ({ board: t }: SampleTexts): Pin[] =>
  [
    { art: 'sea', cap: t.sea, x: 3, y: 34, w: 18.5, r: -2.4 },
    { art: 'peaks', cap: t.peaks, x: 25, y: 52, w: 25, r: 1.2 },
    { art: 'town', cap: t.town, x: 53.5, y: 30, w: 18.5, r: 2.2 },
    { art: 'desk', cap: t.desk, x: 75, y: 56, w: 22, r: -1.6 },
    { words: t.words, x: 28, y: 362, w: 19, r: -1 },
    { art: 'plant', cap: t.plant, x: 5, y: 432, w: 16.5, r: 1.8 },
    { art: 'race', cap: t.race, x: 25.5, y: 474, w: 24, r: -1.4 },
    { art: 'cabin', cap: t.cabin, x: 53, y: 436, w: 23.5, r: 1.2 },
    { words: t.scrolling, x: 79.5, y: 548, w: 15.5, r: 2 }
  ].map((pin, index) => ({ id: `sample-pin-${index + 1}`, ...pin }));
