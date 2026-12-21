import { describe, expect, it } from "vitest";
import { Plan, type Access } from "../../sync";
import { accountPlan, chipOf, endedLine, heldLine, money, paidAccess, planOf, showsBanner } from "./plan-text";

// The billing UI's words (billing spec §5.4): the chip, the banner, the account menu's row and prices.

const NOW = Date.UTC(2026, 11, 4, 12);
const DAY = 86_400_000;
const acc = (o: Partial<Access>): Access => ({ plan: Plan.TRIAL, accessUntilMs: NOW + 9 * DAY, renews: false, paymentFailed: false, canEdit: true, trialDaysLeft: 9, billing: true, ...o });

describe("chipOf", () => {
  it("shows a Pro CTA with the trial's days left, opening the paywall", () => {
    expect(chipOf(acc({}))).toEqual({ label: "Keep Pro · 9d", tip: "9 days left in your trial", command: "billing.open" });
    expect(chipOf(acc({ trialDaysLeft: 3 }))).toEqual({ label: "Keep Pro · 3d", tip: "3 days left in your trial", command: "billing.open" });
    expect(chipOf(acc({ trialDaysLeft: 1 }))).toEqual({ label: "Keep Pro · 1d", tip: "1 day left in your trial", command: "billing.open" });
  });

  it("reads 'Update payment' for a failed payment, opening the portal", () => {
    expect(chipOf(acc({ plan: Plan.PRO_MONTHLY, paymentFailed: true, trialDaysLeft: null }))).toEqual({ label: "Update payment", command: "billing.manage" });
  });

  it("is none with Pro, Lifetime, billing off or an ended trial", () => {
    expect(chipOf(acc({ plan: Plan.PRO_YEARLY, trialDaysLeft: null, renews: true }))).toBeNull();
    expect(chipOf(acc({ plan: Plan.LIFETIME, accessUntilMs: null, trialDaysLeft: null }))).toBeNull();
    expect(chipOf(acc({ plan: Plan.UNLIMITED, billing: false, trialDaysLeft: null }))).toBeNull();
    expect(chipOf(acc({ trialDaysLeft: null, canEdit: false }))).toBeNull();
  });
});

describe("accountPlan (the account menu's row)", () => {
  const row = (a: Access) => {
    const r = accountPlan(a);
    return r && { label: r.label, mark: r.mark };
  };
  it("names the plan; Pro and Lifetime carry the PRO mark", () => {
    expect(row(acc({ plan: Plan.PRO_MONTHLY, renews: true, trialDaysLeft: null }))).toEqual({ label: "Pro · monthly", mark: "PRO" });
    expect(row(acc({ plan: Plan.PRO_YEARLY, renews: false, trialDaysLeft: null }))).toEqual({ label: "Pro · yearly", mark: "PRO" });
    expect(row(acc({ plan: Plan.LIFETIME, accessUntilMs: null, trialDaysLeft: null }))).toEqual({ label: "Lifetime", mark: "PRO" });
    expect(row(acc({ plan: Plan.YEAR_PASS, trialDaysLeft: null }))).toEqual({ label: "Year pass", mark: "PRO" });
    expect(row(acc({}))).toEqual({ label: "Trial · 9 days left", mark: undefined });
    expect(row(acc({ trialDaysLeft: 1 }))?.label).toBe("Trial · 1 day left");
    expect(accountPlan(acc({}))?.icon).toContain("<circle");
  });

  it("says the plan ended without access, and is none with billing off", () => {
    expect(row(acc({ trialDaysLeft: null, canEdit: false }))).toEqual({ label: "Plan ended", mark: undefined });
    expect(row(acc({ plan: Plan.PRO_MONTHLY, trialDaysLeft: null, canEdit: false }))).toEqual({ label: "Plan ended", mark: undefined });
    expect(accountPlan(acc({ plan: Plan.UNLIMITED, billing: false, trialDaysLeft: null }))).toBeUndefined();
  });
});

describe("the banner", () => {
  it("shows while billing is on and editing is paused", () => {
    expect(showsBanner(acc({ canEdit: false, trialDaysLeft: null }))).toBe(true);
    expect(showsBanner(acc({}))).toBe(false);
    expect(showsBanner(acc({ billing: false, canEdit: false }))).toBe(false);
  });

  it("says the trial has ended on a trial, the access on any other plan", () => {
    const rest = " Your data is safe — everything stays readable and exportable. Choose a plan to keep editing.";
    expect(endedLine(acc({ canEdit: false, trialDaysLeft: null }))).toBe(`Your trial has ended.${rest}`);
    expect(endedLine(acc({ plan: Plan.PRO_MONTHLY, canEdit: false, trialDaysLeft: null }))).toBe(`Your access has ended.${rest}`);
    expect(endedLine(acc({ plan: Plan.LIFETIME, canEdit: false, trialDaysLeft: null }))).toBe(`Your access has ended.${rest}`);
    expect(endedLine(acc({ plan: Plan.YEAR_PASS, canEdit: false, trialDaysLeft: null }))).toBe(`Your year has ended.${rest}`);
  });

  it("counts the held changes", () => {
    expect(heldLine(0)).toBeNull();
    expect(heldLine(1)).toBe("1 change on this device is waiting and will sync when you subscribe.");
    expect(heldLine(4)).toBe("4 changes on this device are waiting and will sync when you subscribe.");
  });
});

describe("money and paidAccess", () => {
  it("formats whole dollars without cents", () => {
    expect(money(48)).toBe("$48");
    expect(money(5.99)).toBe("$5.99");
    expect(money(4)).toBe("$4");
  });

  it("is true once a purchase's plan can edit", () => {
    expect(paidAccess(acc({}))).toBe(false);
    expect(paidAccess(acc({ plan: Plan.LIFETIME, accessUntilMs: null }))).toBe(true);
    expect(paidAccess(acc({ plan: Plan.PRO_YEARLY, renews: true }))).toBe(true);
    expect(paidAccess(acc({ plan: Plan.YEAR_PASS, trialDaysLeft: null }))).toBe(true);
    expect(paidAccess(acc({ plan: Plan.YEAR_PASS, trialDaysLeft: null, canEdit: false }))).toBe(false);
  });
});

describe("planOf", () => {
  it("reads the landing's plan; the old Pro links open the year pass (ADR 0088); anything else is none", () => {
    expect(planOf("lifetime")).toBe("lifetime");
    expect(planOf("year-pass")).toBe("year-pass");
    expect(planOf("pro-monthly")).toBe("year-pass");
    expect(planOf("pro-yearly")).toBe("year-pass");
    expect(planOf("pro")).toBe("year-pass");
    expect(planOf("free")).toBeUndefined();
    expect(planOf(null)).toBeUndefined();
  });
});
