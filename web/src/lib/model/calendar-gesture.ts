import type { Task } from "../core/pb/todopia/sync/v1/entities_pb";
import { atWallTime, dateOfEpochDay, epochDayOf, epochDayOfIso, isoDate, type Instant } from "../core/time";
import { makeRoom } from "./make-room";
import { GRID_MIN, offsetSchedule, sameSchedule, scheduleOf, validSchedule, wallOf, type Schedule, type Timed } from "./schedule";
import { hiddenWhole, isIdentity, pieceOf, type TimeAxis } from "./time-axis";

// The calendar's meaning of a gesture (M3b spec §4.1), pure: the DOM layer converts the pointer
// to ribbon coordinates (an epoch day and a fractional wall-clock minute of the device zone) and
// asks `propose` what the press would do there. Grid arithmetic is in wall minutes; instants are
// made only at the end with `atWallTime`, so a DST day keeps the wall times the user dropped on
// (a time in the spring-forward gap resolves with "compatible"). 24:00 is minute 0 of the next day.

/** The grid step with snap on (the nearest 15 minutes). */
export const SNAP_MIN = GRID_MIN;
/** The shortest created or resized duration with snap on. */
export const MIN_GESTURE_MIN = 15;
/** The shortest one with snap off (⌘ / Ctrl held mid-drag: a one-minute step, ADR 0025). */
export const MIN_FREE_MIN = 5;

const END_OF_DAY = 1440;

/**
 * In the grid: the pointer's day and its fractional minute of the day on the device's wall clock;
 * `nightPiece` is set while the pointer is on a collapsed night's strip (the minute is then the
 * strip's proportional one, `model/time-axis` `minuteAt`).
 */
export type GridPoint = { area: "grid"; day: number; minute: number; nightPiece?: number };
/**
 * In the header (the all-day lanes): the day, and for a bar's move the pointer's `y` in px from the
 * lanes' visible top (header order, spec 2026-11-18 §5.6).
 */
export type HeaderPoint = { area: "header"; day: number; y?: number };

/** A header bar as a column shows it (px from the lanes' visible top): the drop places of a start group. `key` is its item key. */
export interface HeaderRow {
  key: string;
  task: string;
  top: number;
  bottom: number;
}

/**
 * Where a task dropped on the header stands in the start group of `day` (ADR 0021): directly below the
 * bar of task `after` (`null`: the top). `y` is the top of the lane it takes (px from the lanes' visible
 * top: the ghost's), `shifts` the group's bars that move to make room meanwhile (item key, px down).
 */
export interface Place {
  day: number;
  after: string | null;
  y: number;
  shifts: readonly { key: string; dy: number }[];
}
export type Point = GridPoint | HeaderPoint;

export type Press =
  | { kind: "slot"; at: GridPoint }
  | { kind: "headerCell"; at: HeaderPoint }
  | { kind: "card"; id: string; part: "body" | "top" | "bottom"; at: GridPoint }
  | { kind: "bar"; id: string; part: "body" | "start" | "end"; at: HeaderPoint }
  | { kind: "sidebar"; id: string }
  /** The open draft's body (its `schedule`, UI state, not a task): a move of the draft itself. */
  | { kind: "draft"; schedule: Schedule; at: Point };

export type Proposal =
  /** A create: shown as the dashed ghost. */
  | { kind: "draft"; schedule: Schedule }
  /**
   * A move, resize or drop of task `id`. `place` (a bar moved inside the header, ADR 0021): it stands
   * directly below the bar of task `after` (`null`: the top) in the start group of `day`; `y` is that
   * gap's px from the lanes' visible top (the ghost's line). With a `place` the schedule may be the
   * current one (a reorder in place).
   */
  | { kind: "change"; id: string; schedule: Schedule; place?: Place }
  /** Nothing would change, or it is not allowed. */
  | { kind: "none" };

