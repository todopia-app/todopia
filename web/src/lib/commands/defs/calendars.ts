import { t, tk } from "../../core/i18n";
import { CalendarProvider } from "../../core/pb/todopia/sync/v1/entities_pb";
import { wishLink } from "../../model/calendar-intent";
import { calendarGroups, setColor as setColorMutations, setHidden, setName, showOnly as showOnlyMutations } from "../../model/external-calendars";
import { HUES, hueTitle } from "../../model/list";
import { loadCalendars } from "../calendars-chunk";
import type { CalendarSource, Command, CommandContext, CommandResult, EffectOutcome } from "../types";
import { leaveTo } from "./account";

// External calendars' commands (spec 2026-11-27 §5.2, ADR 0045; invariant 2). The switches are the only client writes:
// a calendar's `hidden` and `color`, and a link's `name`, each a preference (`undo: false`, ADR 0011). Connect, Refresh and Disconnect need
// the server (`server: true`); the window, the switches, the colours and an event's popover work in the demo too.

const cancelled: EffectOutcome = { ok: false, error: "cancelled" };
const KEYWORDS = tk("calendar, calendars, google, outlook, icloud, apple, events");
/** The ways to add a calendar, by title; `link` and `outlook` are the server's one `link`. */
const SOURCES: Readonly<Record<CalendarSource, string>> = { google: t("Connect Google Calendar…"), outlook: t("Connect Outlook…"), icloud: t("Connect iCloud Calendar…"), link: t("Add a calendar link…") };
const offers = (ctx: CommandContext, s: CalendarSource) => (ctx.account.account?.calendars ?? ["google"]).includes(s === "outlook" ? "link" : s);
const linked = (ctx: CommandContext, id: string) => {
  const c = ctx.engine.externalCalendar(id);
  return ctx.engine.calendarAccounts().find((x) => x.id === c?.accountId)?.provider === CalendarProvider.LINK ? c : undefined;
};

/** The workspace, where a calendar can be connected: with the full version only (ADR 0110; the server refuses too). */
const connectable = (ctx: CommandContext) => (ctx.access.current.level === "full" ? workspace(ctx) : undefined);
const workspace = (ctx: CommandContext) => ctx.account.account?.workspaceId;
/** Every calendar id, account by account in the window's order. */
const allIds = (ctx: CommandContext) => calendarGroups(ctx.engine).flatMap((g) => g.calendars.map((c) => c.id));
const anyShown = (ctx: CommandContext) => ctx.engine.externalCalendars().some((c) => !c.hidden);
const anyHidden = (ctx: CommandContext) => ctx.engine.externalCalendars().some((c) => c.hidden);
const preference = (mutations: ReturnType<typeof setHidden>): CommandResult => (mutations.length > 0 ? { kind: "data", mutations, undo: false } : null);

const openWindow = (ctx: CommandContext): CommandResult => {
  // The window hangs off the calendar's toolbar: on a narrow screen that pane comes first.
  if (ctx.ui.layout().narrow) ctx.ui.showPane("calendar");
  ctx.ui.showOverlay("calendars");
  return { kind: "effect" };
};

export const open: Command<"calendars.open"> = {
  id: "calendars.open",
  title: t("Calendars…"),
  keywords: KEYWORDS,
  run: openWindow,
};

export const connect: Command<"calendars.connect"> = {
  id: "calendars.connect",
  server: true,
  title: (_ctx, a) => SOURCES[a?.provider ?? "google"],
  keywords: KEYWORDS,
  variants: (ctx) => (Object.keys(SOURCES) as CalendarSource[]).filter((s) => offers(ctx, s)).map((provider) => ({ provider })),
  when: (ctx, a) => connectable(ctx) !== undefined && offers(ctx, a?.provider ?? "google"),
  run: (ctx, a) => {
    const source = a?.provider ?? "google";
    if (source !== "google") {
      wishLink({ source });
      return openWindow(ctx);
    }
    leaveTo(`/api/calendars/google/connect?ws=${encodeURIComponent(workspace(ctx)!)}`);
    return { kind: "effect" };
  },
};

export const addLink: Command<"calendars.addLink"> = {
  id: "calendars.addLink",
  server: true,
  title: t("Add a calendar link"),
  internal: true,
  when: (ctx, a) => connectable(ctx) !== undefined && a !== undefined && a.url.trim() !== "",
  run: (ctx, a) => ({ kind: "effect", done: loadCalendars().then((m) => m.linkStep(ctx, a), () => cancelled) }),
};

export const connectICloud: Command<"calendars.connectICloud"> = {
  id: "calendars.connectICloud",
  server: true,
  title: t("Connect iCloud Calendar"),
  internal: true,
  when: (ctx, a) => connectable(ctx) !== undefined && a !== undefined && offers(ctx, "icloud"),
  run: (ctx, a) => ({ kind: "effect", done: loadCalendars().then((m) => m.icloudStep(ctx, a), () => cancelled) }),
};

export const rename: Command<"calendars.rename"> = {
  id: "calendars.rename",
  title: t("Rename calendar"),
  when: (ctx, a) => a !== undefined && linked(ctx, a.id) !== undefined && a.name.trim() !== "",
  run: (ctx, a) => (linked(ctx, a.id)?.name === a.name.trim() ? null : preference(setName(a.id, a.name.trim()))),
};

