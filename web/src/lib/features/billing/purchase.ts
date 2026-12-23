import { Plan, type Access } from "../../sync";

// What only the paywall, Settings → Plan and the Lifetime offer use: beside the billing client in its chunk
// (`vite.config.ts` `billing-api`), so the bar every trial loads does not carry it.

/** "$29", "$5.99": whole dollars without cents. */
export function money(n: number): string {
  return Number.isInteger(n) ? `$${n}` : `$${n.toFixed(2)}`;
}

/** The access a purchase brings: the plan changed from the trial (or an ended plan) to one that can edit. */
export const paidAccess = (a: Access): boolean => a.canEdit && (a.plan === Plan.LIFETIME || a.plan === Plan.YEAR_PASS);
