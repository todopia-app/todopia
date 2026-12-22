import { sameSchedule } from "../../model/schedule";
import { clampHeaderLanes } from "../../model/calendar-view";
import type { GridPoint, Point, Press } from "../../model/calendar-gesture";
import type { RibbonPoint } from "./Ribbon.svelte";
import { HEADER_PAD, LANE_PX } from "./calendar-state.svelte";
import type { BorderSession, GhostState, PressedItem, Shown } from "./gesture-types";

// What a pointer on the calendar means: the press under it, the point it is at, and whether two of them differ. Pure of the
// gesture's state (`gestures.svelte.ts`).

/**
 * A press that starts in one of these never starts a gesture: their own click wins (the checkbox,
 * the corner's toggle; ruling R3).
 */
export const NO_GESTURE_SELECTOR = "input, label, [role=checkbox], button[data-no-gesture]";

/** The geometry as ghosts keep it: `was` itself while nothing in it changed, so a ghost glides only within one. */
export function keptGeo(was: GhostState["geo"] | undefined, g: GhostState["geo"]): GhostState["geo"] {
  if (was && was.origin === g.origin && was.colW === g.colW && was.pxPerMin === g.pxPerMin && was.axis === g.axis) return was;
  return { origin: g.origin, colW: g.colW, pxPerMin: g.pxPerMin, axis: g.axis };
}

/** The floating row copy's width (px): a sidebar row's, about. */
export const FLOAT_W = 280;

export const samePoint = (a: Point, b: Point): boolean =>
  a.area === b.area && a.day === b.day && (a.area === "header" ? a.y === (b as typeof a).y : a.minute === (b as GridPoint).minute);

export type Place = Extract<Shown, { kind: "change" }>["place"];
export const samePlace = (a: Place, b: Place): boolean =>
  a === b ||
  (a !== undefined &&
    b !== undefined &&
    a.day === b.day &&
    a.after === b.after &&
    a.y === b.y &&
    a.shifts.length === b.shifts.length &&
    a.shifts.every((s, i) => s.key === b.shifts[i]!.key && s.dy === b.shifts[i]!.dy));

export const sameShown = (a: Shown, b: Shown): boolean =>
  a.kind === b.kind &&
  (a.kind === "draft" || (a.id === (b as typeof a).id && samePlace(a.place, (b as typeof a).place))) &&
  sameSchedule(a.schedule, b.schedule);

/**
 * The lanes a border drag shows with the pointer at `y`: whole lanes from the starting height
 * (clamped to 1–`maxLanes`), or undefined while that is the starting count (the drop then does nothing).
 */
export function lanesAt(b: BorderSession, y: number): number | undefined {
  const start = Math.round((b.startPx - HEADER_PAD) / LANE_PX);
  const lanes = Math.min(Math.max(b.maxLanes, start), clampHeaderLanes(Math.round(start + (y - b.downY) / LANE_PX)));
  return lanes === start ? undefined : lanes;
}

/** A ribbon point as a grid point: the header is minute 0 of its day; `outside` is its nearest grid point (ruling T4-1). */
export const gridOf = (p: RibbonPoint): GridPoint =>
  p.area === "header" ? { area: "grid", day: p.day, minute: 0 } : { area: "grid", day: p.day, minute: p.minute };

/**
 * The pointer as `propose` takes it for this press. A slot create and a card's top / bottom
 * resize stay in the grid: over the header the pointer is minute 0 of that day (ruling T2-4,
 * clamped at 00:00). A card or bar body keeps the header (that is how the kind changes).
 */
export function pointFor(press: Press, p: RibbonPoint): Point {
  const gridOnly = press.kind === "slot" || (press.kind === "card" && press.part !== "body");
  if (p.area === "header" && !gridOnly) return { area: "header", day: p.day };
  return gridOf(p);
}

/** The calendar item a card or bar press is on: `data-key` on its root, `data-occurrence` on its button. */
export function itemAt(target: Element): PressedItem | undefined {
  const root = target.closest<HTMLElement>("[data-task-item]");
  const button = root?.querySelector<HTMLElement>("[data-task-id]");
  const key = root?.dataset.key;
  if (!button || key === undefined) return undefined;
  const occ = button.dataset.occurrence;
  return { key, occ, virtual: key !== button.dataset.taskId };
}

/** Where a press grabbed its card or bar, as the floating row copy keeps it (inside the copy's width, near its top). */
export function grabOf(target: Element, e: PointerEvent): { dx: number; dy: number } {
  const r = target.closest("[data-task-item]")?.getBoundingClientRect();
  const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);
  return r ? { dx: clamp(e.clientX - r.left, 12, FLOAT_W - 12), dy: clamp(e.clientY - r.top, 8, 20) } : { dx: 12, dy: 12 };
}

/** A press on a collapsed night's strip (an empty slot whose point is on it, `nightPiece`). */
export const onStrip = (p: Press): p is Extract<Press, { kind: "slot" }> => p.kind === "slot" && p.at.nightPiece !== undefined;

/** The press under a `pointerdown` target at ribbon point `p`, or undefined when nothing there is a gesture source. */
export function pressAt(target: Element, p: RibbonPoint): Press | undefined {
  const item = target.closest("[data-task-item]");
  if (item) {
    // The checkbox's surroundings belong to the card, not to the slot under it.
    const id = target.closest<HTMLElement>("[data-task-id]")?.dataset.taskId;
    if (!id) return undefined;
    const part = target.closest<HTMLElement>("[data-part]")?.dataset.part;
    if (item.closest("[data-header-box]")) {
      return { kind: "bar", id, part: part === "start" || part === "end" ? part : "body", at: { area: "header", day: p.day } };
    }
    return { kind: "card", id, part: part === "top" || part === "bottom" ? part : "body", at: gridOf(p) };
  }
  if (target.closest("[data-header-box]")) return { kind: "headerCell", at: { area: "header", day: p.day } };
  if (p.area === "grid" && target.closest("[data-date]")) return { kind: "slot", at: p };
  return undefined;
}