export interface GestureCtx {
  /** The 15-minute step; off (⌘ / Ctrl held mid-drag, ADR 0025) is a one-minute step. */
  snap: boolean;
  /**
   * A ⌥-drag's copy (duplicate tasks spec §6.2, ADR 0025): a move's proposal equal to the current schedule
   * is a change (a copy in place), a header place keeps the source among the rows (a copy may land right
   * below it; nothing is lifted), and a group keeps its unchanged members (an offset of 0 copies in place).
   */
  copy?: boolean;
  /** The device zone: the wall clock the grid shows and the `tz` a timed proposal is written with. */
  zone: string;
  defaultDurationMin: number;
  /** The press ended without a drag. */
  click: boolean;
  /**
   * The bars of the start group of `startDay` that column `column` shows, top to bottom (the moved bar
   * included when it is one of them). Absent: a bar's move has no place (today's move).
   */
  headerRows?: (startDay: number, column: number) => readonly HeaderRow[];
  /** The top of the first lane below the bars of earlier start groups in `column` (an empty group's place); default 0. */
  headerFloor?: (startDay: number, column: number) => number;
  /**
   * The time axis the grid shows ("Hide the night", spec 2026-11-30 §5). While it is collapsed no proposed
   * slot lies wholly inside a hidden piece (`keepOutOfNight`); absent, the identity: every proposal as before.
   */
  axis?: TimeAxis;
  /**
   * The pointer's last minute outside the collapsed strips: the side of a piece it came from (`keepOutOfNight`'s
   * `from`, the nearer side to it). Absent: the side nearer the slot (a resize's or draw's moving edge).
   */
  nightFrom?: number;
}

const NONE: Proposal = { kind: "none" };

/** A slot's two wall minutes of its day. */
export type Slot = { startMin: number; endMin: number };

/** What a slot too long to leave a night keeps out of it, beside the strip (`keepOutOfNight`): one grid step. */
const MIN_SHOWN = GRID_MIN;

/**
 * A slot kept out of a collapsed night (spec 2026-11-30 §5: no guessed minutes, no vanishing drops), applied after
 * the gesture's own proposal. Without `fixed` (a move, a drop): a slot wholly inside a piece is pushed to the side it
 * came `from` — below: its start to the piece's end; above: its end to the piece's start — keeping its length (the
 * other side when the day has no room there; a slot too long for either, next to the piece with `MIN_SHOWN` of it out
 * of the night, on the side it came from when the day has room there); one that only crosses an edge, or spans the
 * piece, is kept. With
 * `fixed` (a resize, a draw: that edge stays): the moving edge, strictly inside a piece, stops at the strip's edge it
 * came from. `null` when no slot fits (the result would still be wholly hidden): nothing is proposed. The identity and
 * an open night change nothing.
 */
export function keepOutOfNight(axis: TimeAxis, startMin: number, endMin: number, from: "above" | "below", fixed?: "start" | "end"): Slot | null {
  const slot = { startMin, endMin };
  if (isIdentity(axis)) return slot;
  const visible = (s: Slot) => s.startMin >= 0 && s.endMin <= END_OF_DAY && s.endMin > s.startMin && hiddenWhole(axis, s.startMin, s.endMin) === null;
  if (fixed === undefined) {
    const i = hiddenWhole(axis, startMin, endMin);
    if (i === null) return slot;
    const p = axis.pieces[i]!;
    const length = endMin - startMin;
    const below = { startMin: p.to, endMin: p.to + length };
    const above = { startMin: p.from - length, endMin: p.from };
    // Too long for the day on either side (a long card, a long night): across the edge, `MIN_SHOWN` of it out.
    const belowEdge = { startMin: p.to + MIN_SHOWN - length, endMin: p.to + MIN_SHOWN };
    const aboveEdge = { startMin: p.from - MIN_SHOWN, endMin: p.from - MIN_SHOWN + length };
    const order = from === "below" ? [below, above, belowEdge, aboveEdge] : [above, below, aboveEdge, belowEdge];
    return order.find(visible) ?? null;
  }
  const moving = fixed === "start" ? endMin : startMin;
  const i = pieceOf(axis, moving);
  const p = i === null ? undefined : axis.pieces[i]!;
  let next = slot;
  if (p && moving > p.from) {
    const edge = from === "above" ? p.from : p.to;
    next = fixed === "start" ? { startMin, endMin: edge } : { startMin: edge, endMin };
  }
  return visible(next) ? next : null;
}

