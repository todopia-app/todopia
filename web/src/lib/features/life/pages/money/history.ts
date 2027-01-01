import type { Entry } from '../../../../life/domain/accounts';
import { spendName } from '../../../../life/domain/originals';
import type { Account } from '../../../../life/domain/types';
import type { PlannerTexts } from '../../../../life/words/en/planner';
import { nameOf } from './kinds';

/** What a line of an account's history is called. */
export function entryName({ kind, name = '', cat = '', amount, other }: Entry, accounts: Account[], texts: PlannerTexts): string {
  const t = texts.accounts;
  if (kind === 'opening' || kind === 'unwritten') return t[kind];
  if (kind === 'income') return name || t.income;
  if (kind === 'spend') return spendName({ cat, name }, texts) || texts.expenseForm.nameless;
  const end = accounts.find(({ id }) => id === other);
  // The other account is gone: where the money went is not known any more.
  if (!end) return t.transfer;
  return amount < 0 ? t.into(nameOf(end, texts)) : t.outOf(nameOf(end, texts));
}
