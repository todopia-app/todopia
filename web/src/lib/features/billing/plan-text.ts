import { t, tn } from "../../core/i18n";
import { site, type Site } from "../../core/site";
import type { CheckoutPlan } from "../../commands";
import { Plan, type Access } from "../../sync";

// The billing UI's words from the access signal (billing spec §5.4), pure: the chip, the banner's held line and the
// account menu's row. One place, so the chip, the banner and the menu never say different things
// (Settings → Plan's card is `subscription.ts`, in the billing chunk).

/** The top bar's Pro CTA chip, or none: "Keep Pro · Nd" (the trial is Pro already: keep it, owner 2026-12-21) during a trial, with the days left in its tooltip; `days` alone on a phone, whose bar holds the calendar's controls too. */
export function chipOf(a: Access): { label: string; days: string; tip: string; command: "billing.open" } | null {
  if (!a.billing || a.plan !== Plan.TRIAL || a.trialDaysLeft === null) return null;
  const n = a.trialDaysLeft;
  return {
    label: t("Keep Pro · {n}d", { n }),
    days: t("{n}d", { n }),
    tip: tn(n, "{n} day left in your trial", "{n} days left in your trial"),
    command: "billing.open",
  };
}

/**
 * The banner's sentence (billing spec §5.4): an ended trial or year says so; any other plan whose access has ended (a
 * refunded Lifetime) says "Your access has ended."; the rest is the same.
 */
export function endedLine(a: Access, s: Pick<Site, "codeOnly"> = site): string {
  // Where one pays first there was no trial (ADR 0111).
  if (s.codeOnly && a.plan === Plan.TRIAL) return t("Look around. To start writing, choose a plan.");
  const head = a.plan === Plan.TRIAL ? t("Your trial has ended.") : a.plan === Plan.YEAR_PASS ? t("Your year has ended.") : t("Your access has ended.");
  return `${head} ${t("Your data is safe — everything stays readable and exportable. Choose a plan to keep editing.")}`;
}

/** The banner shows while billing is on and editing is paused. */
export const showsBanner = (a: Access): boolean => a.billing && !a.canEdit;

/** The banner's line for edits held on this device (the engine's `held`), or none. */
export function heldLine(held: number): string | null {
  if (held <= 0) return null;
  return tn(
    held,
    "{n} change on this device is waiting and will sync when you choose a plan.",
    "{n} changes on this device are waiting and will sync when you choose a plan.",
  );
}

// The account menu's plan row's icons, one per state (owner 2026-12-22): here in the bar's chunk, not in the shell's
// icon table. Feather's clock (the trial runs), award (the year pass) and pause-circle (editing has paused).
const CLOCK = '<circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline>';
const PAUSE = '<circle cx="12" cy="12" r="10"></circle><line x1="10" y1="15" x2="10" y2="9"></line><line x1="14" y1="15" x2="14" y2="9"></line>';
const AWARD = '<circle cx="12" cy="8" r="7"></circle><polyline points="8.21 13.89 7 23 12 20 17 23 15.79 13.88"></polyline>';
// Lucide's infinity: Lifetime's own mark, since it is the one plan that never ends.
const INFINITY = '<path d="M6 16c5 0 7-8 12-8a4 4 0 0 1 0 8c-5 0-7-8-12-8a4 4 0 1 0 0 8"></path>';

/**
 * The account menu's plan row (billing UI polish): "Year pass" and "Lifetime" (with the "PRO" mark), "Trial · 9 days
 * left", "Plan ended"; none with billing off (UNLIMITED, the demo).
 */
export function accountPlan(a: Access): { label: string; mark?: string; icon: string } | undefined {
  if (!a.billing) return undefined;
  if (!a.canEdit) return { label: t("Plan ended"), icon: PAUSE };
  if (a.plan === Plan.LIFETIME) return { label: t("Lifetime"), mark: "PRO", icon: INFINITY };
  if (a.level === "chill" || a.plan === Plan.CHILL) return { label: "Chill", icon: INFINITY };
  if (a.plan === Plan.YEAR_PASS) return { label: t("Year pass"), mark: "PRO", icon: AWARD };
  const n = a.trialDaysLeft;
  return a.plan === Plan.TRIAL && n !== null ? { label: `${t("Trial")} · ${tn(n, "{n} day left", "{n} days left")}`, icon: CLOCK } : undefined;
}

/**
 * The landing's plan of the start URL (billing spec §5.5: the buy-now links lead to `/app/signup?plan=<v>`, which
 * survives sign-up and OAuth), read raw by the shell before it drops the query: the plan whose checkout opens after the
 * first load, or undefined for none or an unknown value. The old Pro links (`pro`, `pro-yearly`, `pro-monthly`: old
 * pages, mail, bookmarks) open the year pass: Pro is no longer sold (ADR 0088).
 */
export function planOf(raw: string | null | undefined): CheckoutPlan | undefined {
  if (raw === "pro" || raw === "pro-yearly" || raw === "pro-monthly") return "year-pass";
  return raw === "lifetime" || raw === "year-pass" || raw === "chill" ? raw : undefined;
}
