import { t, tk, tn } from "../../core/i18n";
import { DEFAULT_PX_PER_MIN, isValidDays, MAX_DAYS, MIN_DAYS, type CalendarViewKind } from "../../model/calendar-view";
import { setDayProgressTodayOnly, setHighlightWeekends, setNightHidden, setNightHours, setStrongerGrid } from "../../model/settings";
import type { Command, CommandContext, EffectOutcome } from "../types";
import { leaveGoal } from "./goal";
import { row } from "./settings";

// Calendar commands (M3a spec §6.6): settings of the per-device view state (`ctx.calendar`) and
// moves of the mounted calendar, so they are commands like every other setting (invariant 2). They
// are effects: no mutations, never an undo step (ADR 0011), never the store.

/** One zoom step (the pinch changes `pxPerMin` continuously; these are for the palette). */
const ZOOM_STEP = 1.25;

/**
 * R6: on the home route, with the calendar's area on screen (the calendar, or a goal page over it), and the task
 * editor not full-screen over it. The commands that move the view need only this: they close a goal page first (R12).
 */
const calendarArea = (ctx: CommandContext): boolean =>
  ctx.ui.route().name === "home" &&
  (!ctx.ui.layout().narrow || ctx.ui.layout().pane === "calendar") &&
  ctx.ui.editor()?.mode !== "full";

/** The calendar itself on screen: its area, with no goal page over it (R12: zoom and the lane act on what is seen). */
const calendarShown = (ctx: CommandContext): boolean => calendarArea(ctx) && ctx.ui.goal() === undefined;

const done = { kind: "effect" } as const;

const VIEWS: readonly CalendarViewKind[] = ["day", "week", "days"];

// The view switch (M3a spec §6.6): one command with its view, run by the switcher, the palette's
// three variants and the keys `d` / `w` / `m` (ADR 0015 folds ruling P17's three void commands back).
export const view: Command<"calendar.view"> = {
  id: "calendar.view",
  title: (ctx, a) => (a.view === "day" ? t("Day view") : a.view === "week" ? t("Week view") : tn(ctx.calendar.days, "{n} days view", "{n} days view")),
  variants: () => VIEWS.map((v) => ({ view: v })),
  keys: [
    { shortcut: "d", title: t("Day view"), args: () => ({ view: "day" }) },
    { shortcut: "w", title: t("Week view"), args: () => ({ view: "week" }) },
    { shortcut: "m", title: t("Several days view"), args: () => ({ view: "days" }) },
  ],
  when: (ctx, a) => calendarArea(ctx) && a !== undefined && VIEWS.includes(a.view),
  run: (ctx, a) => {
    leaveGoal(ctx);
    ctx.calendar.setView(a.view);
    return done;
  },
};

export const setDays: Command<"calendar.setDays"> = {
  id: "calendar.setDays",
  searchOnly: true,
  title: (_ctx, a) => tn(a.n, "{n} days view", "{n} days view"),
  // Every N but the current one: that row is `calendar.view {view: "days"}` ("3 days view" listed once).
  variants: (ctx) =>
    Array.from({ length: MAX_DAYS - MIN_DAYS + 1 }, (_, i) => ({ n: MIN_DAYS + i })).filter((v) => v.n !== ctx.calendar.days),
  when: (ctx, a) => calendarArea(ctx) && isValidDays(a.n),
  run: (ctx, a) => {
    leaveGoal(ctx);
    ctx.calendar.setDays(a.n);
    ctx.calendar.setView("days");
    return done;
  },
};

export const today: Command<"calendar.today"> = {
  id: "calendar.today",
  title: t("Go to today"),
  shortcut: "t",
  when: calendarArea,
  run: (ctx) => {
    leaveGoal(ctx);
    ctx.calendar.scrollTo({ today: true });
    return done;
  },
};

// "Go to date" (M4c A19): available everywhere, like `nav.calendar`. The route and the pane come
// first, synchronously (the picker opens over the calendar), then the picker; the chosen day is
// scrolled to (Week aligns to its week start in the calendar) and the calendar takes focus.
export const goToDate: Command<"calendar.goToDate"> = {
  id: "calendar.goToDate",
  title: t("Go to date…"),
  shortcut: "g d",
  keywords: tk("jump, day, date, calendar, month"),
  // A picked day must be a whole epoch day; nothing runs otherwise (no route or pane change either).
  when: (_ctx, a) => a === undefined || Number.isInteger(a.day),
  run: (ctx, a) => {
    leaveGoal(ctx);
    if (ctx.ui.route().name !== "home") ctx.ui.navigate({ name: "home" });
    if (ctx.ui.layout().narrow) ctx.ui.showPane("calendar");
    // A day already picked (the month label's dropdown, UX polish 4): no dialog. The calendar takes
    // focus first, so it is mounted and shown when the scroll is asked (focus no longer scrolls).
    if (a !== undefined) {
      ctx.ui.focus({ kind: "calendar" });
      ctx.calendar.scrollTo({ day: a.day });
      return done;
    }
    return {
      kind: "effect",
      done: (async (): Promise<EffectOutcome> => {
        const day = await ctx.ui.pickDate({ title: t("Go to date") });
        if (day === undefined) return { ok: false, error: "cancelled" };
        ctx.calendar.scrollTo({ day });
        ctx.ui.focus({ kind: "calendar" });
        return { ok: true };
      })(),
    };
  },
};