/**
 * `keepOutOfNight` on the context's axis, its `from` the side of the piece concerned (the one the slot lies wholly in,
 * or the moving edge's) the pointer came from (`c.nightFrom`), else the slot's (the moving edge's) nearer side.
 * `undefined`: the slot as it is (an absent, identity or open axis allocates nothing); `null`: no slot.
 */
function keep(c: GestureCtx, startMin: number, endMin: number, fixed?: "start" | "end"): Slot | null | undefined {
  const axis = c.axis;
  if (axis === undefined || isIdentity(axis)) return undefined;
  const moving = fixed === undefined ? undefined : fixed === "start" ? endMin : startMin;
  const i = moving === undefined ? hiddenWhole(axis, startMin, endMin) : pieceOf(axis, moving);
  if (i === null) return fixed === undefined ? undefined : keepOutOfNight(axis, startMin, endMin, "above", fixed);
  const p = axis.pieces[i]!;
  const ref = c.nightFrom ?? moving ?? (startMin + endMin) / 2;
  return keepOutOfNight(axis, startMin, endMin, ref * 2 < p.from + p.to ? "above" : "below", fixed);
}

/** The nearest multiple of 15 minutes (a whole minute with snap off) in the given direction. */
export function snapMinute(m: number, snap: boolean, dir: "floor" | "ceil" | "round"): number {
  const step = snap ? SNAP_MIN : 1;
  return Math[dir](m / step) * step;
}

const minDuration = (c: GestureCtx): number => (c.snap ? MIN_GESTURE_MIN : MIN_FREE_MIN);
const clamp = (n: number, lo: number, hi: number): number => Math.min(Math.max(n, lo), hi);
const at = (day: number, minute: number, zone: string): Instant => atWallTime(dateOfEpochDay(day), minute, zone);
const isoOf = (day: number): string => isoDate(dateOfEpochDay(day));

/**
 * A timed span inside local `day` from its two ends, `keep` naming the end that must not move.
 * A wall time in a spring-forward gap resolves forward and can swallow the span, so the minimum
 * duration applies after the resolution: the end moves (or the start, when the end is kept),
 * then everything is held within the day (00:00 to the 24:00 instant, the start shifting back).
 */
function fitSpan(startAt: Instant, endAt: Instant, day: number, c: GestureCtx, keep: "start" | "end" | "none"): Timed {
  const minutes = minDuration(c);
  const dayStart = at(day, 0, c.zone);
  const dayEnd = at(day, END_OF_DAY, c.zone);
  if (keep === "end") {
    const latest = endAt.subtract({ minutes });
    if (startAt.epochMilliseconds > latest.epochMilliseconds) startAt = latest.epochMilliseconds < dayStart.epochMilliseconds ? dayStart : latest;
  } else {
    const earliest = startAt.add({ minutes });
    if (endAt.epochMilliseconds < earliest.epochMilliseconds) endAt = earliest;
    if (endAt.epochMilliseconds > dayEnd.epochMilliseconds) {
      endAt = dayEnd;
      const latest = dayEnd.subtract({ minutes });
      if (keep === "none" && startAt.epochMilliseconds > latest.epochMilliseconds) startAt = latest.epochMilliseconds < dayStart.epochMilliseconds ? dayStart : latest;
    }
  }
  return { kind: "timed", startAt, endAt, tz: c.zone };
}

const timedOn = (day: number, from: number, to: number, c: GestureCtx): Schedule =>
  fitSpan(at(day, from, c.zone), at(day, to, c.zone), day, c, "none");
const allDayOn = (from: number, to: number): Schedule => ({ kind: "allDay", start: isoOf(from), end: isoOf(to) });

/** `[from, from + duration]` clamped to the day: shifted earlier when it would pass 24:00. */
function slotAt(minute: number, durationMin: number, c: GestureCtx): [number, number] {
  const duration = Math.min(Math.max(durationMin, minDuration(c)), END_OF_DAY);
  const from = clamp(snapMinute(minute, c.snap, "floor"), 0, END_OF_DAY - duration);
  return [from, from + duration];
}

