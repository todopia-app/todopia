import { addDays, dayOf, daysBetween, mondayOf, parseDay } from './dates';
import { isDone } from './habits';
import { doneOn } from './roll';
import type { CheckIn, Day, Habit, State } from './types';

export interface HabitWeek {
  habit: Habit;
  /** Done or not, for each day of the week that has begun and that the habit has seen. */
  days: boolean[];
  /** 0 to 1. */
  share: number;
}

export interface WeekSummary {
  monday: Day;
  sunday: Day;
  /** How many days of the week have begun, 1 on Monday, 7 on Sunday. */
  daysSoFar: number;
  habits: HabitWeek[];
  /** Average share of the habits; null without habits. */
  average: number | null;
  tasks: number;
}

/** What really happened since Monday. */
export function weekSummary(state: State, now: Date): WeekSummary {
  const first = mondayOf(now);
  const monday = dayOf(first);
  const daysSoFar = daysBetween(monday, state.day) + 1;
  const days = Array.from({ length: Math.min(7, Math.max(1, daysSoFar)) }, (_, index) => dayOf(addDays(first, index)));
  const habits = state.habits.map((habit): HabitWeek => {
    const seen = days.filter((day) => !habit.since || day >= habit.since).map((day) => doneOn(habit, state.day, day));
    return { habit, days: seen, share: seen.length ? seen.filter(Boolean).length / seen.length : 0 };
  });
  const total = (byDay: Record<Day, number>) => days.reduce((sum, day) => sum + (byDay[day] ?? 0), 0);
  return {
    monday,
    sunday: dayOf(addDays(first, 6)),
    daysSoFar: days.length,
    habits,
    average: habits.length ? habits.reduce((sum, one) => sum + one.share, 0) / habits.length : null,
    tasks: total(state.doneTasks)
  };
}

/** This week's check-in. On a new week it starts blank and keeps only the goals in focus. */
export function checkInOf(state: Pick<State, 'reset'>, now: Date): CheckIn & { week: Day; focus: string[] } {
  const week = dayOf(mondayOf(now));
  const focus = state.reset.focus ?? [];
  return state.reset.week === week ? { ...state.reset, week, focus } : { week, focus };
}

/** The habits done on a day, for the dots in the calendar. The planner remembers six days back. */
export function habitsDoneOn(state: Pick<State, 'habits' | 'day'>, day: Day): Habit[] {
  return state.habits.filter((habit) => (day === state.day ? isDone(habit) : doneOn(habit, state.day, day)));
}

/** Nights until a day; negative when it has passed. */
export const sleepsUntil = (day: Day, now: Date): number => daysBetween(dayOf(now), day);

export const weekOf = (day: Day): Day => dayOf(mondayOf(parseDay(day)));
