import { dollars } from "../../billing/api";
import type { Product } from "../../billing/api";
import { Plan, type Access } from "../../sync";

// What only the paywall, Settings → Plan and the Lifetime offer use: beside the billing client in its chunk
// (`vite.config.ts` `billing-api`), so the bar every trial loads does not carry it.

/** "$29", "$5.99": whole dollars without cents. */
export const money = dollars;

/** Whether the account owns Chill under whatever plan runs (ADR 0110): its full version has an end, its access none. */
export const ownsChill = (a: Access): boolean => a.fullUntilMs !== null;

/** Whether what was bought has arrived: the access a purchase of `product` brings. */
export function arrivedWith(product: Product, before: Access): (a: Access) => boolean {
  if (product === "lifetime") return (a) => a.plan === Plan.LIFETIME;
  if (product === "chill") return ownsChill;
  // Another year on a running one shows by its later end; a first one by its plan.
  const end = (a: Access) => a.fullUntilMs ?? a.accessUntilMs ?? 0;
  const from = before.plan === Plan.YEAR_PASS ? end(before) : 0;
  return (a) => a.plan === Plan.YEAR_PASS && end(a) > from;
}
