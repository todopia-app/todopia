import { addDays, parseDay } from './dates';
import { monthOf, type Month } from './spending';
import type { Budget } from './types';

/*
 * What a budget was in each month. Its record keeps the limits with the months they began in (`since`), so that a limit
 * changed today leaves the months behind as they were. `max` is the one in force now, also where an older client wrote it.
 */

const sorted = (since: Budget['since'] = {}): [Month, number][] => Object.entries(since).sort(([a], [b]) => (a < b ? -1 : 1));

/** Before the first one that is known the oldest one counts. */
export function limitIn({ max, since }: Budget, month: Month, current: Month): number {
  if (month >= current) return max;
  const known = sorted(since);
  return (known.findLast(([from]) => from <= month) ?? known[0])?.[1] ?? max;
}

/** The budgets as they were in `month`: one removed since is still there in the months it had a limit. */
export const budgetsOf = (budgets: Budget[], month: Month, current: Month): Budget[] =>
  budgets.map((budget) => {
    const max = limitIn(budget, month, current);
    return max === budget.max ? budget : { ...budget, max, ...(budget.gone && max > 0 && { gone: false }) };
  });

/** Another limit from `month` on, the one it is now. Every limit is written by this. */
export function withLimit(budget: Budget, max: number, month: Month): Budget {
  if (max === budget.max) return budget;
  const since = { ...budget.since };
  const before = monthOf(addDays(parseDay(`${month}-01`), -1));
  const [last, limit] = sorted(since).at(-1) ?? ['', 0];
  // Set before months were kept, or by a client that keeps none.
  if (budget.max !== limit && last < before) since[before] = budget.max;
  since[month] = max;
  // No limit is none to remember, unless there was one before.
  for (const [from, known] of sorted(since)) {
    if (known) break;
    delete since[from];
  }
  return { ...budget, max, since };
}
