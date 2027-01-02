import { CURRENCY_IDS } from './currencies';
import { AREAS } from './areas';
import { newHabit } from './habits';
import { clamp } from './misc';
import { isPair } from './rates';
import { BOOK_FORMATS, QUOTE_COLOURS } from '../reading/types';
import type { Account, AreaId, Book, BookFile, Budget, CheckIn, Day, Habit, JournalDay, Mark, Move, Night, OwnRates, Pin, Spend, State, Trip } from './types';

/**
 * Turns whatever was stored or received into something the planner can draw.
 * A wrong field gets a sane value, unknown fields stay; null = there is nothing in it to save.
 */
type Raw = Record<string, unknown>;

export const isObject = (value: unknown): value is Raw => typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown, fallback = ''): string => (typeof value === 'string' ? value : typeof value === 'number' ? String(value) : fallback);
const number = (value: unknown, fallback: number): number => {
  const read = typeof value === 'string' && value.trim() ? Number(value) : value;
  return typeof read === 'number' && Number.isFinite(read) ? read : fallback;
};
const atLeast = (low: number, value: unknown, fallback = low): number => Math.max(low, number(value, fallback));
const flag = (value: unknown): boolean => value === true || value === 1;
const oneOf = <T extends string>(options: readonly T[], value: unknown, fallback: T): T => (options.includes(value as T) ? (value as T) : fallback);
/** Leaves an optional field out instead of storing `undefined`, which JSON would drop and a comparison would see. */
const optional = <K extends string, V>(key: K, present: boolean, value: V): { [P in K]?: V } => (present ? { [key]: value } : {}) as { [P in K]?: V };

const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
export const isDay = (value: unknown): value is Day => typeof value === 'string' && DAY.test(value);

const areaIds = Object.keys(AREAS) as AreaId[];
const idOf = (raw: Raw): string => text(raw.id) || crypto.randomUUID();

function habit(raw: Raw): Habit {
  const base = newHabit(0);
  const week = Array.isArray(raw.week) ? raw.week.map((done) => (flag(done) ? 1 : 0)) : [];
  const { since, step, ...rest } = raw;
  return {
    ...rest,
    id: idOf(raw),
    name: text(raw.name, base.name),
    icon: text(raw.icon, base.icon),
    c: text(raw.c, base.c),
    flower: oneOf(['daisy', 'tulip', 'cosmos', 'pansy', 'bell', 'poppy', 'spire'], raw.flower, 'daisy'),
    area: oneOf(areaIds, raw.area, 'body'),
    when: oneOf(['Morning', 'Day', 'Evening'], raw.when, 'Day'),
    goal: Math.max(1, number(raw.goal, 1)),
    val: atLeast(0, raw.val),
    unit: text(raw.unit),
    streak: atLeast(0, raw.streak),
    week: [...Array<number>(6).fill(0), ...week].slice(-6),
    ...optional('step', step !== undefined, Math.max(0, number(step, 1)) || 1),
    ...optional('since', isDay(since), since as Day)
  };
}

function spend(raw: Raw): Spend | null {
  if (!isDay(raw.date)) return null;
  const { at, account, own, ...rest } = raw;
  // Without its sum in the account's money nobody knows what left the account.
  const left = typeof account === 'string' && account !== '' && Number.isFinite(number(own, NaN));
  return {
    ...rest,
    id: idOf(raw),
    date: raw.date,
    cat: text(raw.cat, 'fun'),
    name: text(raw.name),
    amt: number(raw.amt, 0),
    ...optional('at', at !== undefined, number(at, 0)),
    ...optional('account', left, account as string),
    ...optional('own', left, number(own, 0))
  };
}

function account(raw: Raw): Account | null {
  // In a wrong currency every sum of it would be wrong: a device that knows the currency still shows it.
  const currency = CURRENCY_IDS.find((id) => id === raw.currency);
  if (!currency) return null;
  const kind = oneOf(['cash', 'card', 'savings', 'invest'], raw.kind, 'card');
  const { closed, ...rest } = raw;
  return { ...rest, id: idOf(raw), name: text(raw.name), kind, currency, aside: flag(raw.aside), ...optional('closed', isDay(closed), closed as Day) };
}

