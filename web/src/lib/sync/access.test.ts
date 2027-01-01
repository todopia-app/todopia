import { describe, expect, it } from "vitest";
import { Plan } from "../core/pb/todopia/sync/v1/entities_pb";
import { entitlement, ts } from "../../../test/sync-fixtures";
import { accessOf } from "./access";

// The access signal (billing spec §5.4): a missing row or PLAN_UNSPECIFIED can edit (the server is the guard),
// expired is derived from `access_until` against the client's clock.

const DAY = 86_400_000;
const NOW = Date.parse("2026-12-04T12:00:00Z");

describe("accessOf", () => {
  it("no row: can edit, no billing", () => {
    expect(accessOf(undefined, NOW)).toEqual({
      plan: Plan.UNSPECIFIED,
      accessUntilMs: null,
      fullUntilMs: null,
      level: "full",
      renews: false,
      paymentFailed: false,
      canEdit: true,
      trialDaysLeft: null,
      billing: false,
    });
  });

  it("Chill: can edit for good; the level falls from full to Chill at full_until itself (ADR 0110)", () => {
    const row = entitlement({ plan: Plan.YEAR_PASS, fullUntil: ts(NOW) });
    delete row.accessUntil;
    expect(accessOf(row, NOW - 1)).toMatchObject({ canEdit: true, level: "full", fullUntilMs: NOW, billing: true });
    expect(accessOf(row, NOW)).toMatchObject({ canEdit: true, level: "chill", trialDaysLeft: null });
  });

  it("PLAN_UNSPECIFIED: can edit, no billing, whatever its end says", () => {
    const a = accessOf(entitlement({ plan: Plan.UNSPECIFIED, accessUntil: ts(NOW - DAY) }), NOW);
    expect(a.canEdit).toBe(true);
    expect(a.billing).toBe(false);
  });

  it("TRIAL with a future end: can edit, days left rounded up", () => {
    const a = accessOf(entitlement({ plan: Plan.TRIAL, accessUntil: ts(NOW + 8 * DAY + 1) }), NOW);
    expect(a).toMatchObject({ plan: Plan.TRIAL, accessUntilMs: NOW + 8 * DAY + 1, canEdit: true, trialDaysLeft: 9, billing: true });
    expect(accessOf(entitlement({ accessUntil: ts(NOW + 1) }), NOW).trialDaysLeft).toBe(1);
    expect(accessOf(entitlement({ accessUntil: ts(NOW + DAY) }), NOW).trialDaysLeft).toBe(1);
  });

  it("TRIAL with a past end: cannot edit, no days left", () => {
    const a = accessOf(entitlement({ plan: Plan.TRIAL, accessUntil: ts(NOW - 1) }), NOW);
    expect(a).toMatchObject({ canEdit: false, trialDaysLeft: null, billing: true });
    // The end itself is no longer access (`now < access_until`).
    expect(accessOf(entitlement({ accessUntil: ts(NOW) }), NOW).canEdit).toBe(false);
  });

  it("LIFETIME with no end: can edit forever, billing on", () => {
    const a = accessOf(entitlement({ plan: Plan.LIFETIME }), NOW);
    expect(a).toMatchObject({ plan: Plan.LIFETIME, accessUntilMs: null, canEdit: true, trialDaysLeft: null, billing: true });
  });

  it("UNLIMITED (billing off): can edit, no billing", () => {
    const a = accessOf(entitlement({ plan: Plan.UNLIMITED }), NOW);
    expect(a).toMatchObject({ plan: Plan.UNLIMITED, canEdit: true, billing: false, trialDaysLeft: null });
  });

  it("a subscription carries renews and payment_failed; a past period end cannot edit", () => {
    const a = accessOf(entitlement({ plan: Plan.PRO_MONTHLY, accessUntil: ts(NOW + DAY), renews: true, paymentFailed: true }), NOW);
    expect(a).toMatchObject({ plan: Plan.PRO_MONTHLY, renews: true, paymentFailed: true, canEdit: true, trialDaysLeft: null, billing: true });
    expect(accessOf(entitlement({ plan: Plan.PRO_YEARLY, accessUntil: ts(NOW - DAY) }), NOW).canEdit).toBe(false);
  });
});
