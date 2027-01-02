import type { Rec } from './rec';
import { blankState } from '../domain/blank';
import { addDays, dayOf, daysBetween, parseDay } from '../domain/dates';
import {
  isDay,
  repairCheckIn,
  repairCount,
  repairCounters,
  repairItem,
  repairJournalDay,
  repairProfile,
  repairRates,
  repairSettings,
  repairShare,
  repairSleep,
  repairTrip
} from '../domain/repair';
import { blankDay, doneOn, rollHabit, rollSleep, wroteSomething } from '../domain/roll';
import type { Day, Habit, JournalDay, State } from '../domain/types';
import { canonical, keyOf, type Entry } from './entries';
import { assignOrder } from './order';

/**
 * How a planner is cut into records , so that an edit sends only what it touched.
 *
 * Midnight is never written down. A habit's record says which day its value belongs to, and `assemble` works out what
 * it means today. That way a phone that was offline last night still gets its evening counted, even when the laptop
 * opened first in the morning. Only the day streak needs a starting point: the record `progress`, settled a few days
 * back by the next edit, because habits remember just six days.
 */
export const LISTS = ['habits', 'tx', 'books', 'marks', 'budgets', 'board', 'accounts', 'moves'] as const;
type ListKind = (typeof LISTS)[number];

/** Days that stay open for late news before the streak is settled, and how far back settling then goes. */
const OPEN_DAYS = 5;
const STILL_OPEN = 2;

export type Entries = ReadonlyMap<string, Entry>;
type Payload = Record<string, unknown>;
/** A record to write; without a payload it is a deletion. */
export interface Draft {
  k: string;
  id: string;
  d: Payload | null;
  /** The item of a list the payload was made from. */
  item?: { id: string };
}

/** Fields of the record that are not part of the item. */
interface Stamp {
  /** Its place in the list. */
  _o?: number;
  /** The day its progress belongs to. */
  _d?: Day;
}

/* ---------- Records → state ---------- */

interface Streak {
  /** `streak` and `freezes` are the values this day began with. */
  day: Day;
  streak: number;
  freezes: number;
}

const items = new WeakMap<Rec, { id: string } | null>();
/** The item inside a record, repaired once and then always the same object, so that unchanged things are not drawn again. */
function itemOf(rec: Rec): { id: string } | null {
  let item = items.get(rec);
  if (item === undefined) {
    const { _o, _d, ...raw } = rec.d as Payload & Stamp;
    item = repairItem[rec.k as ListKind]({ ...raw, id: rec.id });
    items.set(rec, item);
  }
  return item;
}

/** The item a new record was just made from: reading the record gives back this very object. */
export const rememberItem = (rec: Rec, item: { id: string }): void => void items.set(rec, item);

const pages = new WeakMap<Rec, JournalDay>();
function pageOf(rec: Rec): JournalDay {
  let page = pages.get(rec);
  if (!page) pages.set(rec, (page = repairJournalDay(rec.d)!));
  return page;
}

const stampOf = (rec: Rec): Stamp => (rec.d ?? {}) as Stamp;