export const toggle: Command<"calendars.toggle"> = {
  id: "calendars.toggle",
  searchOnly: true,
  title: (ctx, a) => {
    const c = ctx.engine.externalCalendar(a.id);
    const name = c?.name ?? "";
    return c?.hidden ? t("Show calendar: {name}", { name }) : t("Hide calendar: {name}", { name });
  },
  keywords: KEYWORDS,
  // Calendars are few (an account's own list), so a row each is cheap (ADR 0013).
  variants: (ctx) => allIds(ctx).map((id) => ({ id })),
  when: (ctx, a) => a !== undefined && ctx.engine.externalCalendar(a.id) !== undefined,
  run: (ctx, a) => preference(setHidden(ctx.engine, [a.id], !ctx.engine.externalCalendar(a.id)!.hidden)),
};

export const showOnly: Command<"calendars.showOnly"> = {
  id: "calendars.showOnly",
  searchOnly: true,
  title: (ctx, a) => t("Show only calendar: {name}", { name: ctx.engine.externalCalendar(a.id)?.name ?? "" }),
  keywords: KEYWORDS,
  variants: (ctx) => allIds(ctx).map((id) => ({ id })),
  when: (ctx, a) => a !== undefined && ctx.engine.externalCalendar(a.id) !== undefined,
  run: (ctx, a) => preference(showOnlyMutations(ctx.engine, a.id)),
};

export const showAll: Command<"calendars.showAll"> = {
  id: "calendars.showAll",
  searchOnly: true,
  title: t("Show all calendars"),
  keywords: KEYWORDS,
  when: anyHidden,
  run: (ctx) => preference(setHidden(ctx.engine, allIds(ctx), false)),
};

export const hideAll: Command<"calendars.hideAll"> = {
  id: "calendars.hideAll",
  searchOnly: true,
  title: t("Hide all calendars"),
  keywords: KEYWORDS,
  when: anyShown,
  run: (ctx) => preference(setHidden(ctx.engine, allIds(ctx), true)),
};

export const toggleAll: Command<"calendars.toggleAll"> = {
  id: "calendars.toggleAll",
  // The key (spec §5.2: the builder's pick among free keys) — e for events.
  shortcut: "e",
  title: (ctx) => (anyShown(ctx) ? t("Hide all calendars") : t("Show all calendars")),
  keywords: KEYWORDS,
  // The palette has Show all / Hide all; this is the key's command (the cheat sheet lists it).
  searchOnly: true,
  when: (ctx) => ctx.engine.externalCalendars().length > 0,
  run: (ctx) => {
    // The remembered set lives on this device, through the shell's storage (`ctx.calendar`; memory in the demo).
    if (anyShown(ctx)) {
      ctx.calendar.setCalendarsBeforeHideAll(ctx.engine.externalCalendars().filter((c) => !c.hidden).map((c) => c.id));
      return preference(setHidden(ctx.engine, allIds(ctx), true));
    }
    const all = new Set(allIds(ctx));
    const back = (ctx.calendar.calendarsBeforeHideAll() ?? []).filter((id) => all.has(id));
    ctx.calendar.setCalendarsBeforeHideAll(null);
    return preference(setHidden(ctx.engine, back.length > 0 ? back : [...all], false));
  },
};

export const setColor: Command<"calendars.setColor"> = {
  id: "calendars.setColor",
  title: (_ctx, a) => hueTitle(a.hue),
  // Available for the current hue too: the Colour menu shows all eight, the current one checked (as a list's).
  when: (ctx, a) => a !== undefined && ctx.engine.externalCalendar(a.id) !== undefined && (HUES as readonly string[]).includes(a.hue),
  run: (ctx, a) => (ctx.engine.externalCalendar(a.id)?.color === a.hue ? null : preference(setColorMutations(a.id, a.hue))),
};

export const refresh: Command<"calendars.refresh"> = {
  id: "calendars.refresh",
  server: true,
  title: t("Refresh calendars"),
  keywords: KEYWORDS,
  // The palette's one row refreshes every account; an account's ⋯ passes its id.
  variants: () => [{}],
  when: (ctx, a) => workspace(ctx) !== undefined && (a?.account !== undefined ? ctx.engine.calendarAccounts().some((x) => x.id === a.account) : ctx.engine.calendarAccounts().length > 0),
  run: (ctx, a) => ({ kind: "effect", done: loadCalendars().then((m) => m.refreshStep(ctx, a ?? {}), () => cancelled) }),
};

export const disconnect: Command<"calendars.disconnect"> = {
  id: "calendars.disconnect",
  server: true,
  danger: true,
  // A link has no email: it is its calendar that goes.
  title: (ctx, a) => {
    const email = ctx.engine.calendarAccounts().find((x) => x.id === a.account)?.email;
    if (email === "") {
      const name = ctx.engine.externalCalendars(a.account)[0]?.name;
      return name === undefined ? t("Remove calendar…") : t("Remove {name}…", { name });
    }
    return email === undefined ? t("Disconnect account…") : t("Disconnect {name}…", { name: email });
  },
  keywords: KEYWORDS,
  variants: (ctx) => calendarGroups(ctx.engine).map((g) => ({ account: g.account.id })),
  when: (ctx, a) => a !== undefined && workspace(ctx) !== undefined && ctx.engine.calendarAccounts().some((x) => x.id === a.account),
  run: (ctx, a) => ({ kind: "effect", done: loadCalendars().then((m) => m.disconnectStep(ctx, a), () => cancelled) }),
};

export const openEvent: Command<"event.open"> = {
  id: "event.open",
  title: t("Open event"),
  // A card's or a bar's click supplies the id: never in menus or ⌘K.
  internal: true,
  when: (ctx, a) => a !== undefined && ctx.engine.externalEvent(a.id) !== undefined,
  run: (ctx, a) => {
    ctx.ui.openEvent(a.id);
    return { kind: "effect" };
  },
};
