import Banknote from '@lucide/svelte/icons/banknote';
import CreditCard from '@lucide/svelte/icons/credit-card';
import Landmark from '@lucide/svelte/icons/landmark';
import TrendingUp from '@lucide/svelte/icons/trending-up';
import type { Account, AccountKind } from '../../../../life/domain/types';
import type { PlannerTexts } from '../../../../life/words/en/planner';
import type { LucideIcon } from '../../ui/icons';

/** What each kind of account looks like. */
export const LOOKS: Record<AccountKind, { icon: LucideIcon; c: string }> = {
  cash: { icon: Banknote, c: '#4c9f78' },
  card: { icon: CreditCard, c: '#6f8fe0' },
  savings: { icon: Landmark, c: '#cf9b45' },
  invest: { icon: TrendingUp, c: '#9a7fc4' }
};

/** An account nobody named is called by its kind. */
export const nameOf = ({ name, kind }: Pick<Account, 'name' | 'kind'>, { accounts }: Pick<PlannerTexts, 'accounts'>): string => name || accounts.kinds[kind];