/** Null for a sum that is no number: a wrong balance would look like a right one. */
function move(raw: Raw): Move | null {
  const [sum, out, into, amt] = [raw.sum, raw.out, raw.in, raw.amt].map((value) => number(value, NaN)) as [number, number, number, number];
  const named = (value: unknown): value is string => typeof value === 'string' && value !== '';
  if (!isDay(raw.date)) return null;
  const base = { ...raw, id: idOf(raw), date: raw.date, at: number(raw.at, 0) };
  if (raw.kind === 'check' && named(raw.account) && Number.isFinite(sum)) {
    const { rate: _rate, ...rest } = base as Raw & typeof base;
    const rate = number(raw.rate, 0);
    return { ...rest, kind: 'check', account: raw.account, sum, ...optional('rate', rate > 0, rate) };
  }
  if (raw.kind === 'income' && named(raw.account) && Number.isFinite(amt)) return { ...base, kind: 'income', account: raw.account, amt, name: text(raw.name) };
  if (raw.kind === 'transfer' && named(raw.from) && named(raw.to) && Number.isFinite(out) && Number.isFinite(into)) return { ...base, kind: 'transfer', from: raw.from, to: raw.to, out, in: into };
  return null;
}

export function repairRates(value: unknown): OwnRates {
  if (!isObject(value)) return {};
  return Object.fromEntries(Object.entries(value).flatMap(([pair, rate]) => (isPair(pair) && number(rate, 0) > 0 ? [[pair, number(rate, 0)]] : [])));
}

function budget(raw: Raw): Budget {
  const { since, ...rest } = raw;
  const months = isObject(since) ? Object.entries(since).flatMap(([month, max]) => (isDay(`${month}-01`) && number(max, -1) >= 0 ? [[month, number(max, 0)] as const] : [])) : [];
  return {
    ...rest,
    id: idOf(raw),
    name: text(raw.name),
    icon: text(raw.icon, '🌿'),
    max: atLeast(0, raw.max),
    c: text(raw.c, '#2b9482'),
    ...('gone' in raw && { gone: flag(raw.gone) }),
    ...optional('since', months.length > 0, Object.fromEntries(months))
  };
}

function book(raw: Raw): Book {
  const pages = Math.max(1, number(raw.pages, 1));
  const { at, done, cover, file, spot, ...rest } = raw;
  const own = bookFile(file);
  return {
    ...rest,
    id: idOf(raw),
    title: text(raw.title),
    author: text(raw.author),
    c: text(raw.c, '#2f689c'),
    art: oneOf(['hill', 'sun', 'dot', 'waves', 'arch'], raw.art, 'hill'),
    shelf: oneOf(['now', 'want', 'done'], raw.shelf, 'want'),
    page: Math.min(pages, atLeast(0, raw.page)),
    pages,
    stars: Math.min(5, atLeast(0, raw.stars)),
    ...optional('at', at !== undefined, number(at, 0)),
    ...optional('done', isDay(done), done as Day),
    ...optional('cover', typeof cover === 'string' && cover !== '', cover as string),
    ...optional('file', own !== null, own!),
    ...optional('spot', isObject(spot), { s: whole((spot as Raw)?.s), o: whole((spot as Raw)?.o), p: atLeast(0, (spot as Raw)?.p) })
  };
}

const whole = (value: unknown): number => Math.floor(atLeast(0, value));

/** Null for a format a later version may know: the book is there, and cannot be read here. */
function bookFile(raw: unknown): BookFile | null {
  if (!isObject(raw) || !text(raw.id) || !BOOK_FORMATS.includes(raw.type as BookFile['type'])) return null;
  return { id: text(raw.id), type: raw.type as BookFile['type'], size: atLeast(0, raw.size), name: text(raw.name) };
}

