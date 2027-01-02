import type { BookFormat, QuoteColour } from '../reading/types';
import type { CurrencyId } from './currencies';

/** Everything a planner holds. Values are replaced, never mutated, so a change can be found by reference. */
export type AreaId = 'body' | 'mind' | 'work' | 'money' | 'home' | 'social' | 'growth';
export type FlowerId = 'daisy' | 'tulip' | 'cosmos' | 'pansy' | 'bell' | 'poppy' | 'spire';
export type DayPart = 'Morning' | 'Day' | 'Evening';
/** A calendar day in the person's own time zone, `2027-01-31`. */
export type Day = string;

export interface Habit {
  id: string;
  name: string;
  icon: string;
  c: string;
  flower: FlowerId;
  area: AreaId;
  when: DayPart;
  goal: number;
  val: number;
  unit: string;
  /** How much one tap adds, when it is not the whole goal. */
  step?: number;
  streak: number;
  /** The six days before today, oldest first; 1 = done. */
  week: number[];
  /** The day it was planted. Without it the whole week counts. */
  since?: Day;
}

/** Something on a day: a task of todopia, or an event of a connected calendar. The pages read it; todopia keeps it. */
export interface PlanEvent {
  /** The task's or the event's id, with the date for one of a series. */
  id: string;
  date: Day;
  title: string;
  /** Start and end as hours of the day, 7.5 = 7:30 am. */
  s?: number;
  e?: number;
  allDay?: boolean;
  done?: boolean;
  /** The colour of its list or calendar, a CSS colour. */
  c: string;
  /** An event of a connected calendar: it is read only and has nothing to tick. */
  external?: boolean;
  /** One of a series: ticking it ticks that day, dragging it here is not offered. */
  repeats?: boolean;
}

/** A task of today, or one that waits. */
export interface Task {
  id: string;
  t: string;
  done?: boolean;
  c: string;
}

export interface JournalDay {
  /** 0 awful … 4 lovely. */
  mood: number | null;
  good: string[];
  text: string;
  /** Which prompt is shown. */
  q: number;
  /** Today's mood was thanked for already. */
  checked: boolean;
}

export interface Spend {
  id: string;
  date: Day;
  cat: string;
  name: string;
  /** In the main currency, by the rate of the moment it was written down. */
  amt: number;
  /** When it was written down, ms. */
  at?: number;
  /** The account it left, and how much of that account's currency. Always both. */
  account?: string;
  own?: number;
}

export type AccountKind = 'cash' | 'card' | 'savings' | 'invest';

/** A place where money is: a wallet, a card, a deposit. How much is there is never stored, see `accounts.ts`. */
export interface Account {
  id: string;
  /** Empty = its kind says enough. */
  name: string;
  kind: AccountKind;
  currency: CurrencyId;
  /** Not for spending. */
  aside: boolean;
  /** The day it was closed: from then on it is gone, and the months before keep it. */
  closed?: Day;
}

/** What happens on an account besides spending. */
export type Move = { id: string; date: Day; /** When it was written down, ms. */ at: number } & (
  | {
      /** “There is this much now.” */
      kind: 'check';
      account: string;
      sum: number;
      /** What one unit of the account's currency was worth in the main one then. */
      rate?: number;
    }
  | { kind: 'income'; account: string; amt: number; name: string }
  | { kind: 'transfer'; from: string; to: string; /** In the currency of each. */ out: number; in: number }
);

/** Rates a person set by hand, `USD/MDL` → how many lei a dollar is. */
export type OwnRates = Record<string, number>;

export interface Budget {
  id: string;
  name: string;
  icon: string;
  /** The limit for a month; 0 = none. */
  max: number;
  /** The limits with the months they began in, `{ '2027-01': 300 }`; see `limits.ts`. */
  since?: Record<string, number>;
  c: string;
  /** Removed: no longer offered, but what was spent on it keeps its name. */
  gone?: boolean;
}

export interface Book {
  id: string;
  title: string;
  author: string;
  c: string;
  art: 'hill' | 'sun' | 'dot' | 'waves' | 'arch';
  shelf: 'now' | 'want' | 'done';
  page: number;
  pages: number;
  stars: number;
  /** When it was last moved or read, ms. */
  at?: number;
  /** The day it was finished. */
  done?: Day;
  /** Id of the picture on its cover, kept by the photo store. */
  cover?: string;
  /** The person's own file of it, to be read here (ADR 0114). */
  file?: BookFile;
  /** Where the reading stopped: the section, the character in it, and the `page` it was written with. */
  spot?: { s: number; o: number; p: number };
}

export interface BookFile {
  /** Kept by the store of the files. */
  id: string;
  type: BookFormat;
  size: number;
  /** As it was called on the computer it came from. */
  name: string;
}

/** A bookmark, or, with an end, a quote. */
export interface Mark {
  id: string;
  /** The id of its book. */
  book: string;
  s: number;
  o: number;
  /** Where a quote ends, in the same section. */
  e?: number;
  /** The quote, or what stands beside a bookmark. */
  text: string;
  note?: string;
  c?: QuoteColour;
  /** The page of the shelf it is on. */
  p: number;
  at: number;
}

export interface Pin {
  id: string;
  x: number;
  y: number;
  w: number;
  r: number;
  cap?: string;
  art?: string;
  words?: string;
  /** Id of a photo kept by the photo store. */
  photo?: string;
  /** Width divided by height of the photo. */
  ar?: number;
}

export interface Trip {
  t: string;
  date: Day;
  /** A picked scene; without it the scene follows the name. */
  pic?: string;
}

/** Bedtime and wake-up as hours after 8 pm, [3, 11] = 11 pm to 7 am; null = nothing written for that night. */
export type Night = [number, number] | null;

/** The weekly check-in. It belongs to one week: read it with `checkInOf`, which starts a blank one on Mondays. */
export interface CheckIn {
  /** The Monday of its week. */
  week?: Day;
  /** The week was put away. */
  closed?: boolean;
  /** What to remember of the week. */
  well?: string;
  /** The line to steer by. */
  word?: string;
  /** Goal ids in focus next week. */
  focus?: string[];
}

/** Things that happened and leave no other trace in the state. */
export interface Counters {
  breaths: number;
  checkIns: number;
  expenses: number;
}

export interface State {
  /** The version of this shape. */
  v: 2;
  /** The day this state belongs to; see `rollOver`. */
  day: Day;
  name: string;
  /** What amounts are written in; changing it converts nothing. */
  currency: CurrencyId;
  /** Today's scene is as it is outside; else it stays at `hour`. */
  live: boolean;
  /** The hour somebody chose for the scene, 5 to 24; kept while it is not in use. */
  hour?: number;
  /** The welcome steps are done. */
  welcomed: boolean;
  streak: number;
  freezes: number;
  habits: Habit[];
  /** Share of habits done, 0 to 1, by day. */
  heat: Record<Day, number>;
  moods: Record<Day, JournalDay>;
  tx: Spend[];
  accounts: Account[];
  moves: Move[];
  rates: OwnRates;
  today: JournalDay;
  /** The last seven nights, today last. */
  sleep: Night[];
  /** Finished tasks by day, counted from todopia's own. */
  doneTasks: Record<Day, number>;
  books: Book[];
  marks: Mark[];
  budgets: Budget[];
  board: Pin[];
  trip: Trip | null;
  reset: CheckIn;
  /** Keepsake id → the day it was won. */
  keepsakes: Record<string, Day>;
  counters: Counters;
}
