import { describe, expect, it } from "vitest";
import type { Offer } from "../../billing/api";
import { Plan, type Access } from "../../sync";
import { dateOf, planCard, yearEndOf } from "./subscription";

// Settings → Plan's card per state (billing UI polish): the words, the date (`accessUntil`) and what each state offers.

const NOW = Date.UTC(2026, 11, 5, 12);
const DAY = 86_400_000;
const END = NOW + 31 * DAY;
const OFFER: Offer = { lifetime: { open: true, price: 49, next: 59, left: 20, founders: 5 }, pass: { usd: 29 }, currency: "USD" };
const acc = (o: Partial<Access>): Access => ({ plan: Plan.TRIAL, accessUntilMs: NOW + 9 * DAY, fullUntilMs: null, level: "full", renews: false, paymentFailed: false, canEdit: true, trialDaysLeft: 9, billing: true, ...o });

describe("planCard", () => {
  it("before anything is bought where one pays first: no trial is named (ADR 0111)", () => {
    const none = acc({ accessUntilMs: NOW - DAY, canEdit: false, trialDaysLeft: null });
    expect(planCard(none, OFFER, NOW, { codeOnly: true })).toMatchObject({ name: "No plan yet", status: "", actions: ["choose"] });
  });

  it("Chill: for good, with the upgrade; while its trial runs, until when it has the full version (ADR 0110)", () => {
    const chill = acc({ plan: Plan.CHILL, accessUntilMs: null, fullUntilMs: NOW - DAY, level: "chill", trialDaysLeft: null });
    expect(planCard(chill, OFFER, NOW)).toEqual({ name: "Chill", pro: false, price: null, status: "Yours for good", warn: false, actions: ["upgrade"], perks: false });
    expect(planCard({ ...chill, fullUntilMs: END, level: "full" }, OFFER, NOW).status).toBe(`Yours for good. You have the full version until ${dateOf(END)}.`);
    // A year that ended on an account with Chill is Chill again; one that runs says its end.
    expect(planCard({ ...chill, plan: Plan.YEAR_PASS }, OFFER, NOW).name).toBe("Chill");
    expect(planCard({ ...chill, plan: Plan.YEAR_PASS, fullUntilMs: END, level: "full" }, OFFER, NOW).status).toBe(`Until ${dateOf(END)}`);
  });

  it("a year pass, running: one-time, its end, another year and Lifetime (ADR 0088)", () => {
    expect(planCard(acc({ plan: Plan.YEAR_PASS, accessUntilMs: END, trialDaysLeft: null }), OFFER, NOW)).toEqual({
      name: "Year pass",
      pro: true,
      price: "$29 one-time",
      status: `Until ${dateOf(END)}`,
      warn: false,
      actions: ["extend", "lifetime"],
      perks: true,
    });
  });

  it("a year pass, ended: says so, warns, offers another year and Lifetime", () => {
    const ended = NOW - DAY;
    expect(planCard(acc({ plan: Plan.YEAR_PASS, accessUntilMs: ended, canEdit: false, trialDaysLeft: null }), OFFER, NOW)).toEqual({
      name: "Year pass",
      pro: true,
      price: "$29 one-time",
      status: `Ended on ${dateOf(ended)}`,
      warn: true,
      actions: ["extend", "lifetime"],
      perks: false,
    });
  });

  it("a year pass without the offer has no price yet", () => {
    expect(planCard(acc({ plan: Plan.YEAR_PASS, accessUntilMs: END, trialDaysLeft: null }), null, NOW).price).toBeNull();
  });

  it("Lifetime: thank you, nothing to change", () => {
    expect(planCard(acc({ plan: Plan.LIFETIME, accessUntilMs: null, trialDaysLeft: null }), OFFER, NOW)).toMatchObject({ name: "Lifetime", pro: true, price: null, status: "Lifetime — thank you", actions: [] });
  });

  it("a trial: its days and end, choose a plan; ended, the same with the date it ended", () => {
    expect(planCard(acc({}), OFFER, NOW)).toMatchObject({ name: "Trial", pro: false, status: `9 days left — ends on ${dateOf(NOW + 9 * DAY)}`, actions: ["choose"], warn: false });
    expect(planCard(acc({ trialDaysLeft: 1, accessUntilMs: NOW + DAY }), OFFER, NOW).status).toBe(`1 day left — ends on ${dateOf(NOW + DAY)}`);
    expect(planCard(acc({ canEdit: false, trialDaysLeft: null, accessUntilMs: NOW - DAY }), OFFER, NOW)).toMatchObject({ status: `Your trial ended on ${dateOf(NOW - DAY)}`, actions: ["choose"], warn: true });
  });
});

describe("yearEndOf", () => {
  it("names the month and year a year later, as the paywall's year tile says it", () => {
    expect(yearEndOf(Date.UTC(2026, 11, 21, 12))).toBe("Dec 2027");
    expect(yearEndOf(Date.UTC(2027, 0, 15, 12))).toBe("Jan 2028");
  });
});
