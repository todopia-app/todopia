// Ribbon geometry (spec M3a §5.4, §6.2), pure. The calendar's days sit on a finite horizontal
// canvas of 2R + 1 columns centred on an origin day; days are epoch days (integers since
// 1970-01-01). x is canvas px from the canvas' left edge, which is also the scroller's
// `scrollLeft` of a day at the left edge of the days area (the sticky gutter is outside the
// canvas). When the scroll comes to rest far from the origin, the origin moves (re-anchoring), so
// the canvas never runs out. A column is the days area's width over the view's days, a fraction of
// a px (ADR 0075): a day's edge is a fractional x, which an engine stores on a device pixel, so an x
// within `EDGE_PX` before an edge is on it.

/** Days on each side of the origin day. */
export const CANVAS_RADIUS = 366;

/**
 * How far before a day's edge an x still counts as on it, px: an engine stores a scroll offset on a device pixel,
 * rounded (Chromium) or cut (WebKit), so a day's fractional edge is reached within one (a px at 1x, half of one at 2x).
 */
export const EDGE_PX = 1;

/** The grid's hour and day lines: each is drawn inside the start of its slot (the top of its hour, the left of its day), px. */
const GRID_LINE = 1;
/** The space between an item and the lines around it, the same on all four sides, px. */
const SLOT_GAP = 1;
/** How far inside its slot's start (past the line drawn there) and its end (the next slot's line) an item stands, px. */
export const SLOT_START = GRID_LINE + SLOT_GAP;
export const SLOT_END = SLOT_GAP;

export interface Geometry {
  /** The canvas' middle day. */
  origin: number;
  /** One day column's width, px: the days area's width over `days`, a fraction of a px. */
  colW: number;
  /** The days area's width (the scroller's width without the gutter), px. */
  viewportW: number;
  /** Days that fill the viewport (the view: 1, 7 or N). */
  days: number;
}

export const canvasWidth = (g: Geometry): number => (2 * CANVAS_RADIUS + 1) * g.colW;

const firstDay = (g: Geometry): number => g.origin - CANVAS_RADIUS;
const lastDay = (g: Geometry): number => g.origin + CANVAS_RADIUS;

/** Canvas px of the day's left edge. */
export function xOfDay(g: Geometry, day: number): number {
  return (day - firstDay(g)) * g.colW;
}

/**
 * A hair of a column added before flooring a position in columns: a fractional column puts an x computed as `k · colW`
 * a rounding error below `k`, which must not read as the column before.
 */
const HAIR = 1e-9;

/** The day whose column contains canvas px `x`: a point (a pointer's), no tolerance. */
export function dayAtX(g: Geometry, x: number): number {
  return firstDay(g) + Math.floor(x / g.colW + HAIR);
}

/** The day on the left edge at scroll offset `scrollLeft`: within `EDGE_PX` before a day's edge, that day. */
export function leftDayAt(g: Geometry, scrollLeft: number): number {
  return firstDay(g) + Math.floor((scrollLeft + EDGE_PX) / g.colW + HAIR);
}

/** The days the viewport shows at `scrollLeft`, partially visible ones included (inclusive; less than `EDGE_PX` of a day is none of it). */
export function visibleRange(g: Geometry, scrollLeft: number): { from: number; to: number } {
  return {
    from: leftDayAt(g, scrollLeft),
    to: firstDay(g) + Math.ceil((scrollLeft + g.viewportW - EDGE_PX) / g.colW - HAIR) - 1,
  };
}

/** The days in the DOM: the visible ones plus one viewport of days on each side (inclusive). */
export function renderWindow(g: Geometry, scrollLeft: number): { from: number; to: number } {
  const v = visibleRange(g, scrollLeft);
  return { from: Math.max(firstDay(g), v.from - g.days), to: Math.min(lastDay(g), v.to + g.days) };
}

/** The nearest day edge to `scrollLeft`. */
export function snapLeft(g: Geometry, scrollLeft: number): number {
  return Math.round(scrollLeft / g.colW) * g.colW;
}

/**
 * Whole days to move the origin by at rest: 0 while the left visible day is within R/2 of the
 * origin, else the distance to it (the origin moves onto the left day and `scrollLeft` by
 * −shift × colW, which keeps the left day and its offset).
 */
export function reanchorShift(g: Geometry, scrollLeft: number): number {
  const k = leftDayAt(g, scrollLeft) - g.origin;
  return Math.abs(k) > CANVAS_RADIUS / 2 ? k : 0;
}

/** ISO weekday of an epoch day: 1 = Monday … 7 = Sunday (epoch day 0 was a Thursday). */
export function isoWeekday(day: number): 1 | 2 | 3 | 4 | 5 | 6 | 7 {
  return ((((day + 3) % 7) + 7) % 7 + 1) as 1 | 2 | 3 | 4 | 5 | 6 | 7;
}

/** The first day of the week containing `day`, for a week starting on ISO weekday `weekStart` (1–7). */
export function weekStartDay(day: number, weekStart: number): number {
  return day - ((isoWeekday(day) - weekStart + 7) % 7);
}
