import type { AreaId, Day, PlanEvent, Task } from './domain/types';

/** A time on a day, as the form gives it; without hours it is the whole day. */
export interface NewEvent {
  title: string;
  date: Day;
  s?: number;
  e?: number;
}

/** One of today's tasks. */
export interface TodayTask extends Task {
  /** When it starts, as an hour of the day (7.5 = 7:30 am); a whole day has none. */
  s?: number;
}

/** One step of a goal: a task of todopia. */
export interface GoalStep extends Task {
  /** When it is, as people write it, if it has a date. */
  on?: string;
}

/** A goal of todopia (ADR 0069, ADR 0100), as its card shows it. */
export interface PlanGoal {
  id: string;
  title: string;
  why: string;
  area?: AreaId;
  /** Its own colour; absent while it is its area's. */
  c?: string;
  /** 0 to 1. */
  share: number;
  /** The day it is due, if there is one. */
  by?: Day;
  /** The last day it moved, if it did. */
  moved?: Day;
  /** How it is measured: by its steps, in the person's order, those done last first; or by a number, as people write it. */
  steps?: { open: readonly GoalStep[]; done: readonly GoalStep[] };
  number?: { at: string; of: string };
}

/** A list, as the pages name it. */
export interface PlanList {
  id: string;
  name: string;
  c: string;
}

/** A note of todopia (ADR 0102), as its card shows it. */
export interface PlanNote {
  id: string;
  title: string;
  /** Its description, Markdown. */
  text: string;
  list: PlanList;
  pinned: boolean;
  /** When it was last changed, ms; `Infinity` while the server has not answered yet. */
  at: number;
}

/**
 * The tasks and events of todopia, as the life pages see them (spec 2026-12-31 §3). There is one planner: what is added,
 * ticked or moved here is the calendar's own task, and every read is reactive.
 */
export interface Plan {
  /** What stands on a day, whole days first, then by the clock. */
  on(day: Day): readonly PlanEvent[];
  /** Today's three: the first of today's tasks that are not finished. */
  readonly three: readonly TodayTask[];
  /** How many more unfinished tasks of today wait behind them. */
  readonly more: number;
  /** Today's finished tasks, the one finished last first. */
  readonly finished: readonly TodayTask[];
  /** Tasks without a date that wait in the Inbox. */
  readonly later: readonly Task[];
  /** Finished tasks of the last seven days, by day. */
  readonly done: Readonly<Record<Day, number>>;
  /** Today while there is room among the three, else for later. */
  addToday(title: string): void;
  addLater(title: string): void;
  addEvent(event: NewEvent): void;
  toggle(id: string): void;
  rename(id: string, title: string): void;
  /** Gives the task today's date, or takes its date away. */
  move(id: string, to: 'today' | 'later'): void;
  /** How long a task lasts that gets a time and nothing else, in hours: the person's own setting. */
  readonly taskHours: number;
  /** Gives the task these hours today: one of today's moves, one of `later` takes its place in the day. */
  reschedule(id: string, s: number, e: number): void;
  /** The three follow the clock where they have hours: only whole days change places. */
  canPlace(id: string, to: number): boolean;
  /** Puts one of the three where the task at `to` is. */
  place(id: string, to: number): void;
  /** To the trash, with todopia's own Undo. */
  remove(id: string): void;
  /** Opens it where it can be read and changed in full. */
  open(id: string): void;
  /** The goals, in the order of the sidebar. */
  readonly goals: readonly PlanGoal[];
  openGoal(id: string): void;
  newGoal(area?: AreaId): void;
  editGoal(id: string): void;
  /** To the trash, with todopia's own Undo; its tasks stay. */
  removeGoal(id: string): void;
  addStep(goal: string, title: string): void;
  /** One press of + (1) or − (−1): today's value moves by a round number. */
  press(goal: string, by: 1 | -1): void;
  /** The notes of every list: the pinned ones first, then the one changed last. */
  readonly notes: readonly PlanNote[];
  /** The lists that hold them, in the order of the sidebar. */
  readonly noteLists: readonly PlanList[];
  /** An empty one, opened to be written: in that list, else in the list "Notes". */
  newNote(list?: string): void;
  /** One already written, in the list "Notes". */
  addNote(text: string): void;
  openNote(id: string): void;
  /** Pins it, or takes the pin away. */
  pinNote(id: string): void;
}

/** A planner that stands alone: tests, and pieces shown without todopia. */
export const NO_PLAN: Plan = {
  on: () => [],
  three: [],
  more: 0,
  finished: [],
  later: [],
  done: {},
  taskHours: 1,
  addToday() {},
  addLater() {},
  addEvent() {},
  toggle() {},
  rename() {},
  move() {},
  reschedule() {},
  canPlace: () => false,
  place() {},
  remove() {},
  open() {},
  goals: [],
  openGoal() {},
  newGoal() {},
  editGoal() {},
  removeGoal() {},
  addStep() {},
  press() {},
  notes: [],
  noteLists: [],
  newNote() {},
  addNote() {},
  openNote() {},
  pinNote() {}
};