function mark(raw: Raw): Mark {
  const { e, note, c, ...rest } = raw;
  const [o, end] = [whole(raw.o), whole(e)];
  return {
    ...rest,
    id: idOf(raw),
    book: text(raw.book),
    s: whole(raw.s),
    o,
    ...optional('e', e !== undefined && end > o, end),
    text: text(raw.text),
    ...optional('note', text(note) !== '', text(note)),
    ...optional('c', c !== undefined, oneOf(QUOTE_COLOURS, c, 'yellow')),
    p: atLeast(0, raw.p),
    at: number(raw.at, 0)
  };
}

function pin(raw: Raw): Pin {
  const { ar, ...rest } = raw;
  return {
    ...rest,
    id: idOf(raw),
    x: number(raw.x, 30),
    y: atLeast(0, raw.y),
    w: Math.min(100, atLeast(1, raw.w, 20)),
    r: number(raw.r, 0),
    ...optional('ar', ar !== undefined, atLeast(0, ar) || 1)
  };
}

export const repairItem = { habits: habit, tx: spend, books: book, marks: mark, budgets: budget, board: pin, accounts: account, moves: move };

export function repairJournalDay(value: unknown): JournalDay | null {
  if (!isObject(value)) return null;
  const good = Array.isArray(value.good) ? value.good.map((line) => text(line)) : [];
  const mood = number(value.mood, -1);
  return {
    ...value,
    mood: Number.isInteger(mood) && mood >= 0 && mood <= 4 ? mood : null,
    good: [...good, '', '', ''].slice(0, Math.max(3, good.length)),
    text: text(value.text),
    q: atLeast(0, value.q),
    checked: flag(value.checked)
  } satisfies JournalDay;
}

const night = (value: unknown): Night => {
  if (!Array.isArray(value)) return null;
  const [bed, wake] = value.map((hours) => number(hours, NaN));
  return bed !== undefined && wake !== undefined && wake > bed ? [bed, wake] : null;
};

export function repairSleep(value: unknown): Night[] {
  const nights = Array.isArray(value) ? value.map(night) : [];
  return [...Array<Night>(7).fill(null), ...nights].slice(-7);
}

export function repairTrip(value: unknown): Trip | null {
  if (!isObject(value) || !isDay(value.date)) return null;
  const { pic, ...rest } = value;
  return { ...rest, t: text(value.t), date: value.date, ...optional('pic', typeof pic === 'string', pic as string) };
}

export function repairCheckIn(value: unknown): CheckIn {
  if (!isObject(value)) return {};
  const { week, closed, well, word, focus, ...rest } = value;
  return {
    ...rest,
    ...optional('week', isDay(week), week as Day),
    ...optional('closed', closed !== undefined, flag(closed)),
    ...optional('well', typeof well === 'string', well as string),
    ...optional('word', typeof word === 'string', word as string),
    ...optional('focus', Array.isArray(focus), Array.isArray(focus) ? focus.filter((id) => typeof id === 'string') : [])
  };
}

export const repairShare = (value: unknown): number => Math.min(1, atLeast(0, value));
export const repairCount = (value: unknown): number => Math.floor(atLeast(0, value));
export const repairText = text;
export const repairFlag = flag;

export const repairProfile = (value: Raw): Pick<State, 'name' | 'welcomed'> => ({ name: text(value.name), welcomed: flag(value.welcomed) });

export const repairSettings = (value: Raw): Pick<State, 'currency' | 'live' | 'hour'> => ({
  currency: oneOf(CURRENCY_IDS, value.currency, 'USD'),
  live: value.live === undefined || flag(value.live),
  ...('hour' in value && { hour: clamp(number(value.hour, 10.5), 5, 24) })
});

export function repairCounters(value: unknown): State['counters'] {
  const raw = isObject(value) ? value : {};
  return { ...raw, breaths: repairCount(raw.breaths), checkIns: repairCount(raw.checkIns), expenses: repairCount(raw.expenses) };
}
