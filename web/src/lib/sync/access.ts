import { timestampMs } from "@bufbuild/protobuf/wkt";
import { Plan, type Entitlement } from "../core/pb/todopia/sync/v1/entities_pb";

// The access signal (billing spec §5.4, ADR 0064), pure: what the account's entitlement row allows at `nowMs`, the
// client's clock. Expired is derived, never stored. A missing row or PLAN_UNSPECIFIED can edit: the server is the
// guard, and a client bug or a pre-billing cache never locks anyone out on its own.

export interface Access {
  plan: Plan;
  /** The end of access in epoch ms; null = no end (LIFETIME, UNLIMITED, an account with Chill, no row). */
  accessUntilMs: number | null;
  /** The end of the full version on an account with Chill, whose access goes on after it (ADR 0110); null = the level is full while there is access. */
  fullUntilMs: number | null;
  /** What the access gives now: everything, or Chill (no calendars from other apps, AI assistants or imports). */
  level: "full" | "chill";
  renews: boolean;
  /** A subscription is past due: "update your card". */
  paymentFailed: boolean;
  canEdit: boolean;
  /** Whole days left of a trial that has not ended, rounded up (the last day is 1); null otherwise. */
  trialDaysLeft: number | null;
  /** False for UNLIMITED (billing off) or no row (or PLAN_UNSPECIFIED): no chip, no billing commands. */
  billing: boolean;
}

const DAY_MS = 86_400_000;

export function accessOf(row: Entitlement | undefined, nowMs: number): Access {
  const plan = row?.plan ?? Plan.UNSPECIFIED;
  const accessUntilMs = row?.accessUntil === undefined ? null : timestampMs(row.accessUntil);
  const fullUntilMs = row?.fullUntil === undefined ? null : timestampMs(row.fullUntil);
  const known = row !== undefined && plan !== Plan.UNSPECIFIED;
  return {
    plan,
    accessUntilMs,
    fullUntilMs,
    level: fullUntilMs !== null && nowMs >= fullUntilMs ? "chill" : "full",
    renews: row?.renews ?? false,
    paymentFailed: row?.paymentFailed ?? false,
    canEdit: !known || accessUntilMs === null || nowMs < accessUntilMs,
    trialDaysLeft: plan === Plan.TRIAL && accessUntilMs !== null && accessUntilMs > nowMs ? Math.ceil((accessUntilMs - nowMs) / DAY_MS) : null,
    billing: known && plan !== Plan.UNLIMITED,
  };
}