/** The same schedule apart from the zone it is written in: nothing for the gesture to write. */
function unchanged(current: Schedule, next: Schedule): boolean {
  return next.kind === "timed" && current.kind === "timed" ? sameSchedule(current, { ...next, tz: current.tz }) : sameSchedule(current, next);
}

function draft(s: Schedule): Proposal {
  return validSchedule(s) ? { kind: "draft", schedule: s } : NONE;
}

/** `copy`: the current schedule is a change too (a copy lands there). */
function change(id: string, current: Schedule, next: Schedule, copy?: boolean): Proposal {
  return validSchedule(next) && (copy || !unchanged(current, next)) ? { kind: "change", id, schedule: next } : NONE;
}

/** The days and wall minutes of a timed schedule that stays inside one local day, else `null` (that is a bar). */
function cardOf(s: Schedule, zone: string) {
  if (s.kind !== "timed") return null;
  const w = wallOf(s, zone);
  const day = epochDayOf(w.startDay);
  return epochDayOf(w.endDay) === day ? { s, day, startMinute: w.startMinute, endMinute: w.endMinute } : null;
}

function createInGrid(press: Extract<Press, { kind: "slot" }>, pointer: Point, c: GestureCtx): Proposal {
  const day = press.at.day;
  if (c.click) {
    const [from, to] = slotAt(press.at.minute, c.defaultDurationMin, c);
    const k = keep(c, from, to);
    return k === null ? NONE : draft(timedOn(day, k?.startMin ?? from, k?.endMin ?? to, c));
  }
  const other = pointer.area === "grid" ? pointer.minute : press.at.minute;
  const a = clamp(Math.min(press.at.minute, other), 0, END_OF_DAY);
  const b = clamp(Math.max(press.at.minute, other), 0, END_OF_DAY);
  let from = snapMinute(a, c.snap, "floor");
  let to = snapMinute(b, c.snap, "ceil");
  if (to - from < minDuration(c)) {
    to = from + minDuration(c);
    if (to > END_OF_DAY) {
      to = END_OF_DAY;
      from = to - minDuration(c);
    }
  }
  // The press is the fixed edge; the pointer's the moving one.
  const k = keep(c, from, to, other >= press.at.minute ? "start" : "end");
  if (k === null || (k && k.endMin - k.startMin < minDuration(c))) return NONE;
  return draft(timedOn(day, k?.startMin ?? from, k?.endMin ?? to, c));
}

function createInHeader(press: Extract<Press, { kind: "headerCell" }>, pointer: Point): Proposal {
  const [from, to] = press.at.day <= pointer.day ? [press.at.day, pointer.day] : [pointer.day, press.at.day];
  return draft(allDayOn(from, to));
}

/** A create's press: a slot drawn in the grid or days in the header. */
export type CreatePress = Extract<Press, { kind: "slot" | "headerCell" }>;

/** Where a point puts a task that has no grab offset (a bar or a sidebar row): the header's day, or the slot under the pointer. */
function dropAt(id: string, current: Schedule, pointer: Point, c: GestureCtx): Proposal {
  if (pointer.area === "header") return intoHeader(id, current, pointer, c);
  const [from, to] = slotAt(pointer.minute, c.defaultDurationMin, c);
  const k = keep(c, from, to);
  return k === null ? NONE : change(id, current, timedOn(pointer.day, k?.startMin ?? from, k?.endMin ?? to, c), c.copy);
}

/** A card's timed schedule `card` grabbed at `grab` (its minute) moved to the grid point `pointer`: the same duration, held within the day (and out of a collapsed night: `null` when it cannot be). */
function cardMoved(card: NonNullable<ReturnType<typeof cardOf>>, grab: number, pointer: GridPoint, c: GestureCtx): Schedule | null {
  const duration = card.endMinute - card.startMinute;
  const offset = grab - card.startMinute;
  const from = clamp(snapMinute(pointer.minute - offset, c.snap, "round"), 0, END_OF_DAY - duration);
  const k = keep(c, from, from + duration);
  return k === null ? null : timedOn(pointer.day, k?.startMin ?? from, k?.endMin ?? from + duration, c);
}