// A new task at the calendar's keyboard slot (M4c A20): the calendar opens a draft there and
// focuses its field; `Enter` creates it through `task.create`. The same rule as `task.new` (`c`).
export const newTask: Command<"calendar.newTask"> = {
  id: "calendar.newTask",
  input: true,
  title: t("New task in calendar"),
  shortcut: "shift+c",
  keywords: tk("create, add, schedule, slot"),
  when: (ctx) => ctx.ui.route().name === "home" && ctx.inboxId() !== undefined,
  run: (ctx) => {
    leaveGoal(ctx);
    if (ctx.ui.layout().narrow) ctx.ui.showPane("calendar");
    ctx.ui.focus({ kind: "calendarDraft" });
    return done;
  },
};

// One period = the visible days; each call is forwarded as is and the calendar accumulates quick
// presses (R8), so nothing here counts.

export const prev: Command<"calendar.prev"> = {
  id: "calendar.prev",
  title: t("Previous period"),
  shortcut: "ArrowLeft",
  // A held arrow keeps jumping (the calendar accumulates the jumps, R8).
  repeat: true,
  when: calendarArea,
  run: (ctx) => {
    leaveGoal(ctx);
    ctx.calendar.scrollTo({ by: -1 });
    return done;
  },
};

export const next: Command<"calendar.next"> = {
  id: "calendar.next",
  title: t("Next period"),
  shortcut: "ArrowRight",
  repeat: true,
  when: calendarArea,
  run: (ctx) => {
    leaveGoal(ctx);
    ctx.calendar.scrollTo({ by: 1 });
    return done;
  },
};

export const zoomIn: Command<"calendar.zoomIn"> = {
  id: "calendar.zoomIn",
  title: t("Zoom in"),
  when: calendarShown,
  run: (ctx) => {
    ctx.calendar.setPxPerMin(ctx.calendar.pxPerMin * ZOOM_STEP);
    return done;
  },
};

export const zoomOut: Command<"calendar.zoomOut"> = {
  id: "calendar.zoomOut",
  title: t("Zoom out"),
  when: calendarShown,
  run: (ctx) => {
    ctx.calendar.setPxPerMin(ctx.calendar.pxPerMin / ZOOM_STEP);
    return done;
  },
};

export const zoomReset: Command<"calendar.zoomReset"> = {
  id: "calendar.zoomReset",
  title: t("Reset zoom"),
  when: calendarShown,
  run: (ctx) => {
    ctx.calendar.setPxPerMin(DEFAULT_PX_PER_MIN);
    return done;
  },
};

export const toggleHeader: Command<"calendar.toggleHeader"> = {
  id: "calendar.toggleHeader",
  title: (ctx) => (ctx.calendar.headerExpanded ? t("Collapse all-day lane") : t("Expand all-day lane")),
  when: calendarShown,
  run: (ctx) => {
    ctx.calendar.toggleHeader();
    return done;
  },
};

// The date cells' day progress rings (UX polish 2026-11-19): on by default, a per-device display choice.
export const toggleDayProgress: Command<"calendar.toggleDayProgress"> = {
  id: "calendar.toggleDayProgress",
  title: (ctx) => (ctx.calendar.dayProgress ? t("Hide day progress") : t("Show day progress")),
  keywords: tk("ring, progress, done, day, gamification, celebrate"),
  run: (ctx) => {
    ctx.calendar.toggleDayProgress();
    return done;
  },
};

// How a sideways scroll ends (owner 2026-12-22): on a whole day, or where it stops. A per-device choice: it is about the
// trackpad under the hand.
export const toggleFreeScroll: Command<"calendar.toggleFreeScroll"> = {
  id: "calendar.toggleFreeScroll",
  title: (ctx) => (ctx.calendar.freeScroll ? t("Stop calendar scroll on whole days") : t("Scroll calendar freely")),
  keywords: tk("scroll, snap, swipe, trackpad, free, day"),
  run: (ctx) => {
    ctx.calendar.toggleFreeScroll();
    return done;
  },
};