/** The planner these records make on the day `now` falls on. Everybody with the same records sees the same planner. */
export function assemble(entries: Entries, now: Date): State {
  const lists = Object.fromEntries(LISTS.map((kind) => [kind, [] as Rec[]])) as Record<ListKind, Rec[]>;
  const docs = new Map<string, Payload>();
  const heat: Record<Day, number> = {};
  const moods: Record<Day, JournalDay> = {};

  for (const { rec } of entries.values()) {
    if (rec.x || !rec.d) continue;
    if (rec.k in lists) {
      if (itemOf(rec)) lists[rec.k as ListKind].push(rec);
    } else if (rec.k === 'doc') docs.set(rec.id, rec.d);
    else if (rec.k === 'heat' && isDay(rec.id)) heat[rec.id] = repairShare(rec.d.v);
    else if (rec.k === 'moods' && isDay(rec.id)) moods[rec.id] = pageOf(rec);
  }
  for (const recs of Object.values(lists)) recs.sort((a, b) => (stampOf(a)._o ?? 0) - (stampOf(b)._o ?? 0) || (a.id < b.id ? -1 : 1));

  const today = currentDay(lists.habits, now);
  const doc = (id: string): Payload => docs.get(id) ?? {};
  const habitDays = lists.habits.map((rec) => ({ habit: itemOf(rec) as Habit, on: dayIn(rec, today) }));
  const settled = readStreak(docs.get('progress'), today);
  const { streak, freezes, shares } = continueStreak(settled, habitDays, today);
  const doneTasks = daily(docs, 'tasks:', (value) => repairCount(value.v));
  const sleep = doc('sleep');

  return {
    v: 2,
    day: today,
    ...repairProfile(doc('profile')),
    ...repairSettings(doc('settings')),
    streak,
    freezes,
    habits: habitDays.map(({ habit, on }) => rolled(habit, on, today)),
    heat: { ...heat, ...shares },
    moods: Object.fromEntries(Object.entries(moods).filter(([day, page]) => day !== today && wroteSomething(page))),
    tx: listOf(lists, 'tx'),
    accounts: listOf(lists, 'accounts'),
    moves: listOf(lists, 'moves'),
    rates: repairRates(docs.get('rates')),
    today: moods[today] ?? blankDay(),
    sleep: rollSleep(repairSleep(sleep.nights), isDay(sleep.day) ? daysBetween(sleep.day, today) : 0),
    doneTasks,
    books: listOf(lists, 'books'),
    marks: listOf(lists, 'marks'),
    budgets: listOf(lists, 'budgets'),
    board: listOf(lists, 'board'),
    trip: repairTrip(docs.get('trip')),
    reset: repairCheckIn(doc('reset')),
    keepsakes: daily(docs, 'keepsake:', (value) => (isDay(value.day) ? value.day : null)),
    counters: repairCounters(doc('counters'))
  };
}

const listOf = <K extends ListKind>(lists: Record<ListKind, Rec[]>, kind: K): State[K] => lists[kind].map(itemOf) as State[K];

/**
 * Usually the day on the person's clock. Another device further east can be a day ahead already; then this one joins it,
 * because going back would undo its morning. A date further away is a broken clock and is ignored.
 */
function currentDay(habits: Rec[], now: Date): Day {
  const today = dayOf(now);
  const tomorrow = dayOf(addDays(now, 1));
  return habits.some((rec) => stampOf(rec)._d === tomorrow) ? tomorrow : today;
}

const dayIn = (rec: Rec, today: Day): Day => {
  const day = stampOf(rec)._d;
  return isDay(day) && day <= today ? day : today;
};

const rolledHabits = new WeakMap<Habit, { today: Day; habit: Habit }>();
function rolled(habit: Habit, on: Day, today: Day): Habit {
  if (on === today) return habit;
  const known = rolledHabits.get(habit);
  if (known?.today === today) return known.habit;
  const next = rollHabit(habit, daysBetween(on, today));
  rolledHabits.set(habit, { today, habit: next });
  return next;
}

const LONGEST_AWAY = 400;
function readStreak(value: Payload | undefined, today: Day): Streak {
  const day = isDay(value?.day) && value.day <= today ? value.day : today;
  // Nobody comes back to a streak after so long; a damaged date would be a walk through a thousand years.
  if (daysBetween(day, today) > LONGEST_AWAY) return { day: today, streak: 0, freezes: repairCount(value?.freezes) };
  return { day, streak: repairCount(value?.streak), freezes: repairCount(value?.freezes) };
}

/** Counts the days from the settled one up to yesterday, with everything known about them now. */
function continueStreak(from: Streak, habits: { habit: Habit; on: Day }[], until: Day): { streak: number; freezes: number; shares: Record<Day, number> } {
  let { streak, freezes } = from;
  let missed = 0;
  const shares: Record<Day, number> = {};
  const coverMissedDays = () => {
    // Days off cover every missed day in a row, or are kept for next time.
    if (missed > 0 && streak > 0) {
      if (missed <= freezes) freezes -= missed;
      else streak = 0;
    }
    missed = 0;
  };
  for (let day = from.day; day < until; day = dayAfter(day)) {
    const planted = habits.filter(({ habit }) => !habit.since || habit.since <= day);
    const done = planted.filter(({ habit, on }) => doneOn(habit, on, day)).length;
    if (!done) {
      missed++;
      continue;
    }
    coverMissedDays();
    shares[day] = done / planted.length;
    streak++;
    if (streak % 7 === 0) freezes++; // a full week earns a day off
  }
  coverMissedDays();
  return { streak, freezes, shares };
}

const dayAfter = (day: Day): Day => dayOf(addDays(parseDay(day), 1));

