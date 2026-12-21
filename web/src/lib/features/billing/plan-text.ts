import type { CheckoutPlan } from "../../commands";
import { Plan, type Access } from "../../sync";

// The billing UI's words from the access signal (billing spec §5.4), pure: the chip, the banner's held line, the
// account menu's row, and prices. One place, so the chip, the banner and the menu never say different things
// (Settings → Plan's card is `subscription.ts`, in the billing chunk).

/** The top bar's Pro CTA chip, or none: "Keep Pro · Nd" (the trial is Pro already: keep it, owner 2026-12-21) during a trial (with days left in its tooltip), or a failed payment. */
export function chipOf(a: Access): { label: string; tip?: string; command: "billing.open" | "billing.manage" } | null {
  if (!a.billing) return null;
  if (a.paymentFailed) return { label: "Update payment", command: "billing.manage" };
  if (a.plan !== Plan.TRIAL || a.trialDaysLeft === null) return null;
  const n = a.trialDaysLeft;
  return {
    label: `Keep Pro · ${n}d`,
    tip: `${n} ${n === 1 ? "day" : "days"} left in your trial`,
    command: "billing.open",
  };
}

/**
 * The banner's sentence (billing spec §5.4): an ended trial says so; any other plan whose access has ended (a lapsed
 * Pro, a refunded Lifetime) says "Your access has ended."; the rest is the same.
 */
export function endedLine(a: Access): string {
  const head = a.plan === Plan.TRIAL ? "Your trial has ended." : a.plan === Plan.YEAR_PASS ? "Your year has ended." : "Your access has ended.";
  return `${head} Your data is safe — everything stays readable and exportable. Choose a plan to keep editing.`;
}

/** The banner shows while billing is on and editing is paused. */
export const showsBanner = (a: Access): boolean => a.billing && !a.canEdit;

/** The banner's line for edits held on this device (the engine's `held`), or none. */
export function heldLine(held: number): string | null {
  if (held <= 0) return null;
  return held === 1
    ? "1 change on this device is waiting and will sync when you subscribe."
    : `${held} changes on this device are waiting and will sync when you subscribe.`;
}

/** "$48", "$5.99": whole dollars without cents. */
export function money(n: number): string {
  return Number.isInteger(n) ? `$${n}` : `$${n.toFixed(2)}`;
}

// Feather's award, the account menu's plan row's icon: here in the bar's chunk, not in the shell's icon table.
const AWARD = '<circle cx="12" cy="8" r="7"></circle><polyline points="8.21 13.89 7 23 12 20 17 23 15.79 13.88"></polyline>';

/**
 * The account menu's plan row (billing UI polish): "Pro · monthly", "Pro · yearly", "Year pass", "Lifetime" (with the "PRO" mark),
 * "Trial · 9 days left", "Plan ended"; none with billing off (UNLIMITED, the demo).
 */
export function accountPlan(a: Access): { label: string; mark?: string; icon: string } | undefined {
  if (!a.billing) return undefined;
  const row = (label: string, mark?: string) => ({ label, mark, icon: AWARD });
  if (!a.canEdit) return row("Plan ended");
  if (a.plan === Plan.LIFETIME) return row("Lifetime", "PRO");
  if (a.plan === Plan.YEAR_PASS) return row("Year pass", "PRO");
  if (isPro(a)) return row(a.plan === Plan.PRO_YEARLY ? "Pro · yearly" : "Pro · monthly", "PRO");
  const n = a.trialDaysLeft;
  return a.plan === Plan.TRIAL && n !== null ? row(`Trial · ${n} ${n === 1 ? "day" : "days"} left`) : undefined;
}

/** A Pro subscription: the portal manages it, and a monthly one may switch to yearly. */
export const isPro = (a: Access): boolean => a.plan === Plan.PRO_MONTHLY || a.plan === Plan.PRO_YEARLY;

/** The access a purchase brings: the plan changed from the trial (or an ended plan) to one that can edit. */
export const paidAccess = (a: Access): boolean =>
  a.canEdit && (a.plan === Plan.LIFETIME || a.plan === Plan.YEAR_PASS || ((a.plan === Plan.PRO_MONTHLY || a.plan === Plan.PRO_YEARLY) && a.renews));

/**
 * The landing's plan of the start URL (billing spec §5.5: the buy-now links lead to `/app/signup?plan=<v>`, which
 * survives sign-up and OAuth), read raw by the shell before it drops the query: the plan whose checkout opens after the
 * first load, or undefined for none or an unknown value. The old Pro links (`pro`, `pro-yearly`, `pro-monthly`: old
 * pages, mail, bookmarks) open the year pass: Pro is no longer sold (ADR 0088).
 */
export function planOf(raw: string | null | undefined): CheckoutPlan | undefined {
  if (raw === "pro" || raw === "pro-yearly" || raw === "pro-monthly") return "year-pass";
  return raw === "lifetime" || raw === "year-pass" ? raw : undefined;
}
