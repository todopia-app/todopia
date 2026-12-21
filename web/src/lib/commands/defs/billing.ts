import { Plan } from "../../core/pb/todopia/sync/v1/entities_pb";
import { loadBilling } from "../billing-chunk";
import type { Command, EffectOutcome } from "../types";

// The billing commands (billing spec §5.4; invariant 2: every action is a command). `billing.open` and `billing.manage`
// need billing on (`ctx.access.current.billing`: not with UNLIMITED, i.e. self-host or the demo) and the server;
// `data.export` is every account's, offline too (it reads the store and the device archive). None is an undo step.

const cancelled: EffectOutcome = { ok: false, error: "cancelled" };

/**
 * The paywall: "Choose a plan…" in `⌘K`, the trial chip, the expired banner, Settings → Plan, and what the runner opens
 * after a refusal without access. `plan` goes straight into that plan's checkout (the landing's `?plan=`).
 */
export const open: Command<"billing.open"> = {
  id: "billing.open",
  server: true,
  title: "Choose a plan…",
  keywords: ["billing", "plan", "subscribe", "subscription", "upgrade", "pro", "lifetime", "year", "pass", "once", "buy", "pay", "trial", "price"],
  when: (ctx) => ctx.access.current.billing,
  run: (ctx, a) => {
    ctx.ui.openPaywall(a?.plan);
    return { kind: "effect" };
  },
};

/**
 * The Paddle customer portal (payment method, invoices), in a new tab: only for a Pro subscription (a trial has nothing
 * to manage, a Lifetime nothing to renew). The tab opens now, in the click (popup blockers allow nothing later); the
 * step sends it to the portal, or closes it on a failure.
 */
export const manage: Command<"billing.manage"> = {
  id: "billing.manage",
  server: true,
  title: "Payment method & invoices",
  keywords: ["billing", "subscription", "manage", "invoice", "receipt", "card", "payment", "portal"],
  when: (ctx) => {
    const a = ctx.access.current;
    return a.billing && (a.plan === Plan.PRO_MONTHLY || a.plan === Plan.PRO_YEARLY);
  },
  run: (ctx) => {
    const tab = globalThis.open?.("", "_blank") ?? null;
    return { kind: "effect", done: loadBilling().then((m) => m.manage(ctx, tab), () => (tab?.close(), cancelled)) };
  },
};

/** A JSON file of the account's data, any time, with or without access (anti-goal: data held hostage). */
export const exportData: Command<"data.export"> = {
  id: "data.export",
  searchOnly: true,
  title: "Export data",
  keywords: ["export", "backup", "download", "json", "data", "archive"],
  run: (ctx) => ({ kind: "effect", done: loadBilling().then((m) => m.exportData(ctx), () => cancelled) }),
};