// UX polish 3: the day progress ring on every day with tasks (the default) or on today only, other days showing just a
// closed day's check; a synced preference (`day_progress_today_only`), so a data command with `undo: false` as
// `toggleWeekends` below; both choices are offered (the current one does nothing), while the rings are shown and the
// settings row has arrived.
export const dayProgressDays: Command<"calendar.dayProgressDays"> = {
  id: "calendar.dayProgressDays",
  searchOnly: true,
  title: (_ctx, a) => (a === undefined || typeof a.todayOnly !== "boolean" ? t("Day progress") : a.todayOnly ? t("Day progress: today only") : t("Day progress: every day")),
  variants: () => [{ todayOnly: false }, { todayOnly: true }],
  when: (ctx, a) => typeof a.todayOnly === "boolean" && ctx.calendar.dayProgress && row(ctx) !== undefined,
  run(ctx, a) {
    const m = setDayProgressTodayOnly(row(ctx)!, a.todayOnly);
    return m === null ? null : { kind: "data", mutations: [m], undo: false };
  },
};

// Saturday and Sunday's shading (UX polish 2): off by default, a synced preference (`highlight_weekends`),
// so unlike the view commands above a data command (`undo: false`, ADR 0011), unavailable until the
// settings row has arrived.
export const toggleWeekends: Command<"calendar.toggleWeekends"> = {
  id: "calendar.toggleWeekends",
  searchOnly: true,
  title: (ctx) => (row(ctx)?.highlightWeekends ? t("Stop highlighting weekends") : t("Highlight weekends")),
  keywords: tk("weekend, saturday, sunday, shade, calendar"),
  when: (ctx) => row(ctx) !== undefined,
  run(ctx) {
    const s = row(ctx)!;
    const m = setHighlightWeekends(s, !s.highlightWeekends);
    return m === null ? null : { kind: "data", mutations: [m], undo: false };
  },
};

// The grid's strength (owner 2026-12-20): the quiet lines are the default, a synced preference (`stronger_grid`) draws
// them clearly; a data command like `toggleWeekends` (`undo: false`, ADR 0011), unavailable until the row has arrived.
export const toggleStrongerGrid: Command<"calendar.toggleStrongerGrid"> = {
  id: "calendar.toggleStrongerGrid",
  title: (ctx) => (row(ctx)?.strongerGrid ? t("Show grid lines quietly") : t("Show grid lines more clearly")),
  keywords: tk("grid, lines, stronger, contrast, hour, separator, calendar"),
  when: (ctx) => row(ctx) !== undefined,
  run(ctx) {
    const s = row(ctx)!;
    const m = setStrongerGrid(s, !s.strongerGrid);
    return m === null ? null : { kind: "data", mutations: [m], undo: false };
  },
};

// Hide the night (spec 2026-11-30): a synced switch (`night_hidden`) and range, so data commands with `undo: false` as
// `toggleWeekends`. `nightHours` with a range writes both ends in one mutation (the handles and Settings run it; an
// invalid range, `validNight`, runs nothing); from `⌘K` without one it opens Settings → Calendar, where the fields are
// (the demo has no settings screen, so it is not offered there).
export const toggleNight: Command<"calendar.toggleNight"> = {
  id: "calendar.toggleNight",
  title: (ctx) => (row(ctx)?.nightHidden ? t("Show night hours") : t("Hide night hours")),
  keywords: tk("sleep, night, hours, hide, collapse"),
  when: (ctx) => row(ctx) !== undefined,
  run(ctx) {
    const s = row(ctx)!;
    const m = setNightHidden(s, !s.nightHidden);
    return m === null ? null : { kind: "data", mutations: [m], undo: false };
  },
};

export const nightHours: Command<"calendar.nightHours"> = {
  id: "calendar.nightHours",
  title: t("Set night hours…"),
  keywords: tk("sleep, night, hours, range, calendar"),
  when: (ctx, a) => (a === undefined ? !ctx.demo : row(ctx) !== undefined),
  run(ctx, a) {
    if (a === undefined) {
      ctx.ui.navigate({ name: "settings", section: "calendar" });
      return done;
    }
    const m = setNightHours(row(ctx)!, a.start, a.end);
    return m === null ? null : { kind: "data", mutations: [m], undo: false };
  },
};

// Expand or collapse the hidden night on this device (a view state, not a preference): offered only while the night is hidden.
export const toggleNightOpen: Command<"calendar.toggleNightOpen"> = {
  id: "calendar.toggleNightOpen",
  title: (ctx) => (ctx.calendar.nightOpen ? t("Collapse night") : t("Expand night")),
  keywords: tk("sleep, night, hours, expand, collapse"),
  when: (ctx) => row(ctx)?.nightHidden === true,
  run: (ctx) => {
    ctx.calendar.setNightOpen(!ctx.calendar.nightOpen);
    return done;
  },
};

export const setHeaderLanes: Command<"calendar.setHeaderLanes"> = {
  id: "calendar.setHeaderLanes",
  title: t("Set all-day lane height"),
  // Refuses a call without arguments: the palette offers a command without `variants` when it is
  // available with none (spec M4a §4.1; guarded in defs.test.ts).
  when: (ctx, a) => a !== undefined && calendarShown(ctx),
  run: (ctx, a) => {
    ctx.calendar.setHeaderLanes(a.n);
    return done;
  },
};
