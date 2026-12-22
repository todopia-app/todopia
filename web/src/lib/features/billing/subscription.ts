import type { Offer } from "../../billing/api";
import { Plan, type Access } from "../../sync";
import { money } from "./plan-text";

// Settings → Plan, the subscription page (billing UI polish, docs/specs/2026-12-05-billing-ui-polish.md), pure: the plan
// card's words and the actions each state offers. The date is `accessUntil` (the year's or the trial's
// end); the price is the server's offer, none until it has loaded. No subscription (pay once, ADR 0088).

/** What the card offers besides [Export data], which every account has. */
export type PlanAction = "choose" | "extend" | "lifetime";

export interface PlanCard {
  name: string;
  /** The year pass and Lifetime: the PRO mark. */
  pro: boolean;
  /** "$29 one-time"; null without the offer, for a trial or a Lifetime. */
  price: string | null;
  status: string;
  /** `warn`: an ended plan. */
  warn: boolean;
  actions: PlanAction[];
  /** The perks while the plan gives them. */
  perks: boolean;
}

/** "5 Jan 2027" in the user's locale (its order of day and month). */
export const dateOf = (ms: number): string => new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

/** When a year starting at `fromMs` ends, as the paywall names it: "Dec 2027" (pay once, ADR 0088). */
export function yearEndOf(fromMs: number): string {
  const end = new Date(fromMs);
  end.setFullYear(end.getFullYear() + 1);
  return end.toLocaleDateString("en-US", { month: "short", year: "numeric" });
}

export function planCard(a: Access, offer: Offer | null, nowMs: number): PlanCard {
  const until = a.accessUntilMs;
  const ended = !a.canEdit;
  if (a.plan === Plan.LIFETIME) return { name: "Lifetime", pro: true, price: null, status: "Lifetime — thank you", warn: false, actions: [], perks: true };
  if (a.plan === Plan.YEAR_PASS) {
    // A one-time year (ADR 0088): nothing renews; another year, or Lifetime, is a click away, running or ended.
    const card = { name: "Year pass", pro: true, price: offer ? `${money(offer.pass.usd)} one-time` : null, actions: ["extend", "lifetime"] as PlanAction[] };
    if (ended) return { ...card, status: until === null ? "Your year has ended" : `Ended on ${dateOf(until)}`, warn: true, perks: false };
    return { ...card, status: until === null ? "One year, one-time" : `Until ${dateOf(until)}`, warn: false, perks: true };
  }
  if (a.plan === Plan.TRIAL) {
    if (ended || (until !== null && until <= nowMs)) return { name: "Trial", pro: false, price: null, status: until === null ? "Your trial has ended" : `Your trial ended on ${dateOf(until)}`, warn: true, actions: ["choose"], perks: false };
    const n = a.trialDaysLeft;
    const left = n === null ? "" : `${n} ${n === 1 ? "day" : "days"} left — `;
    return { name: "Trial", pro: false, price: null, status: until === null ? "Every Pro feature, free" : `${left}ends on ${dateOf(until)}`, warn: false, actions: ["choose"], perks: true };
  }
  return { name: "", pro: false, price: null, status: "", warn: false, actions: [], perks: false };
}