function moveCard(press: Extract<Press, { kind: "card" }>, task: Task, pointer: Point, c: GestureCtx): Proposal {
  const current = scheduleOf(task);
  const card = cardOf(current, c.zone);
  if (!card) return NONE;
  if (pointer.area === "header") return intoHeader(press.id, current, pointer, c);
  const next = cardMoved(card, press.at.minute, pointer, c);
  return next ? change(press.id, current, next, c.copy) : NONE;
}

function resizeCard(press: Extract<Press, { kind: "card" }>, task: Task, pointer: Point, c: GestureCtx): Proposal {
  const current = scheduleOf(task);
  const card = cardOf(current, c.zone);
  if (!card || pointer.area !== "grid") return NONE;
  const min = minDuration(c);
  const edge = snapMinute(pointer.minute, c.snap, "round");
  // The edge that stays keeps its instant; only the moved one is made from a wall time.
  if (press.part === "top") {
    // A card already shorter than the minimum (made with snap off) can still lose its top down to 00:00.
    const start = clamp(edge, 0, Math.max(0, card.endMinute - min));
    const k = keep(c, start, card.endMinute, "end");
    return k === null ? NONE : change(press.id, current, fitSpan(at(card.day, k?.startMin ?? start, c.zone), card.s.endAt, card.day, c, "end"));
  }
  const end = clamp(edge, card.startMinute + min, END_OF_DAY);
  const k = keep(c, card.startMinute, end, "start");
  return k === null ? NONE : change(press.id, current, fitSpan(card.s.startAt, at(card.day, k?.endMin ?? end, c.zone), card.day, c, "start"));
}

/** A timed schedule from the days and wall minutes of its two ends (an end minute of 1440 is the next midnight). */
function timedWall(startDay: number, startMinute: number, endDay: number, endMinute: number, zone: string): Timed {
  return { kind: "timed", startAt: at(startDay, startMinute, zone), endAt: at(endDay, endMinute, zone), tz: zone };
}

/** The epoch days of an all-day schedule's two ends; `null` when a stored date is not a real one. */
function allDayRange(s: Extract<Schedule, { kind: "allDay" }>): [number, number] | null {
  const start = epochDayOfIso(s.start);
  const end = epochDayOfIso(s.end);
  return start === undefined || end === undefined ? null : [start, end];
}

/** A bar's schedule shifted by `shift` days (an all-day one by its dates, a timed one by its wall clock), with its new start day; `null` when a stored date is not a real one. */
function barMoved(current: Exclude<Schedule, { kind: "none" }>, shift: number, c: GestureCtx): { next: Schedule; startDay: number } | null {
  if (current.kind === "allDay") {
    const days = allDayRange(current);
    if (!days) return null;
    return { next: allDayOn(days[0] + shift, days[1] + shift), startDay: days[0] + shift };
  }
  const w = wallOf(current, c.zone);
  const startDay = epochDayOf(w.startDay) + shift;
  return { next: timedWall(startDay, w.startMinute, epochDayOf(w.endDay) + shift, w.endMinute, c.zone), startDay };
}

function moveBar(press: Extract<Press, { kind: "bar" }>, task: Task, pointer: Point, c: GestureCtx): Proposal {
  const current = scheduleOf(task);
  if (current.kind === "none") return NONE;
  if (pointer.area === "grid") return dropAt(press.id, current, pointer, c);
  const shifted = barMoved(current, pointer.day - press.at.day, c);
  if (!shifted) return NONE;
  const { next, startDay } = shifted;
  const moved = change(press.id, current, next, c.copy);
  if (pointer.y === undefined || c.headerRows === undefined) return moved;
  const floor = c.headerFloor?.(startDay, pointer.day) ?? 0;
  return placed(press.id, moved, unchanged(current, next) ? current : undefined, startDay, c.headerRows(startDay, pointer.day), pointer.y, floor, c.copy);
}

