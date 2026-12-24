import { afterEach, beforeEach, vi } from "vitest";
import { atWallTime, dateOfEpochDay, epochDayOfIso, localeWeekStart } from "../src/lib/core/time";
import { ScheduleKind, type ExternalCalendar, type ExternalEvent, type UserSettings } from "../src/lib/core/pb/todopia/sync/v1/entities_pb";
import { SLOT_END, SLOT_START, weekStartDay } from "../src/lib/model/ribbon";
import { scheduleOf, type Schedule } from "../src/lib/model/schedule";
import type { CommandContext } from "../src/lib/commands";
import type { Task } from "../src/lib/sync";
import * as bandChunk from "../src/lib/features/calendar/band-chunk";
import * as draftChunk from "../src/lib/features/calendar/draft-chunk";
import { colWOf, indexedEngine, isoOf, mountCalendar, reactiveView, today, ZONE } from "./calendar-harness";
import type { FakeEngine } from "./commands-fixtures";
import { settings, task } from "./sync-fixtures";

// The shared harness of the calendar's gesture browser tests (`src/lib/features/calendar/Gestures*.browser.test.ts`,
// one file per group of describes so Vitest runs them in parallel): synthetic mouse `PointerEvent`s (the window-level
// listeners take them from anywhere), the calendar mounted over real commands, the store counted through the fake
// engine's `calls`. The grid is scrolled so 08:00 is at its top, 1 px a minute. Every file calls `useGestureHooks()`
// and mocks `./draft-chunk` and `./band-chunk` (the loaders wrapped in `vi.fn`, real unless a test holds them pending:
// M5c R1, multi-selection §6.2); `vi.mock` is hoisted per test file, so each file has its own.

/** The mounted calendar's unmount, run after each test; a test that unmounts itself clears it. */
export const mounted: { unmount?: () => void } = {};

export function useGestureHooks() {
  // `app` preloads the draft chunk at idle (M5c R1); the tests start from there.
  beforeEach(async () => {
    await draftChunk.loadDraft();
  });
  afterEach(() => {
    // `restoreAllMocks` leaves the `vi.fn`s made in a `vi.mock` factory alone: back to the real loaders.
    vi.mocked(draftChunk.loadDraft).mockRestore();
    vi.mocked(draftChunk.loadedDraft).mockRestore();
    vi.mocked(bandChunk.loadBand).mockRestore();
    vi.mocked(bandChunk.loadedBand).mockRestore();
    mounted.unmount?.();
    mounted.unmount = undefined;
    window.removeEventListener("pointermove", ownMouse, true); // a press a test left held
  });
}


export const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
export const frames = async (n: number) => {
  for (let i = 0; i < n; i++) await nextFrame();
};

export const pointer = (type: string, x: number, y: number, o: PointerEventInit = {}) =>
  new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    composed: true,
    pointerId: 1,
    isPrimary: true,
    pointerType: "mouse",
    button: type === "pointermove" ? -1 : 0,
    buttons: type === "pointerup" || type === "pointercancel" ? 0 : 1,
    clientX: x,
    clientY: y,
    ...o,
  });

export const at = (x: number, y: number) => document.elementFromPoint(x, y) ?? document.body;

/**
 * The browser's own mouse stays out of a simulated press: WebKit sends a real move to where its cursor rests when the
 * content under it changes, with the same pointer id, and took a pointer resting in the edge strip away from it.
 */
const ownMouse = (e: Event) => {
  if (e.isTrusted) e.stopImmediatePropagation();
};

/** A mouse press at (x, y) on the element there; `to` moves (and waits two frames), `up` releases. */
export function press(x: number, y: number, o: PointerEventInit = {}) {
  window.addEventListener("pointermove", ownMouse, true); // before the press: ahead of the gesture's listeners
  at(x, y).dispatchEvent(pointer("pointerdown", x, y, o));
  let cx = x;
  let cy = y;
  return {
    async to(nx: number, ny: number, mo: PointerEventInit = {}) {
      cx = nx;
      cy = ny;
      document.body.dispatchEvent(pointer("pointermove", nx, ny, mo));
      await frames(2);
    },
    up(ux = cx, uy = cy, uo: PointerEventInit = {}) {
      document.body.dispatchEvent(pointer("pointerup", ux, uy, uo));
      window.removeEventListener("pointermove", ownMouse, true);
    },
  };
}

