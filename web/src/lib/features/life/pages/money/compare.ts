import { addDays, dayOf } from '../../../../life/domain/dates';
import { monthChange, monthOf } from '../../../../life/domain/spending';
import type { Spend } from '../../../../life/domain/types';

const ENOUGH_DAYS = 7;

/**
 * Whole percent against the same days of last month, so the first week of a month is not “90% down”.
 * Null when there was nothing to compare with.
 */
export function changeSoFar(tx: Spend[], now: Date): number | null {
  // A few days say nothing: one rent more or less turns them around.
  if (now.getDate() < ENOUGH_DAYS) return null;
  const today = dayOf(now);
  const lastMonth = monthOf(addDays(new Date(now.getFullYear(), now.getMonth(), 1), -1));
  const spent = (month: string) =>
    tx.filter(({ date }) => date.startsWith(month) && date.slice(8) <= today.slice(8)).reduce((sum, { amt }) => sum + amt, 0);
  return monthChange([{ total: spent(lastMonth) }, { total: spent(monthOf(now)) }]);
}