/**
 * A move into the header with its place in the start group of `day` (spec 2026-11-18 §5.6, ADR 0021):
 * the gap between two of the group's other bars (`rows` without `id`) whose line is nearest `y` (a
 * pointer over an earlier group's bar is above them all: the top). The ghost takes the lane the bar will
 * stand in and the group's other bars shift to make room: the group's lanes in this column are reused in
 * the new order, plus one lane below them (or, for an empty group, at `floor`) when the bar joins it.
 * `stays`: the current schedule when the move leaves it as it is — then a reorder, the bar's own gap
 * included (a drop there writes nothing); an invalid move stays `none`. `copy`: the source stays a row
 * (`after` may be itself) and is not lifted; the group makes room for one more lane.
 */
function placed(id: string, moved: Proposal, stays: Schedule | undefined, day: number, rows: readonly HeaderRow[], y: number, floor: number, copy?: boolean): Proposal {
  const others = copy ? rows : rows.filter((r) => r.task !== id);
  const k = others.filter((r) => (r.top + r.bottom) / 2 < y).length;
  const next = rows.length > 0 ? rows[rows.length - 1]!.bottom : floor;
  const room = makeRoom(
    rows.map((r) => r.top),
    (i) => !copy && rows[i]!.task === id,
    k,
    next,
  );
  const shifts = rows.flatMap((r, i) => {
    const to = room.to[i];
    return to === undefined || to === r.top ? [] : [{ key: r.key, dy: to - r.top }];
  });
  const place: Place = { day, after: k === 0 ? null : others[k - 1]!.task, y: room.gap!, shifts };
  if (moved.kind === "change") return { ...moved, place };
  if (stays === undefined || !rows.some((r) => r.task === id)) return NONE;
  return { kind: "change", id, schedule: stays, place };
}

/** A proposal that puts task `id` in the header on the pointer's day, with its place there when the pointer has a `y`. */
function intoHeader(id: string, current: Schedule, pointer: HeaderPoint, c: GestureCtx): Proposal {
  const next = allDayOn(pointer.day, pointer.day);
  const moved = change(id, current, next, c.copy);
  if (pointer.y === undefined || c.headerRows === undefined) return moved;
  const stays = unchanged(current, next) ? current : undefined;
  return placed(id, moved, stays, pointer.day, c.headerRows(pointer.day, pointer.day), pointer.y, c.headerFloor?.(pointer.day, pointer.day) ?? 0, c.copy);
}

/**
 * The draft's body moved (its schedule is UI state: no task, no header place, and its own place is a
 * draft too): a card keeps its duration in the grid and becomes a one-day all-day bar in the header; a
 * bar shifts by days in the header and takes the default duration at the slot in the grid, as a task's.
 */
function moveDraft(press: Extract<Press, { kind: "draft" }>, pointer: Point, c: GestureCtx): Proposal {
  const current = press.schedule;
  if (current.kind === "none") return NONE;
  const card = cardOf(current, c.zone);
  if (pointer.area === "header") {
    if (card) return draft(allDayOn(pointer.day, pointer.day));
    const shifted = barMoved(current, pointer.day - press.at.day, c);
    return shifted ? draft(shifted.next) : NONE;
  }
  if (card && press.at.area === "grid") {
    const next = cardMoved(card, press.at.minute, pointer, c);
    return next ? draft(next) : NONE;
  }
  const [from, to] = slotAt(pointer.minute, c.defaultDurationMin, c);
  const k = keep(c, from, to);
  return k === null ? NONE : draft(timedOn(pointer.day, k?.startMin ?? from, k?.endMin ?? to, c));
}

function resizeBar(press: Extract<Press, { kind: "bar" }>, task: Task, pointer: Point, c: GestureCtx): Proposal {
  const current = scheduleOf(task);
  if (current.kind === "none") return NONE;
  if (current.kind === "allDay") {
    const days = allDayRange(current);
    if (!days) return NONE;
    const [start, end] = days;
    return change(press.id, current, press.part === "start" ? allDayOn(Math.min(pointer.day, end), end) : allDayOn(start, Math.max(pointer.day, start)));
  }
  const w = wallOf(current, c.zone);
  const startDay = epochDayOf(w.startDay);
  const endDay = epochDayOf(w.endDay);
  // A timed bar keeps crossing midnight: its end day stays at least a day after its start day.
  const next =
    press.part === "start"
      ? timedWall(Math.min(pointer.day, endDay - 1), w.startMinute, endDay, w.endMinute, c.zone)
      : timedWall(startDay, w.startMinute, Math.max(pointer.day, startDay + 1), w.endMinute, c.zone);
  return change(press.id, current, next);
}

