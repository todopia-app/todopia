import { site, type Site } from "../../core/site";
import { t, lang, locale, regionalLocale, tn } from "../../core/i18n";
import type { Offer } from "../../billing/api";
import { Plan, type Access } from "../../sync";
import { money } from "./purchase";

// Settings → Plan, the subscription page (billing UI polish, docs/specs/2026-12-05-billing-ui-polish.md), pure: the plan
// card's words and the actions each state offers. The date is `accessUntil` (the year's or the trial's
// end); the price is the server's offer, none until it has loaded. No subscription (pay once, ADR 0088).

/** What the card offers besides [Export data], which every account has. */
export type PlanAction = "choose" | "extend" | "lifetime" | "upgrade";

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
export const dateOf = (ms: number): string => new Date(ms).toLocaleDateString(regionalLocale(), { day: "numeric", month: "short", year: "numeric" });

/** When a year starting at `fromMs` ends, as the paywall names it: "Dec 2027" (pay once, ADR 0088). */
export function yearEndOf(fromMs: number): string {
  const end = new Date(fromMs);
  end.setFullYear(end.getFullYear() + 1);
  return end.toLocaleDateString(lang() === "en" ? "en-US" : locale(), { month: "short", year: "numeric" });
}

export function planCard(a: Access, offer: Offer | null, nowMs: number, s: Pick<Site, "codeOnly"> = site): PlanCard {
  if (a.level === "chill" || a.plan === Plan.CHILL) {
    // Chill (ADR 0110), or a full version that has ended on an account that owns it.
    const status = a.level === "chill" ? t("Yours for good") : t("Yours for good. You have the full version until {date}.", { date: dateOf(a.fullUntilMs!) });
    return { name: "Chill", pro: false, price: null, status, warn: false, actions: ["upgrade"], perks: false };
  }
  const until = a.accessUntilMs ?? a.fullUntilMs;
  const ended = !a.canEdit;
  if (a.plan === Plan.LIFETIME) return { name: t("Lifetime"), pro: true, price: null, status: t("Lifetime — thank you"), warn: false, actions: [], perks: true };
  if (a.plan === Plan.YEAR_PASS) {
    // A one-time year (ADR 0088): nothing renews; another year, or Lifetime, is a click away, running or ended.
    const card = { name: t("Year pass"), pro: true, price: offer ? t("{money} one-time", { money: money(offer.pass.usd) }) : null, actions: ["extend", "lifetime"] as PlanAction[] };
    if (ended) return { ...card, status: until === null ? t("Your year has ended") : t("Ended on {date}", { date: dateOf(until) }), warn: true, perks: false };
    return { ...card, status: until === null ? t("One year, one-time") : t("Until {date}", { date: dateOf(until) }), warn: false, perks: true };
  }
  if (a.plan === Plan.TRIAL) {
    // Where one pays first there was no trial (ADR 0111).
    if (ended && s.codeOnly) return { name: t("No plan yet"), pro: false, price: null, status: "", warn: false, actions: ["choose"], perks: false };
    if (ended || (until !== null && until <= nowMs)) return { name: t("Trial"), pro: false, price: null, status: until === null ? t("Your trial has ended") : t("Your trial ended on {date}", { date: dateOf(until) }), warn: true, actions: ["choose"], perks: false };
    const n = a.trialDaysLeft;
    const running = (date: string) => (n === null ? t("ends on {date}", { date }) : tn(n, "{n} day left — ends on {date}", "{n} days left — ends on {date}", { date }));
    return { name: t("Trial"), pro: false, price: null, status: until === null ? t("Every Pro feature, free") : running(dateOf(until)), warn: false, actions: ["choose"], perks: true };
  }
  return { name: "", pro: false, price: null, status: "", warn: false, actions: [], perks: false };
}