export const home = () => weekStartDay(today(), localeWeekStart());
/** The gesture's ghost, at the place it glides to (a card slides there for 110 ms; a test asks where, not when). */
export const ghostEl = () => {
  const el = document.querySelector<HTMLElement>(".ribbon .ghost:not([data-group-ghost] *)");
  for (const a of el?.getAnimations() ?? []) a.finish();
  return el;
};
/** A group drag's ghosts (`GroupGhost`), at rest, in the order of the cards they were made from. */
export const groupGhosts = () => {
  for (const w of document.querySelectorAll(".ribbon [data-group-ghost]")) for (const a of w.getAnimations({ subtree: true })) a.finish();
  return [...document.querySelectorAll<HTMLElement>(".ribbon [data-group-ghost] .ghost")];
};
export const rect = (el: Element) => el.getBoundingClientRect();
export const center = (el: Element) => {
  const r = rect(el);
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
};
/** An element's `translate(x, y)` in px (WebKit serialises a 0 y away). */
export const translate = (el: HTMLElement) => {
  const m = /translate\(([-\d.e]+)px(?:, ([-\d.e]+)px)?\)/.exec(el.style.transform);
  return m ? { x: Number(m[1]), y: Number(m[2] ?? 0) } : undefined;
};

export const timedOn = (day: number, from: number, to: number): Schedule => ({
  kind: "timed",
  startAt: atWallTime(dateOfEpochDay(day), from, ZONE),
  endAt: atWallTime(dateOfEpochDay(day), to, ZONE),
  tz: ZONE,
});
export const allDayOn = (from: number, to: number): Schedule => ({ kind: "allDay", start: isoOf(from), end: isoOf(to) });
/** The grid ghost's day (the day column holding its centre) and its start / end minute at 1 px a minute. */
export const ghostSlot = () => {
  const el = ghostEl()!;
  const g = rect(el);
  const x = g.left + g.width / 2;
  const col = [...document.querySelectorAll<HTMLElement>(".ribbon .day[data-date]")].find((d) => rect(d).left <= x && x < rect(d).right)!;
  const top = rect(col).top;
  return { day: epochDayOfIso(col.dataset.date!)!, start: Math.round(g.top - top) - SLOT_START, end: Math.round(g.bottom - top) + SLOT_END };
};
/** A schedule as comparable text (instants, dates and zone). */
export const text = (s: Schedule) =>
  s.kind === "timed" ? `timed ${s.startAt.toString()} ${s.endAt.toString()} ${s.tz}` : s.kind === "allDay" ? `allDay ${s.start} ${s.end}` : "none";
export const scheduleNow = (engine: FakeEngine, id: string) => text(scheduleOf(engine.tasks.get(id)!));

export const allDay = (id: string, from: number, to: number, over: Partial<Task> = {}) =>
  task(id, { title: id, listId: "work", scheduleKind: ScheduleKind.ALL_DAY, startDate: isoOf(from), endDate: isoOf(to), ...over });

export async function mount(
  tasks: Task[],
  init: Parameters<typeof reactiveView>[0] = {},
  o: { selection?: boolean; calendars?: ExternalCalendar[]; events?: ExternalEvent[]; night?: Partial<UserSettings>; access?: CommandContext["access"] } = {},
) {
  const engine = indexedEngine(tasks, { calendars: o.calendars, events: o.events });
  // The signed-in user's settings row with the night's fields (hide the night: the axis the calendar asks of the ribbon).
  if (o.night) engine.settings.set("s1", settings("s1", "u1", o.night));
  const view = reactiveView({ view: "week", ...init });
  const m = await mountCalendar(engine, view, o.night ? { ...o, userId: "u1" } : o);
  mounted.unmount = m.unmount;
  // `Ribbon`'s `onMount` already ran `measure()` and `firstTop()` synchronously before `render()` resolved;
  // set the vertical offset first so one `untilQuiet()` covers both the initial window growth and the scroll.
  m.el.scrollTop = 480 * (init.pxPerMin ?? 1);
  await m.untilQuiet();
  const button = (id: string) => m.el.querySelector<HTMLElement>(`[data-task-id="${id}"]`)!;
  const colW = colWOf(m.el);
  const headerBox = () => m.el.querySelector<HTMLElement>("[data-header-box]")!;
  const px = () => m.el.querySelector<HTMLElement>(".body")!.style.getPropertyValue("--px-per-min");
  return { ...m, engine, view, button, colW, headerBox, px };
}
