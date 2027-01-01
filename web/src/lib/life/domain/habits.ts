import type { MomentTexts } from '../words/en/moments';
import { ENGLISH, type Voice } from '../words/english';
import type { FlowerId, Habit } from './types';
import { newId } from './misc';

export const PALETTE = ['#d9776a', '#e59a5c', '#d9ab52', '#77a877', '#5f9c86', '#5f9fcf', '#6b7cc4', '#9a7fc4', '#d98aa8', '#b98a62'];
const FLOWERS: FlowerId[] = ['daisy', 'tulip', 'cosmos', 'pansy', 'bell', 'poppy'];

export const isDone = (habit: Habit): boolean => habit.val >= habit.goal;

/** A habit that has never been done; `count` picks the next colour and flower. */
export const newHabit = (count: number, patch: Partial<Habit> = {}): Habit => ({
  id: newId(),
  name: 'New habit',
  icon: 'flower',
  c: PALETTE[count % PALETTE.length]!,
  flower: FLOWERS[count % FLOWERS.length]!,
  area: 'body',
  when: 'Day',
  goal: 1,
  val: 0,
  unit: '',
  step: 1,
  streak: 0,
  week: [0, 0, 0, 0, 0, 0],
  ...patch
});

/** The name of a unit behind a number; one that somebody made up is theirs. */
export const unitName = (unit: string, count: number, { units }: MomentTexts): string => (Object.hasOwn(units, unit) ? units[unit as keyof typeof units](count) : unit);

function duration(value: number, { minutes, hours }: MomentTexts['progress']): string {
  return value < 60 ? minutes(Math.round(value)) : hours(Math.floor(value / 60), Math.round(value % 60));
}

/** The line under a habit's name: `30m / 1h 30m`, `In flower`, `5 / 8 glasses`. */
export function habitProgress(habit: Habit, { f, moments }: Voice = ENGLISH): string {
  const done = isDone(habit);
  const { progress } = moments;
  if (habit.unit === 'min') return done ? duration(habit.val, progress) : progress.share(duration(habit.val, progress), duration(habit.goal, progress));
  if (habit.goal === 1) return done ? progress.done : progress.open;
  const goal = `${f.number(habit.goal, 3)} ${unitName(habit.unit, habit.goal, moments)}`.trim();
  if (habit.unit === 'hours' && done) return `${f.number(habit.val, 3)} ${unitName('hours', habit.val, moments)}`;
  return progress.share(f.number(habit.val, 3), goal);
}

/** Today's value or goal changed: the streak gains or gives back today. */
export function withProgress(habit: Habit, change: { val?: number; goal?: number }): Habit {
  const next = { ...habit, ...change, val: Math.max(0, change.val ?? habit.val), goal: Math.max(1, change.goal ?? habit.goal) };
  const was = isDone(habit);
  const now = isDone(next);
  if (now && !was) next.streak = habit.streak + 1;
  if (was && !now) next.streak = Math.max(0, habit.streak - 1);
  return next;
}
