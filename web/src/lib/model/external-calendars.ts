import { create } from "@bufbuild/protobuf";
import { t, tn } from "../core/i18n";
import {
  CalendarAccountState,
  CalendarLoadState,
  EntityKind,
  EventResponse,
  ExternalCalendarSchema,
  Op,
  type CalendarAccount,
  type ExternalCalendar,
  type ExternalEvent,
} from "../core/pb/todopia/sync/v1/entities_pb";
import { MutationSchema, type Mutation } from "../core/pb/todopia/sync/v1/sync_pb";
import type { SyncEngine } from "../sync";
import { boundsOf, placeOnDay, type GridItem, type HeaderItem } from "./calendar";
import { HUES, type Hue } from "./list";

// External calendars (spec 2026-11-27 §5, §6.7, ADR 0045), pure: the events of shown calendars as
// calendar items (placed exactly as tasks are), how an event looks, the Calendars window's groups
// and status, and the only client writes there are — a calendar's `hidden` and `color` — as
// mutations.

/** A calendar whose events show: not hidden, and loaded (a loading one shows nothing until its first sync lands). */
function shown(c: ExternalCalendar | undefined): c is ExternalCalendar {
  return c !== undefined && !c.hidden && c.loadState === CalendarLoadState.LOADED;
}

/**
 * The events of shown calendars on one local day of `zone`, split as `dayItems` splits tasks: timed
 * events inside the day in `grid`, all-day events and the ones crossing a local midnight in `header`
 * (whole spans). Items carry `event: true`; `task` and `id` are the event id. Reads the UTC buckets
 * of the day before, the day and the day after.
 */
export function eventItems(engine: SyncEngine, day: number, zone: string): { grid: GridItem[]; header: HeaderItem[] } {
  const grid: GridItem[] = [];
  const header: HeaderItem[] = [];
  const events = engine.eventsInDays(day - 1, day + 1);
  if (events.length === 0) return { grid, header };
  const b = boundsOf(day, zone);
  for (const e of events) {
    if (!shown(engine.externalCalendar(e.calendarId))) continue;
    const p = placeOnDay(e, day, b, zone);
    if (p === undefined) continue;
    if (p.card) grid.push({ id: e.id, task: e.id, event: true, startMin: p.startMin, endMin: p.endMin, done: false, wontDo: false });
    else {
      const item: HeaderItem = { id: e.id, task: e.id, event: true, from: p.from, to: p.to, done: false, wontDo: false };
      if (p.startMin !== undefined) item.startMin = p.startMin;
      header.push(item);
    }
  }
  return { grid, header };
}

const isHue = (s: string): s is Hue => (HUES as readonly string[]).includes(s);

/**
 * How an event is drawn: its own colour (Google's event colour, a hue), else its calendar's;
 * hollow while the person has not said yes (tentative, not answered); "Busy" for a free/busy-only
 * calendar's event, which has no title.
 */
export function eventLook(e: ExternalEvent, c: ExternalCalendar): { hue: Hue; hollow: boolean; title: string } {
  const hue = isHue(e.color) ? e.color : isHue(c.color) ? c.color : "neutral";
  const hollow = e.response === EventResponse.TENTATIVE || e.response === EventResponse.NEEDS_ACTION;
  return { hue, hollow, title: e.busyOnly ? t("Busy") : e.title };
}

/** The Calendars window's groups: every account (by creation) with its calendars (by order). */
export function calendarGroups(engine: SyncEngine): { account: CalendarAccount; calendars: readonly ExternalCalendar[] }[] {
  return engine.calendarAccounts().map((account) => ({ account, calendars: engine.externalCalendars(account.id) }));
}

/** An account's line in the window: reconnect, unreachable, loading while a shown calendar loads, else ok. */
export function calendarStatus(a: CalendarAccount, cals: readonly ExternalCalendar[]): "ok" | "loading" | "reconnect" | "unreachable" {
  if (a.state === CalendarAccountState.RECONNECT) return "reconnect";
  if (a.state === CalendarAccountState.UNREACHABLE) return "unreachable";
  return cals.some((c) => !c.hidden && c.loadState === CalendarLoadState.LOADING) ? "loading" : "ok";
}

function update(id: string, fields: Partial<Pick<ExternalCalendar, "hidden" | "color" | "name">>, path: "hidden" | "color" | "name"): Mutation {
  return create(MutationSchema, {
    clientMutId: "",
    id,
    entity: EntityKind.EXTERNAL_CALENDAR,
    op: Op.UPDATE,
    patch: { case: "externalCalendar", value: create(ExternalCalendarSchema, { id, ...fields }) },
    mask: { paths: [path] },
  });
}

/** Show or hide calendars: one UPDATE of `hidden` per calendar whose value changes (unknown ids skipped). */
export function setHidden(engine: SyncEngine, ids: readonly string[], hidden: boolean): Mutation[] {
  const out: Mutation[] = [];
  for (const id of ids) {
    const c = engine.externalCalendar(id);
    if (c !== undefined && c.hidden !== hidden) out.push(update(id, { hidden }, "hidden"));
  }
  return out;
}

/** Show `id` and hide every other calendar of every account, changing only what differs. */
export function showOnly(engine: SyncEngine, id: string): Mutation[] {
  const others = engine.externalCalendars().filter((c) => c.id !== id).map((c) => c.id);
  return [...setHidden(engine, others, true), ...setHidden(engine, [id], false)].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** A calendar's colour in todopia (the provider's colour no longer overrides it, ADR 0045). */
export function setColor(id: string, hue: Hue): Mutation[] {
  return [update(id, { color: hue }, "color")];
}

/** A calendar link's name, the person's own (the server refuses it for the services that name their calendars). */
export function setName(id: string, name: string): Mutation[] {
  return [update(id, { name }, "name")];
}

/** The help page for a Google Workspace admin's block (spec §5.1, §9 step 5: the owner writes it before production). */
export const WORK_ACCOUNT_HELP = "https://todopia.app/help/google-workspace";

/** The help page for calendars by their link: Outlook's steps, what an organization can have switched off, the delay. */
export const CALENDARS_HELP = "https://todopia.app/help/calendars";

/** An account's last successful fetch, for Settings → Connected calendars ("Updated 2 min ago"). */
export function updatedAgo(lastMs: number | undefined, nowMs: number): string {
  if (lastMs === undefined) return t("Not updated yet");
  const min = Math.floor(Math.max(0, nowMs - lastMs) / 60_000);
  if (min < 1) return t("Updated just now");
  if (min < 60) return t("Updated {min} min ago", { min });
  const h = Math.floor(min / 60);
  if (h < 24) return t("Updated {h} h ago", { h });
  const d = Math.floor(h / 24);
  return tn(d, "Updated {n} day ago", "Updated {n} days ago");
}
