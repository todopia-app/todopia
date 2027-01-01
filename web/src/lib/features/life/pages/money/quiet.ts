import type { MonthOfSpending } from '../../../../life/domain/spending';
import type { Spend } from '../../../../life/domain/types';

/** `spent`: something was written down. `unknown`: before the first expense ever, or still ahead. */
export type DayOfMoney = 'quiet' | 'spent' | 'unknown';

/** A day is quiet only if the person was already writing down what they spend. */
export function quietDays(month: MonthOfSpending, tx: Spend[]): { days: DayOfMoney[]; count: number; inARow: number } {
  const first = tx.reduce<string | null>((earliest, { date }) => (earliest === null || date < earliest ? date : earliest), null);
  const days = month.byDay.map((spent, i): DayOfMoney => {
    if (spent) return 'spent';
    const day = `${month.month}-${String(i + 1).padStart(2, '0')}`;
    return i < month.daysSoFar && first !== null && day > first ? 'quiet' : 'unknown';
  });
  const begun = days.slice(0, month.daysSoFar);
  return {
    days,
    count: begun.filter((day) => day === 'quiet').length,
    inARow: begun.length - 1 - begun.findLastIndex((day) => day !== 'quiet')
  };
}
