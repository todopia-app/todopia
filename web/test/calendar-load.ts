import { expect } from "vitest";
import { server } from "vitest/browser";
import { ScheduleKind } from "../src/lib/core/pb/todopia/sync/v1/entities_pb";
import { loadNight } from "../src/lib/features/calendar/night-chunk";
import { isoOf, timed } from "./calendar-harness";
import type { FakeEngine } from "./commands-fixtures";
import { nextFrame } from "./ribbon-harness";
import { externalCalendar, externalEvent, settings, task } from "./sync-fixtures";

// Shared by the calendar's tests under load (`CalendarLoad.browser.test.ts`, `CalendarLoadGestures.browser.test.ts`).

export const CHROMIUM = server.browser === "chromium";
/** Off, the default night (`true`) or a short night hidden (`"short"`). */
export type Night = boolean | "short";
/** Off, then hidden: each case's two runs. */
export const NIGHTS = [false, true] as const;
/** The jumps and the zoom: off, the default night and a short one. */
export const LOAD_NIGHTS = [false, true, "short"] as const;
const NIGHT = { nightHidden: true, nightStartMin: 1380, nightEndMin: 420 };
const SHORT_NIGHT = { nightHidden: true, nightStartMin: 1410, nightEndMin: 30 };
/** A case's name, marked when the night is hidden. */
export const named = (name: string, night: Night) => (night === "short" ? `${name} (a short night hidden)` : night ? `${name} (the night hidden)` : name);

/**
 * With `night`, the signed-in user `u1`'s settings row hides the night and the night chunk is loaded first (the app
 * starts it eagerly when the night is hidden, so the strip is there with the first frame): the options to mount with.
 */
export async function withNight(engine: FakeEngine, night: Night): Promise<{ userId?: string }> {
  if (!night) return {};
  await loadNight();
  engine.settings.set("s1", settings("s1", "u1", night === "short" ? SHORT_NIGHT : NIGHT));
  return { userId: "u1" };
}

/** The night is shown as `night` asks: a collapsed night's body carries `.night` and its two strips are drawn. */
export function expectNight(el: HTMLElement, night: Night) {
  expect(el.querySelector(".body")!.classList.contains("night")).toBe(night !== false);
  expect(el.querySelectorAll("[data-night-strip]")).toHaveLength(night ? 2 : 0);
}

/**
 * What happens to the page from now until `stop()`: `days`, the day columns mounted, and `touched`, the changes inside a
 * card or bar that was there before (its attributes, its texts, its own box), those of `source` left out.
 */
export function watch(el: HTMLElement, source?: Element) {
  const seen = { days: 0, touched: [] as string[] };
  const old = new Set(el.querySelectorAll(".card, .bar"));
  const take = (records: MutationRecord[]) => {
    for (const r of records) {
      for (const n of r.addedNodes) if (n instanceof Element) seen.days += (n.matches(".column") ? 1 : 0) + n.querySelectorAll(".column").length;
      const card = (r.target instanceof Element ? r.target : r.target.parentElement)?.closest(".card, .bar");
      if (card && card !== source && old.has(card)) seen.touched.push(`${r.type} ${r.attributeName ?? ""} in ${card.querySelector<HTMLElement>("[data-task-id]")?.dataset.taskId ?? "?"}`);
    }
  };
  const observer = new MutationObserver(take);
  observer.observe(el, { subtree: true, childList: true, attributes: true, characterData: true });
  return () => {
    take(observer.takeRecords());
    observer.disconnect();
    return seen;
  };
}

/**
 * The calendar at rest with its whole window mounted: the visible week and a week on each side. The buffers grow a day a
 * side per frame, which a loaded machine spreads over seconds, long after the last scroll `untilQuiet` waits for.
 */
export async function filled(m: { el: HTMLElement; untilQuiet: () => Promise<void> }) {
  await m.untilQuiet();
  await expect.poll(() => m.el.querySelectorAll(".day[data-date]").length, { timeout: 10_000 }).toBe(21);
  await nextFrame();
  await nextFrame();
}

/** Where a press on `card` lands: the upper part of its button. */
export function pressAt(card: HTMLElement) {
  const g = card.querySelector<HTMLElement>("[data-task-open]")!.getBoundingClientRect();
  return { x: g.left + g.width / 2, y: g.top + Math.min(g.height / 2, 6) };
}

/** The press on `card` reaches it: no event or card lies over it there. */
export function pressable(card: HTMLElement) {
  const { x, y } = pressAt(card);
  return document.elementFromPoint(x, y)?.closest("[data-task-open]")?.closest("[data-task-item]") === card;
}

/** `perDay` all-day bars on every day of `from` … `to`, one-day and three-day ones alternating. */
export function seedBars(from: number, to: number, perDay: number) {
  const out = [];
  for (let d = from; d <= to; d++) {
    for (let i = 0; i < perDay; i++) {
      const span = i % 2 === 0 ? 0 : 2;
      out.push(task(`bar-${d}-${i}`, { title: `Bar ${i}`, scheduleKind: ScheduleKind.ALL_DAY, startDate: isoOf(d), endDate: isoOf(d + span) }));
    }
  }
  return out;
}

/** `perDay` timed events of one shown calendar on every day of `from` … `to`, 30 minutes each from 08:00 (ADR 0045). */
export function seedEvents(from: number, to: number, perDay: number) {
  const calendars = [externalCalendar("cal", { name: "Meetings", color: "blue" })];
  const events = [];
  for (let d = from; d <= to; d++) {
    for (let i = 0; i < perDay; i++) {
      const t = timed(`x${d}-${i}`, d, 480 + ((i * 25) % 720), 30);
      events.push(externalEvent(`ev-${d}-${i}`, { calendarId: "cal", title: `Meeting ${i}`, scheduleKind: ScheduleKind.TIMED, startAt: t.startAt, endAt: t.endAt, tz: t.tz }));
    }
  }
  return { calendars, events };
}
