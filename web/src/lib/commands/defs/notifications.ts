import { t, tk } from "../../core/i18n";
import type { PushOutcome } from "../../model/notifications.svelte";
import { messageFor } from "../notice-messages";
import type { Command, CommandContext, EffectOutcome } from "../types";

// This browser's notifications (M5c A24, R16, R20): effects through `ctx.notifications`, the model
// controller over `lib/push` (device state over HTTP, never a mutation; ADR 0018). `enable` must ask
// the permission inside the click's gesture: the controller does so before its first await, and the
// command calls it synchronously in `run`.

/** A failure other than a refusal shows its sentence (tone error); the outcome is passed on. */
function shown(ctx: CommandContext, p: Promise<PushOutcome>): Promise<EffectOutcome> {
  return p.then((o) => {
    if (!o.ok && o.error !== "cancelled") ctx.ui.notify({ tone: "error", message: messageFor(o.error) });
    return o;
  });
}

export const enable: Command<"notifications.enable"> = {
  id: "notifications.enable",
  server: true,
  title: t("Turn on notifications in this browser"),
  keywords: tk("notifications, reminder, push, alert"),
  // Denied stays available: the browser answers at once, and the notice says where to change it.
  when: (ctx) => ctx.notifications.state === "off" || ctx.notifications.state === "denied",
  run: (ctx) => ({ kind: "effect", done: shown(ctx, ctx.notifications.enable()) }),
};

export const disable: Command<"notifications.disable"> = {
  id: "notifications.disable",
  server: true,
  title: t("Turn off notifications in this browser"),
  keywords: tk("notifications, reminder, push, alert"),
  when: (ctx) => ctx.notifications.state === "on",
  run: (ctx) => ({ kind: "effect", done: shown(ctx, ctx.notifications.disable()) }),
};
