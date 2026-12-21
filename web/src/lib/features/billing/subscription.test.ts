import { describe, expect, it } from "vitest";
import type { Offer } from "../../billing/api";
import { Plan, type Access } from "../../sync";
import { dateOf, planCard, yearEndOf, yearlySaving } from "./subscription";

// Settings → Plan's card per state (billing UI polish): the words, the date (`accessUntil`) and what each state offers.

const NOW = Date.UTC(2026, 11, 5, 12);
const DAY = 86_400_000;
const END = NOW + 31 * DAY;
const OFFER: Offer = { lifetime: { open: true, price: 49, next: 59, left: 20, founders: 5 }, pass: { usd: 29 }, pro: { monthly: 5.99, yearly: 48 }, currency: "USD" };
const acc = (o: Partial<Access>): Access => ({ plan: Plan.TRIAL, accessUntilMs: NOW + 9 * DAY, renews: false, paymentFailed: false, canEdit: true, trialDaysLeft: 9, billing: true, ...o });
const pro = (plan: Plan, o: Partial<Access> = {}) => acc({ plan, renews: true, accessUntilMs: END, trialDaysLeft: null, ...o });

describe("planCard", () => {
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

  it("Pro monthly, renewing: the price, the renewal, the switch, the cancel and the portal", () => {
    expect(planCard(pro(Plan.PRO_MONTHLY), OFFER, NOW)).toEqual({
      name: "Pro",
      period: "Monthly",
      pro: true,
      price: "$5.99 / month",
      status: `Renews on ${dateOf(END)}`,
      warn: false,
      actions: ["switch", "cancel", "portal"],
      perks: true,
    });
  });

  it("Pro yearly, renewing: no switch", () => {
    const c = planCard(pro(Plan.PRO_YEARLY), OFFER, NOW);
    expect([c.period, c.price, c.actions]).toEqual(["Yearly", "$48 / year", ["cancel", "portal"]]);
  });

  it("a scheduled cancel: Pro until the period's end, resume", () => {
    const c = planCard(pro(Plan.PRO_YEARLY, { renews: false }), OFFER, NOW);
    expect([c.status, c.actions, c.warn]).toEqual([`Pro until ${dateOf(END)} — won't renew`, ["choose", "resume", "portal"], false]);
  });

  it("a failed payment: update the card in the portal; no switch, no cancel", () => {
    const c = planCard(pro(Plan.PRO_MONTHLY, { paymentFailed: true }), OFFER, NOW);
    expect([c.status, c.actions, c.warn]).toEqual(["Payment failed — update your card", ["portal"], true]);
  });

  it("an ended Pro: choose a plan; the portal keeps the invoices", () => {
    const c = planCard(pro(Plan.PRO_MONTHLY, { renews: false, canEdit: false, accessUntilMs: NOW - DAY }), OFFER, NOW);
    expect([c.status, c.actions, c.warn, c.perks]).toEqual([`Ended on ${dateOf(NOW - DAY)}`, ["choose", "portal"], true, false]);
  });

  it("Lifetime: thank you, nothing to change", () => {
    expect(planCard(acc({ plan: Plan.LIFETIME, accessUntilMs: null, trialDaysLeft: null }), OFFER, NOW)).toMatchObject({ name: "Lifetime", pro: true, price: null, status: "Lifetime — thank you", actions: [] });
  });

  it("a trial: its days and end, choose a plan; ended, the same with the date it ended", () => {
    expect(planCard(acc({}), OFFER, NOW)).toMatchObject({ name: "Trial", pro: false, status: `9 days left — ends on ${dateOf(NOW + 9 * DAY)}`, actions: ["choose"], warn: false });
    expect(planCard(acc({ trialDaysLeft: 1, accessUntilMs: NOW + DAY }), OFFER, NOW).status).toBe(`1 day left — ends on ${dateOf(NOW + DAY)}`);
    expect(planCard(acc({ canEdit: false, trialDaysLeft: null, accessUntilMs: NOW - DAY }), OFFER, NOW)).toMatchObject({ status: `Your trial ended on ${dateOf(NOW - DAY)}`, actions: ["choose"], warn: true });
  });

  it("without the offer: no price", () => {
    expect(planCard(pro(Plan.PRO_MONTHLY), null, NOW).price).toBeNull();
  });
});

describe("yearlySaving", () => {
  it("is yearly's saving over twelve months of monthly, from the offer", () => {
    expect(yearlySaving(OFFER)).toBe("33%");
    expect(yearlySaving(null)).toBeNull();
    expect(yearlySaving({ ...OFFER, pro: { monthly: 4, yearly: 48 } })).toBeNull();
  });
});

describe("yearEndOf", () => {
  it("names the month and year a year later, as the paywall's year tile says it", () => {
    expect(yearEndOf(Date.UTC(2026, 11, 21, 12))).toBe("Dec 2027");
    expect(yearEndOf(Date.UTC(2027, 0, 15, 12))).toBe("Jan 2028");
  });
});