/**
 * The press as its drag's first movement (`dx`, `dy`, px from the press) makes it: a resize zone
 * dragged across its own axis is a move — a card's top or bottom zone dragged sideways, a bar's
 * start or end zone dragged up or down. A resize that way could change nothing (a card resizes in
 * time only, a bar across days only), and a quick grab often lands in a 6 px zone. A tie stays a
 * resize. Every other press is returned as it is.
 */
export function directed(press: Press, dx: number, dy: number): Press {
  if (press.kind === "card" && press.part !== "body" && Math.abs(dx) > Math.abs(dy)) return { ...press, part: "body" };
  if (press.kind === "bar" && press.part !== "body" && Math.abs(dy) > Math.abs(dx)) return { ...press, part: "body" };
  return press;
}

/**
 * What the press would do with the pointer where it is: a create or a move of the draft (`draft`), a move, resize or
 * drop of a task (`change`), or `none` (the same schedule, an invalid one, a task that is gone).
 * A written timed schedule carries the device zone as `tz`. `click` marks a press that never became
 * a drag.
 */
export function propose(press: Press, task: Task | undefined, pointer: Point, c: GestureCtx): Proposal {
  switch (press.kind) {
    case "slot":
      return createInGrid(press, pointer, c);
    case "headerCell":
      return createInHeader(press, pointer);
    case "draft":
      return moveDraft(press, pointer, c);
  }
  if (!task || task.deletedAt || task.id !== press.id) return NONE;
  switch (press.kind) {
    case "card":
      return press.part === "body" ? moveCard(press, task, pointer, c) : resizeCard(press, task, pointer, c);
    case "bar":
      return press.part === "body" ? moveBar(press, task, pointer, c) : resizeBar(press, task, pointer, c);
    case "sidebar":
      return dropAt(press.id, scheduleOf(task), pointer, c);
  }
}

/** A scheduled member of a selected set in a group drag (multi-selection §6.1): its item key, its task, a due-mode series' occurrence, its schedule (the occurrence's own). */
export interface GroupMember {
  key: string;
  id: string;
  occurrence?: string;
  schedule: Schedule;
}

/** A group drag's rigid offset and the members it changes, each with its new schedule (`task.setSchedule {items}`'s items). */
export interface GroupMove {
  days: number;
  minutes: number;
  moves: readonly GroupMember[];
}

/**
 * The minute offsets the members allow (D6, ADR 0012's grid clamp over the set): every timed member
 * inside one local day stays within 00:00–24:00 of it; a member already across midnight, or all-day,
 * does not constrain. Computed once per drag.
 */
export function groupBounds(members: readonly GroupMember[], zone: string): readonly [number, number] {
  let lo = -END_OF_DAY;
  let hi = END_OF_DAY;
  for (const m of members) {
    const card = cardOf(m.schedule, zone);
    if (!card) continue;
    lo = Math.max(lo, -card.startMinute);
    hi = Math.min(hi, END_OF_DAY - card.endMinute);
  }
  return [lo, hi];
}

/**
 * A group drag's offset with the pointer at `pointer`: `days` from the press's day for every member;
 * `minutes` only for a grabbed card with the pointer in the grid — its start snapped as `moveCard`
 * snaps it, minus its start, clamped to `bounds` (`groupBounds`). Over the header a card's grab, and
 * anywhere a bar's, changes the days only: no kind changes in a group (D6). While the night is collapsed
 * (`c.axis`) the minutes are nudged so no member of `members` lies wholly inside a hidden piece (a member
 * already hidden where it stands does not count): `null` when no offset within `bounds` does that.
 */
