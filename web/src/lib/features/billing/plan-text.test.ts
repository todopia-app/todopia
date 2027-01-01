import { describe, expect, it } from "vitest";
import { Plan, type Access } from "../../sync";
import { accountPlan, chipOf, endedLine, heldLine, planOf, showsBanner } from "./plan-text";
import { arrivedWith, money } from "./purchase";

// The billing UI's words (billing spec §5.4): the chip, the banner, the account menu's row and prices.

const NOW = Date.UTC(2026, 11, 4, 12);
const DAY = 86_400_000;
const acc = (o: Partial<Access>): Access => ({ plan: Plan.TRIAL, accessUntilMs: NOW + 9 * DAY, fullUntilMs: null, level: "full", renews: false, paymentFailed: false, canEdit: true, trialDaysLeft: 9, billing: true, ...o });

describe("chipOf", () => {
  it("shows a Pro CTA with the trial's days left, opening the paywall", () => {
    expect(chipOf(acc({}))).toEqual({ label: "Keep Pro · 9d", days: "9d", tip: "9 days left in your trial", command: "billing.open" });
    expect(chipOf(acc({ trialDaysLeft: 3 }))).toEqual({ label: "Keep Pro · 3d", days: "3d", tip: "3 days left in your trial", command: "billing.open" });
    expect(chipOf(acc({ trialDaysLeft: 1 }))).toEqual({ label: "Keep Pro · 1d", days: "1d", tip: "1 day left in your trial", command: "billing.open" });
  });

  it("is none with a year pass, Lifetime, billing off or an ended trial", () => {
    expect(chipOf(acc({ plan: Plan.YEAR_PASS, trialDaysLeft: null }))).toBeNull();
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
  it("names the plan; the year pass and Lifetime carry the PRO mark", () => {
    expect(row(acc({ plan: Plan.LIFETIME, accessUntilMs: null, trialDaysLeft: null }))).toEqual({ label: "Lifetime", mark: "PRO" });
    expect(row(acc({ plan: Plan.YEAR_PASS, trialDaysLeft: null }))).toEqual({ label: "Year pass", mark: "PRO" });
    expect(row(acc({}))).toEqual({ label: "Trial · 9 days left", mark: undefined });
    expect(row(acc({ trialDaysLeft: 1 }))?.label).toBe("Trial · 1 day left");
  });

  it("each state has an icon of its own", () => {
    const states = [acc({}), acc({ plan: Plan.YEAR_PASS, trialDaysLeft: null }), acc({ plan: Plan.LIFETIME, accessUntilMs: null, trialDaysLeft: null }), acc({ trialDaysLeft: null, canEdit: false })];
    const icons = states.map((a) => accountPlan(a)?.icon);
    expect(icons.every((i) => i?.startsWith("<"))).toBe(true);
    expect(new Set(icons).size).toBe(4);
  });

  it("says the plan ended without access, and is none with billing off", () => {
    expect(row(acc({ trialDaysLeft: null, canEdit: false }))).toEqual({ label: "Plan ended", mark: undefined });
    expect(row(acc({ plan: Plan.YEAR_PASS, trialDaysLeft: null, canEdit: false }))).toEqual({ label: "Plan ended", mark: undefined });
    expect(accountPlan(acc({ plan: Plan.UNLIMITED, billing: false, trialDaysLeft: null }))).toBeUndefined();
  });
});

describe("the banner", () => {
  it("shows while billing is on and editing is paused", () => {
    expect(showsBanner(acc({ canEdit: false, trialDaysLeft: null }))).toBe(true);
    expect(showsBanner(acc({}))).toBe(false);
    expect(showsBanner(acc({ billing: false, canEdit: false }))).toBe(false);
  });

  it("says the trial or the year has ended, the access on any other plan", () => {
    const rest = " Your data is safe — everything stays readable and exportable. Choose a plan to keep editing.";
    expect(endedLine(acc({ canEdit: false, trialDaysLeft: null }))).toBe(`Your trial has ended.${rest}`);
    expect(endedLine(acc({ canEdit: false, trialDaysLeft: null }), { codeOnly: true })).toBe("Look around. To start writing, choose a plan."); // pay first: no trial was
    expect(endedLine(acc({ plan: Plan.LIFETIME, canEdit: false, trialDaysLeft: null }))).toBe(`Your access has ended.${rest}`);
    expect(endedLine(acc({ plan: Plan.YEAR_PASS, canEdit: false, trialDaysLeft: null }))).toBe(`Your year has ended.${rest}`);
  });

  it("counts the held changes", () => {
    expect(heldLine(0)).toBeNull();
    expect(heldLine(1)).toBe("1 change on this device is waiting and will sync when you choose a plan.");
    expect(heldLine(4)).toBe("4 changes on this device are waiting and will sync when you choose a plan.");
  });
});

describe("money and arrivedWith", () => {
  it("formats whole dollars without cents", () => {
    expect(money(48)).toBe("$48");
    expect(money(5.99)).toBe("$5.99");
    expect(money(4)).toBe("$4");
  });

  it("a purchase has arrived once its own plan shows, never by the plan that was there", () => {
    const trial = acc({});
    const year = acc({ plan: Plan.YEAR_PASS, trialDaysLeft: null });
    const lifetime = acc({ plan: Plan.LIFETIME, accessUntilMs: null });
    const chill = acc({ plan: Plan.CHILL, accessUntilMs: null, fullUntilMs: NOW });
    expect(arrivedWith("lifetime", trial)(trial)).toBe(false);
    expect(arrivedWith("lifetime", year)(year)).toBe(false);
    expect(arrivedWith("lifetime", year)(lifetime)).toBe(true);
    expect(arrivedWith("year-pass", trial)(year)).toBe(true);
    expect(arrivedWith("year-pass", year)(year)).toBe(false);
    expect(arrivedWith("year-pass", year)({ ...year, accessUntilMs: NOW + 400 * DAY })).toBe(true);
    // A year over Chill: its end is the full version's (ADR 0110).
    expect(arrivedWith("year-pass", chill)({ ...year, accessUntilMs: null, fullUntilMs: NOW + 365 * DAY })).toBe(true);
    expect(arrivedWith("chill", trial)(trial)).toBe(false);
    expect(arrivedWith("chill", trial)(chill)).toBe(true);
  });
});

describe("Chill (ADR 0110)", () => {
  const chill = acc({ plan: Plan.CHILL, accessUntilMs: null, fullUntilMs: NOW - DAY, level: "chill", trialDaysLeft: null });
  it("has no chip and no banner; the account menu names it, also after a year that has ended", () => {
    expect(chipOf(chill)).toBeNull();
    expect(showsBanner(chill)).toBe(false);
    expect(accountPlan(chill)?.label).toBe("Chill");
    expect(accountPlan({ ...chill, plan: Plan.YEAR_PASS })?.label).toBe("Chill");
    expect(accountPlan({ ...chill, plan: Plan.YEAR_PASS, level: "full", fullUntilMs: NOW + DAY })?.label).toBe("Year pass");
  });
  it("the landing may ask for it", () => expect(planOf("chill")).toBe("chill"));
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
