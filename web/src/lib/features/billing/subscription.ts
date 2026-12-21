import type { Offer } from "../../billing/api";
import { Plan, type Access } from "../../sync";
import { isPro, money } from "./plan-text";

// Settings → Plan, the subscription page (billing UI polish, docs/specs/2026-12-05-billing-ui-polish.md), pure: the plan
// card's words and the actions each state offers. The date is `accessUntil` (the period's end for Pro, the trial's
// end); prices are the server's offer, none until it has loaded.

/** What the card offers besides [Export data], which every account has. */
export type PlanAction = "choose" | "switch" | "cancel" | "resume" | "portal" | "extend" | "lifetime";

export interface PlanCard {
  name: string;
  /** "Monthly" / "Yearly" for Pro. */
  period?: string;
  /** Pro and Lifetime: the PRO mark. */
  pro: boolean;
  /** "$5.99 / month", "$48 / year", "$29 one-time"; null without the offer, for a trial or a Lifetime. */
  price: string | null;
  status: string;
  /** `warn`: a failed payment or an ended plan. */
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

/** Yearly's saving over twelve months of monthly, "33%", from the offer. */
export function yearlySaving(offer: Offer | null): string | null {
  if (!offer || offer.pro.monthly <= 0) return null;
  const pct = Math.round((1 - offer.pro.yearly / (12 * offer.pro.monthly)) * 100);
  return pct > 0 ? `${pct}%` : null;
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
  if (isPro(a)) {
    const yearly = a.plan === Plan.PRO_YEARLY;
    const price = offer ? (yearly ? `${money(offer.pro.yearly)} / year` : `${money(offer.pro.monthly)} / month`) : null;
    const card = { name: "Pro", period: yearly ? "Yearly" : "Monthly", pro: true, price, perks: !ended };
    if (ended) return { ...card, status: until === null ? "Your plan has ended" : `Ended on ${dateOf(until)}`, warn: true, actions: ["choose", "portal"] };
    if (a.paymentFailed) return { ...card, status: "Payment failed — update your card", warn: true, actions: ["portal"] };
    if (!a.renews) return { ...card, status: until === null ? "Won't renew" : `Pro until ${dateOf(until)} — won't renew`, warn: false, actions: ["choose", "resume", "portal"] };
    return { ...card, status: until === null ? "Renews automatically" : `Renews on ${dateOf(until)}`, warn: false, actions: yearly ? ["cancel", "portal"] : ["switch", "cancel", "portal"] };
  }
  if (a.plan === Plan.TRIAL) {
    if (ended || (until !== null && until <= nowMs)) return { name: "Trial", pro: false, price: null, status: until === null ? "Your trial has ended" : `Your trial ended on ${dateOf(until)}`, warn: true, actions: ["choose"], perks: false };
    const n = a.trialDaysLeft;
    const left = n === null ? "" : `${n} ${n === 1 ? "day" : "days"} left — `;
    return { name: "Trial", pro: false, price: null, status: until === null ? "Every Pro feature, free" : `${left}ends on ${dateOf(until)}`, warn: false, actions: ["choose"], perks: true };
  }
  return { name: "", pro: false, price: null, status: "", warn: false, actions: [], perks: false };
}
