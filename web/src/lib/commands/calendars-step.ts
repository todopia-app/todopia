import { createCalendarsClient, type CalendarsClient } from "../calendars/client";
import { isLink, serviceName } from "../model/calendar-providers";
import type { CommandArgs, CommandContext, EffectOutcome } from "./types";

// The server calls of external calendars (spec 2026-11-27 §5.2, §5.8, §6.6), a lazy chunk of its own (loaded by
// `calendars-chunk.ts`): an account's Refresh and its Disconnect, which asks first, over `lib/calendars`' client.
// Effects, never undo steps: what they change reaches every device through sync. It imports nothing of `defs/` (which
// loads it: a cycle).

const cancelled: EffectOutcome = { ok: false, error: "cancelled" };
const unavailable: EffectOutcome = { ok: false, error: "unavailable" };

/** POST …/refresh for one account or every account; a 429 (refreshed within the minute) is no failure. */
export async function refreshStep(ctx: CommandContext, a: CommandArgs["calendars.refresh"], client: CalendarsClient = createCalendarsClient()): Promise<EffectOutcome> {
  const ws = ctx.account.account?.workspaceId;
  if (ws === undefined) return unavailable;
  const ids = a.account !== undefined ? [a.account] : ctx.engine.calendarAccounts().map((x) => x.id);
  const outcomes = await Promise.all(ids.map((id) => client.refresh(ws, id)));
  if (outcomes.some((o) => o !== "ok" && o !== "rate_limited")) {
    ctx.ui.notify({ tone: "error", message: "Couldn't refresh calendars. Check your connection and try again." });
    return unavailable;
  }
  if (outcomes.includes("rate_limited")) ctx.ui.notify({ message: "Calendars were refreshed less than a minute ago." });
  return { ok: true };
}

/** Connects the form's link, or replaces `account`'s; a refusal's code is the outcome's `detail`, for the form to say. */
export async function linkStep(ctx: CommandContext, a: CommandArgs["calendars.addLink"], client: CalendarsClient = createCalendarsClient()): Promise<EffectOutcome> {
  const ws = ctx.account.account?.workspaceId;
  if (ws === undefined) return unavailable;
  const outcome = await client.link(ws, a.url.trim(), a.account);
  return outcome === "ok" ? { ok: true } : { ok: false, error: "unavailable", detail: outcome };
}

/** Asks, then DELETEs the connection; a 404 (gone already) counts as done. */
export async function disconnectStep(ctx: CommandContext, a: CommandArgs["calendars.disconnect"], client: CalendarsClient = createCalendarsClient()): Promise<EffectOutcome> {
  // Read before the question: a sign-out while it is open must not leave the call without a workspace.
  const ws = ctx.account.account?.workspaceId;
  const account = ctx.engine.calendarAccounts().find((x) => x.id === a.account);
  if (ws === undefined || account === undefined) return unavailable;
  const link = isLink(account);
  const email = link ? (ctx.engine.externalCalendars(account.id)[0]?.name ?? serviceName(account)) : account.email;
  const ok = await ctx.ui.confirm(
    link
      ? {
          title: `Remove ${email}?`,
          // What todopia cannot do from here (spec 2026-12-20 §3.4).
          body: "Its meetings leave todopia on every device. The link itself keeps working until you stop publishing the calendar where it comes from.",
          confirmLabel: "Remove",
          danger: true,
        }
      : {
          title: `Disconnect ${email}?`,
          body: "Its calendars and meetings leave todopia on every device. You can connect it again later.",
          confirmLabel: "Disconnect",
          danger: true,
        },
  );
  if (!ok) return cancelled;
  const outcome = await client.disconnect(ws, a.account);
  if (outcome === "ok" || outcome === "not_found") return { ok: true };
  ctx.ui.notify({ tone: "error", message: `Couldn't ${link ? "remove" : "disconnect"} ${email}. Try again.` });
  return unavailable;
}