/** Documents that hold one value a day (or a keepsake) each, `tasks:2027-01-04`. */
function daily<T>(docs: Map<string, Payload>, prefix: string, read: (value: Payload) => T | null): Record<string, T> {
  const values: Record<string, T> = {};
  for (const [id, payload] of docs) {
    if (!id.startsWith(prefix)) continue;
    const value = read(payload);
    if (value !== null) values[id.slice(prefix.length)] = value;
  }
  return values;
}

/* ---------- State → records ---------- */

/** What a person's change from `previous` to `next` writes. Both belong to a planner made of `entries`. */
export function draftsOf(previous: State, next: State, entries: Entries): Draft[] {
  const drafts: Draft[] = [];
  for (const kind of LISTS) if (previous[kind] !== next[kind]) drafts.push(...listDrafts(kind, previous, next, entries));
  drafts.push(...dayDrafts('heat', '', previous.heat, next.heat, (v) => ({ v })));
  drafts.push(...dayDrafts('moods', '', journalOf(previous), journalOf(next), (day) => ({ ...day })));
  drafts.push(...dayDrafts('doc', 'tasks:', previous.doneTasks, next.doneTasks, (v) => ({ v })));
  drafts.push(...dayDrafts('doc', 'keepsake:', previous.keepsakes, next.keepsakes, (day) => ({ day })));
  drafts.push(...documentDrafts(previous, next));
  drafts.push(...settle(previous, next, entries));
  return drafts.filter((draft) => isNews(draft, entries));
}

function isNews(draft: Draft, entries: Entries): boolean {
  const known = entries.get(keyOf(draft))?.rec;
  if (!draft.d) return known !== undefined && !known.x;
  // The day the streak began must be sent although a blank planner opened that day would have the same.
  if (draft.id === 'progress' && !known?.u) return true;
  return !known?.d || canonical(known.d) !== canonical(draft.d);
}

function listDrafts(kind: ListKind, previous: State, next: State, entries: Entries): Draft[] {
  const list = next[kind] as { id: string }[];
  const before = new Map((previous[kind] as { id: string }[]).map((item) => [item.id, item]));
  const recordOf = (id: string): Rec | undefined => {
    const rec = entries.get(keyOf({ k: kind, id }))?.rec;
    return rec?.x ? undefined : rec;
  };
  const stamps = (id: string): Stamp => stampOf(recordOf(id) ?? { k: kind, id, u: 0 });
  const orders = assignOrder(
    list.map(({ id }) => id),
    (id) => stamps(id)._o
  );

  const drafts: Draft[] = [];
  list.forEach((item, index) => {
    const known = stamps(item.id);
    const same = before.get(item.id) === item;
    // Without a record another device has removed it while this edit waited: a delete wins.
    if (same && (known._o === orders[index] || !recordOf(item.id))) return;
    const { id, ...content } = item;
    drafts.push({ k: kind, id, d: { ...content, _o: orders[index], ...dayStamp(kind, next.day) }, item });
  });
  const now = new Set(list.map(({ id }) => id));
  for (const id of before.keys()) if (!now.has(id)) drafts.push({ k: kind, id, d: null });
  return drafts;
}

/** Habits carry the day their value belongs to. */
const dayStamp = (kind: ListKind, day: Day): Stamp => (kind === 'habits' ? { _d: day } : {});

const BLANK_DAY = canonical(blankDay());
/** Today's page is a page of the diary like any other, so that midnight does not have to move it. */
const journalOf = (state: State): Record<Day, JournalDay> => (canonical(state.today) === BLANK_DAY ? state.moods : { ...state.moods, [state.day]: state.today });

function dayDrafts<T>(k: string, prefix: string, previous: Record<string, T>, next: Record<string, T>, payload: (value: T) => Payload): Draft[] {
  if (previous === next) return [];
  const drafts: Draft[] = [];
  for (const [day, value] of Object.entries(next)) if (previous[day] !== value) drafts.push({ k, id: prefix + day, d: payload(value) });
  for (const day of Object.keys(previous)) if (!(day in next)) drafts.push({ k, id: prefix + day, d: null });
  return drafts;
}

