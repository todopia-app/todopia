// The notification a reminder push shows (M5c §7.1, A20, R17). The payload is data; the device
// formats it in its own zone and locale. Pure: the clock, the locale and the zone are arguments.
import type { ShowOptions } from "./scope";

export interface ShownReminder {
  title: string;
  options: ShowOptions;
}

// Chill Planner's name and icon at its own host, as `core/site.ts` has them (its test holds the two together): the worker
// imports nothing of the app.
const chill = /^(chillplanner\.com|chill\.localhost)$/.test(globalThis.location?.hostname ?? "");
const NAME = chill ? "Chill Planner" : "todopia";
const ICON = chill ? "/chill/apple-touch-icon.png" : "/apple-touch-icon.png";
const DAY_MS = 86_400_000;
// English names, as the app writes dates (the worker imports nothing of the app, A22).
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T/;

/** What an unreadable payload shows: a push must always show something (Chrome penalizes silent ones). */
function fallback(): ShownReminder {
  return { title: `${NAME} · Reminder`, options: { tag: "todopia", renotify: true, icon: ICON, data: {} } };
}

/**
 * The notification for a reminder payload `{v: 1, task, occ, title, list, kind, start, clock, fireAt}`
 * seen at `nowMs`: `"<title> · <when>"` — timed: the start's time in the device's zone, preceded by
 * `Tomorrow ` or `Mon 23 Nov ` when the start is not today there; all-day: `Today`, `Tomorrow` or
 * `Mon 23 Nov`. `locale` / `zone` default to the device's.
 */
export function notificationOf(p: unknown, nowMs: number, o: { locale?: string; zone?: string } = {}): ShownReminder {
  try {
    return read(p, nowMs, o) ?? fallback();
  } catch {
    return fallback(); // a zone or locale Intl refuses
  }
}

function read(p: unknown, nowMs: number, o: { locale?: string; zone?: string }): ShownReminder | undefined {
  if (typeof p !== "object" || p === null) return undefined;
  const r = p as Record<string, unknown>;
  const { task, title, start } = r;
  if (r.v !== 1 || typeof task !== "string" || task === "" || typeof title !== "string" || typeof start !== "string") return undefined;
  const today = civilDay(nowMs, o.zone);
  let when: string;
  if (r.kind === "timed") {
    const at = ISO_INSTANT.test(start) ? Date.parse(start) : NaN;
    if (Number.isNaN(at)) return undefined;
    const time = new Intl.DateTimeFormat(o.locale, { ...clockOptions(r.clock), timeZone: o.zone }).format(at);
    const startDay = civilDay(at, o.zone);
    when = startDay === today ? time : `${dayLabel(startDay - today, startDay)} ${time}`;
  } else if (r.kind === "allDay") {
    const m = ISO_DATE.exec(start);
    if (!m) return undefined;
    const day = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / DAY_MS;
    when = dayLabel(day - today, day);
  } else {
    return undefined;
  }
  const occ = typeof r.occ === "string" ? r.occ : "";
  const options: ShowOptions = {
    tag: `task:${task}:${occ}`,
    renotify: true,
    icon: ICON,
    data: occ === "" ? { task } : { task, occ },
  };
  if (typeof r.list === "string" && r.list !== "") options.body = r.list;
  return { title: `${title.trim() === "" ? "Untitled task" : title} · ${when}`, options };
}

/** `clock` from the user's time format: 12h, else 24h (the default for everyone, owner 2026-12-15). */
function clockOptions(clock: unknown): Intl.DateTimeFormatOptions {
  if (clock === "12h") return { hour: "numeric", minute: "2-digit", hour12: true };
  return { hour: "2-digit", minute: "2-digit", hourCycle: "h23" };
}

/** The civil date of an instant in a zone, as days since 1970-01-01. */
function civilDay(ms: number, zone: string | undefined): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    year: "numeric",
    month: "numeric",
    day: "numeric",
    calendar: "gregory",
    numberingSystem: "latn",
  }).formatToParts(ms);
  const n = (type: string) => Number(parts.find((x) => x.type === type)?.value);
  return Date.UTC(n("year"), n("month") - 1, n("day")) / DAY_MS;
}

/** `Today`, `Tomorrow`, or `Mon 23 Nov` for a day `diff` days from today. */
function dayLabel(diff: number, day: number): string {
  if (diff === 0) return "Today";
  if (diff === 1) return "Tomorrow";
  const d = new Date(day * DAY_MS);
  return `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}
