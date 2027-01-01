import { t, tk } from "../../core/i18n";
import { Plan } from "../../core/pb/todopia/sync/v1/entities_pb";
import { setLifetimeOfferSeen } from "../../model/settings";
import { loadBilling } from "../billing-chunk";
import type { Command, EffectOutcome } from "../types";
import { row } from "./settings";

// The billing commands (billing spec §5.4; invariant 2: every action is a command). `billing.open`
// needs billing on (`ctx.access.current.billing`: not with UNLIMITED, i.e. self-host or the demo) and the server;
// `data.export` is every account's, offline too (it reads the store and the device archive). None is an undo step.

const cancelled: EffectOutcome = { ok: false, error: "cancelled" };

/**
 * The paywall: "Choose a plan…" in `⌘K`, the trial chip, the expired banner, Settings → Plan, and what the runner opens
 * after a refusal without access. `plan` goes straight into that plan's checkout (the landing's `?plan=`).
 */
export const open: Command<"billing.open"> = {
  id: "billing.open",
  server: true,
  title: t("Choose a plan…"),
  keywords: tk("billing, plan, subscribe, subscription, upgrade, pro, lifetime, year, pass, once, buy, pay, trial, price"),
  when: (ctx) => ctx.access.current.billing,
  run: (ctx, a) => {
    ctx.ui.openPaywall(a?.plan);
    return { kind: "effect" };
  },
};

/** The upgrade from Chill (ADR 0110): the Lifetime at the server's price less what was paid for Chill. Available at the Chill level only, so a screen also asks it whether what the full version has is shown there. */
export const upgrade: Command<"billing.upgrade"> = {
  id: "billing.upgrade",
  server: true,
  title: t("Upgrade to the full version"),
  keywords: tk("upgrade, full version, lifetime, calendars, assistants, import, buy, price"),
  when: (ctx) => ctx.access.current.level === "chill",
  run: (ctx) => {
    ctx.ui.openPaywall("lifetime");
    return { kind: "effect" };
  },
};

/**
 * The Lifetime offer right after the first import (owner 2026-12-23): the Import section runs it once that import is in. The offer shows itself when nothing is open, once per account (`features/billing/LifetimeOffer.svelte`).
 */
export const offer: Command<"billing.offer"> = {
  id: "billing.offer",
  server: true,
  internal: true,
  title: t("Show the Lifetime offer"),
  when: (ctx) => ctx.access.current.billing && ctx.access.current.plan === Plan.TRIAL && ctx.access.current.canEdit,
  run: (ctx) => {
    ctx.ui.offerLifetime();
    return { kind: "effect" };
  },
};

/** The Lifetime offer shows itself now: remembered for the account, on every device. A preference: not undoable (ADR 0011). */
export const offerShown: Command<"billing.offerShown"> = {
  id: "billing.offerShown",
  internal: true,
  title: t("Remember that the Lifetime offer was shown"),
  when: (ctx) => row(ctx) !== undefined,
  run(ctx) {
    const m = setLifetimeOfferSeen(row(ctx)!);
    return m === null ? null : { kind: "data", mutations: [m], undo: false };
  },
};

/** A JSON file of the account's data, any time, with or without access (anti-goal: data held hostage). */
export const exportData: Command<"data.export"> = {
  id: "data.export",
  searchOnly: true,
  title: t("Export data"),
  keywords: tk("export, backup, download, json, data, archive"),
  run: (ctx) => ({ kind: "effect", done: loadBilling().then((m) => m.exportData(ctx), () => cancelled) }),
};