export function groupOffset(
  press: Extract<Press, { kind: "card" | "bar" }>,
  grabbed: GroupMember,
  bounds: readonly [number, number],
  pointer: Point,
  c: GestureCtx,
  members: readonly GroupMember[] = [grabbed],
): { days: number; minutes: number } | null {
  let minutes = 0;
  const card = press.kind === "card" && cardOf(grabbed.schedule, c.zone);
  if (card && pointer.area === "grid") {
    minutes = clamp(snapMinute(pointer.minute - (press.at.minute - card.startMinute), c.snap, "round") - card.startMinute, bounds[0], bounds[1]);
    if (c.axis && !isIdentity(c.axis)) {
      const nudged = groupNudge(c.axis, members, minutes, bounds, c);
      if (nudged === null) return null;
      minutes = nudged;
    }
  }
  return { days: pointer.day - press.at.day, minutes };
}

/** `minutes` moved, in one direction and then the other, until no visible single-day member lies wholly in a collapsed piece; `null` when that leaves `bounds`. */
function groupNudge(axis: TimeAxis, members: readonly GroupMember[], minutes: number, bounds: readonly [number, number], c: GestureCtx): number | null {
  const spans: [number, number][] = [];
  for (const m of members) {
    const card = cardOf(m.schedule, c.zone);
    if (card && hiddenWhole(axis, card.startMinute, card.endMinute) === null) spans.push([card.startMinute, card.endMinute]);
  }
  /** The first span hidden at offset `by`, with its piece. */
  const hiddenAt = (by: number) => {
    for (const [s, e] of spans) {
      const i = hiddenWhole(axis, s + by, e + by);
      if (i !== null) return { s, e, p: axis.pieces[i]! };
    }
    return undefined;
  };
  const first = hiddenAt(minutes);
  if (!first) return minutes;
  const ref = c.nightFrom ?? (first.s + first.e) / 2 + minutes;
  const towards = (dir: "above" | "below"): number | null => {
    let by = minutes;
    // Each step clears one member; a pushed member never returns to a piece it left, so spans + 1 steps suffice.
    for (let n = 0; n <= spans.length; n++) {
      const h = hiddenAt(by);
      if (!h) return by;
      by = dir === "below" ? h.p.to - h.s : h.p.from - h.e;
      if (by < bounds[0] || by > bounds[1]) return null;
    }
    return null;
  };
  const dir = ref * 2 < first.p.from + first.p.to ? "above" : "below";
  return towards(dir) ?? towards(dir === "above" ? "below" : "above");
}

/**
 * The members' schedules moved by `by` on the wall clock (`offsetSchedule`: all-day by days only; a
 * written timed schedule carries the device zone), leaving out a member it leaves as it was; undefined
 * when nothing changes, or when ANY member's would be invalid (a card moved into a spring-forward gap that
 * swallows it): the whole offset is refused, as the clamp refuses one past a day's end — never a partial move.
 * `copy` (a ⌥-drag, duplicate tasks spec §6.2): every member is kept, an unchanged one too (an offset of 0 copies in place).
 */
export function groupMoves(members: readonly GroupMember[], by: { days: number; minutes: number }, zone: string, copy?: boolean): GroupMember[] | undefined {
  const moves: GroupMember[] = [];
  for (const m of members) {
    const next = offsetSchedule(m.schedule, by, zone);
    if (next === null || !validSchedule(next)) return undefined;
    if (copy || !unchanged(m.schedule, next)) moves.push({ ...m, schedule: next });
  }
  return moves.length > 0 ? moves : undefined;
}

/** A group drag's drop (multi-selection §6.1): the rigid offset (`groupOffset`) and `groupMoves` at it; undefined when it is refused or changes nothing (an offset of 0, unless `c.copy`). */
export function proposeGroup(
  press: Extract<Press, { kind: "card" | "bar" }>,
  grabbed: GroupMember,
  members: readonly GroupMember[],
  pointer: Point,
  c: GestureCtx,
): GroupMove | undefined {
  const by = groupOffset(press, grabbed, groupBounds(members, c.zone), pointer, c, members);
  if (!by) return undefined;
  const moves = groupMoves(members, by, c.zone, c.copy);
  return moves && { ...by, moves };
}