const DOCUMENTS: Record<string, (state: State) => Payload | null> = {
  profile: ({ name, welcomed }) => ({ name, welcomed }),
  settings: ({ currency, live, hour }) => ({ currency, live, ...(hour !== undefined && { hour }) }),
  rates: ({ rates }) => (Object.keys(rates).length ? { ...rates } : null),
  sleep: ({ sleep, day }) => ({ nights: sleep, day }),
  trip: ({ trip }) => (trip ? { ...trip } : null),
  reset: ({ reset }) => ({ ...reset }),
  counters: ({ counters }) => ({ ...counters })
};

function documentDrafts(previous: State, next: State): Draft[] {
  const drafts: Draft[] = [];
  for (const [id, write] of Object.entries(DOCUMENTS)) {
    const payload = write(next);
    if (canonical(payload) !== canonical(write(previous))) drafts.push({ k: 'doc', id, d: payload });
  }
  return drafts;
}

/** Moves the starting point of the streak forward and writes down the days it passes. */
function settle(previous: State, next: State, entries: Entries): Draft[] {
  const known = entries.get('doc/progress')?.rec;
  const progress = known?.d;
  const today = next.day;
  const settled = readStreak(progress, today);
  const setByHand = previous.streak !== next.streak || previous.freezes !== next.freezes;
  const gardenChanged = previous.habits !== next.habits && !sameIds(previous.habits, next.habits);
  // Without a habit there is no streak to begin.
  const neverWritten = !known?.u && next.habits.length > 0;
  const brokenClock = isDay(progress?.day) && progress.day > dayAfter(today);
  const age = daysBetween(settled.day, today);

  let start: Streak | null = null;
  if (setByHand || neverWritten || (gardenChanged && age > 0) || brokenClock) start = { day: today, streak: next.streak, freezes: next.freezes };
  else if (age > OPEN_DAYS) {
    const day = dayOf(addDays(parseDay(today), -STILL_OPEN));
    const { streak, freezes } = continueStreak(settled, daysOfHabits(entries, day), day);
    start = { day, streak, freezes };
  }
  if (!start) return [];
  const passed = Object.entries(next.heat).filter(([day]) => day >= settled.day && day < start.day);
  return [{ k: 'doc', id: 'progress', d: { ...start } }, ...passed.map(([day, v]): Draft => ({ k: 'heat', id: day, d: { v } }))];
}

/** The habits as their records have them, for counting the days before `until`. */
function daysOfHabits(entries: Entries, until: Day): { habit: Habit; on: Day }[] {
  const habits: { habit: Habit; on: Day }[] = [];
  for (const { rec } of entries.values()) {
    if (rec.k !== 'habits' || rec.x || !rec.d) continue;
    const day = stampOf(rec)._d;
    habits.push({ habit: itemOf(rec) as Habit, on: isDay(day) ? day : until });
  }
  return habits;
}

const sameIds = (a: { id: string }[], b: { id: string }[]): boolean => a.length === b.length && a.every((item, index) => item.id === b[index]!.id);

/** What a planner is made of before anything was written: every real record replaces these. They are never sent. */
export function blankRecords(now: Date): Rec[] {
  const blank = blankState(now);
  const nothing: State = { ...blank, budgets: [], sleep: [] };
  const documents = Object.entries(DOCUMENTS).map(([id, write]): Draft => ({ k: 'doc', id, d: write(blank) }));
  const progress: Draft = { k: 'doc', id: 'progress', d: { day: blank.day, streak: blank.streak, freezes: blank.freezes } };
  return [...listDrafts('budgets', nothing, blank, new Map()), ...documents, progress].filter((draft) => draft.d).map(({ k, id, d }) => ({ k, id, u: 0, d: d! }));
}

/**
 * `next` with every part that did not change taken from `previous`, so that only what changed is drawn again.
 * Returns `previous` itself when nothing did.
 */
export function keepUnchanged(previous: State, next: State): State {
  const kept = { ...next } as Record<string, unknown>;
  let changed = false;
  for (const [key, value] of Object.entries(previous)) {
    if (sameValue(value, kept[key])) kept[key] = value;
    else changed = true;
  }
  return changed ? (kept as unknown as State) : previous;
}

/** Items and pages are the same objects as long as their records are; only the others are compared by content. */
function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  const names = Object.keys(a);
  if (names.length !== Object.keys(b).length) return false;
  const [left, right] = [a, b] as Record<string, unknown>[];
  return names.every((name) => left![name] === right![name] || (name in right! && canonical(left![name]) === canonical(right![name])));
}
