import { daysBetween } from './dates';
import { isDone } from './habits';
import type { Day, Habit, JournalDay, Night, State } from './types';

export const blankDay = (): JournalDay => ({ mood: null, good: ['', '', ''], text: '', q: 0, checked: false });

export const wroteSomething = (day: JournalDay): boolean => day.mood !== null || day.text.trim() !== '' || day.good.some((g) => g.trim() !== '');

/** The numbers that move at midnight. */
export type Progress = Pick<State, 'streak' | 'freezes'>;

/** Was the habit done on `day`? `current` is the day its value belongs to; its memory reaches six days back. */
export function doneOn(habit: Habit, current: Day, day: Day): boolean {
  const ago = daysBetween(day, current);
  if (ago === 0) return isDone(habit);
  return ago > 0 && habit.week[habit.week.length - ago] === 1;
}

/** A habit `days` later: today's result moves into its week and the value starts again. */
export function rollHabit(habit: Habit, days: number): Habit {
  if (days <= 0) return habit;
  const done = isDone(habit);
  return {
    ...habit,
    val: 0,
    streak: days === 1 && done ? habit.streak : 0,
    week: [...habit.week, done ? 1 : 0, ...Array<number>(Math.min(days, 7) - 1).fill(0)].slice(-6)
  };
}

/** The day streak `days` later, when `share` of the habits was done on the day that ends. */
export function rollProgress(progress: Progress, share: number, days: number): Progress {
  if (days <= 0) return progress;
  let { streak, freezes } = progress;
  if (share > 0) {
    streak++;
    if (streak % 7 === 0) freezes++; // a full week earns a day off
  }
  // Days off cover every missed day, or are kept for next time.
  const missed = share > 0 ? days - 1 : days;
  if (missed > 0 && streak > 0) {
    if (missed <= freezes) freezes -= missed;
    else streak = 0;
  }
  return { streak, freezes };
}

export const rollSleep = (nights: Night[], days: number): Night[] =>
  days <= 0 ? nights : [...nights, ...Array<null>(Math.min(days, 7)).fill(null)].slice(-7);

export const shareDone = (habits: Habit[]): number => (habits.length ? habits.filter(isDone).length / habits.length : 0);

/**
 * A new day has begun: today goes into the history and the garden is cleared.
 * The same day, or a clock that went back while travelling, changes nothing.
 */
export function rollOver(state: State, today: Day): State {
  const gap = daysBetween(state.day, today);
  if (gap <= 0) return state;

  const share = shareDone(state.habits);
  const moods = { ...state.moods };
  if (wroteSomething(state.today)) moods[state.day] = state.today;
  // Another device can already have written on the day that begins.
  const written = moods[today];
  delete moods[today];

  return {
    ...state,
    ...rollProgress(state, share, gap),
    day: today,
    heat: { ...state.heat, [state.day]: share },
    moods,
    today: written ?? blankDay(),
    habits: state.habits.map((habit) => rollHabit(habit, gap)),
    sleep: rollSleep(state.sleep, gap)
  };
}
