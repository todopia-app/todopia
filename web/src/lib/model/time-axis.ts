// The calendar's vertical time axis with a hidden night ("Hide the night", spec 2026-11-30).
// Pure, no DOM. The day is 1440 wall-clock minutes; a collapsed night removes whole ranges
// ("pieces") from the scale and puts a fixed-height strip (STRIP_PX, independent of zoom) in
// place of each. Every y is `vis * px + strips * STRIP_PX`, where `vis` is the visible minutes
// before a minute and `strips` the strips before it (fractional inside one). The hot functions
// (place, yAt, minuteAt, pieceOf, nextVisible) loop over at most two pieces and allocate only
// their result.

export const STRIP_PX = 24;

const DAY = 1440;
/** The range rule (`validNight`): both ends whole quarters of an hour, the night 1 to 18 hours long. */
export const NIGHT_STEP = 15;
export const NIGHT_MIN = 60;
export const NIGHT_MAX = 1080;
const STEP = NIGHT_STEP;
const MIN_NIGHT = NIGHT_MIN;
const MAX_NIGHT = NIGHT_MAX;

/**
 * How long a calendar gesture's pointer rests on a collapsed strip before the night opens under it (spec §5, hold to
 * open; the only way a gesture opens it, owner 2026-11-30): long enough that passing over a strip — a card lifted to the
 * all-day header — never opens it. The strip's fill grows over exactly this time.
 */
export const NIGHT_HOLD_MS = 600;
/**
 * How long the pointer rests on a collapsed strip before its hold highlight appears (owner 2026-12-16): passing straight
 * across the strip to the all-day header never flashes the strip; resting past it grows the fill over the remaining time.
 */
export const NIGHT_HOLD_DELAY_MS = 200;

export type Piece = { readonly from: number; readonly to: number };

export interface TimeAxis {
  readonly pieces: readonly Piece[];
  readonly collapsed: boolean;
}

export const IDENTITY: TimeAxis = { pieces: [], collapsed: false };

/** A night is 1-18 hours, both ends whole quarters of an hour; it may wrap midnight. */
export function validNight(start: number, end: number): boolean {
  if (!Number.isInteger(start) || !Number.isInteger(end)) return false;
  if (start < 0 || start >= DAY || end < 0 || end >= DAY) return false;
  if (start % STEP !== 0 || end % STEP !== 0) return false;
  const len = (end - start + DAY) % DAY;
  return len >= MIN_NIGHT && len <= MAX_NIGHT;
}

/** The hidden minute ranges of a day, sorted; a wrapped night is two, never a zero-length one. */
export function nightPieces(start: number, end: number): Piece[] {
  if (start < end) return [{ from: start, to: end }];
  if (end === 0) return [{ from: start, to: DAY }];
  return [{ from: 0, to: end }, { from: start, to: DAY }];
}

export function axisOf(night: { hidden: boolean; start: number; end: number }, open: boolean): TimeAxis {
  if (!night.hidden || !validNight(night.start, night.end)) return IDENTITY;
  return { pieces: nightPieces(night.start, night.end), collapsed: !open };
}

/** The same axis: the same pieces and collapsed state (so a caller can keep the object it has). */
export function sameAxis(a: TimeAxis, b: TimeAxis): boolean {
  if (a === b) return true;
  if (a.collapsed !== b.collapsed || a.pieces.length !== b.pieces.length) return false;
  for (let i = 0; i < a.pieces.length; i++) if (a.pieces[i]!.from !== b.pieces[i]!.from || a.pieces[i]!.to !== b.pieces[i]!.to) return false;
  return true;
}

export function isIdentity(a: TimeAxis): boolean {
  return a.pieces.length === 0 || !a.collapsed;
}

export function visibleMin(a: TimeAxis): number {
  if (isIdentity(a)) return DAY;
  let hidden = 0;
  for (const p of a.pieces) hidden += p.to - p.from;
  return DAY - hidden;
}

export function stripCount(a: TimeAxis): number {
  return isIdentity(a) ? 0 : a.pieces.length;
}

/** Visible minutes and strips before minute `m`; a strip counts fractionally while `m` is inside it. */
export function place(a: TimeAxis, m: number): { vis: number; strips: number } {
  if (isIdentity(a)) return { vis: m, strips: 0 };
  let hidden = 0;
  let strips = 0;
  for (const p of a.pieces) {
    if (m >= p.to) {
      hidden += p.to - p.from;
      strips += 1;
    } else if (m > p.from) {
      hidden += m - p.from;
      strips += (m - p.from) / (p.to - p.from);
    }
  }
  return { vis: m - hidden, strips };
}

export function yAt(a: TimeAxis, m: number, px: number): number {
  if (isIdentity(a)) return m * px;
  let hidden = 0;
  let strips = 0;
  for (const p of a.pieces) {
    if (m >= p.to) {
      hidden += p.to - p.from;
      strips += 1;
    } else if (m > p.from) {
      hidden += m - p.from;
      strips += (m - p.from) / (p.to - p.from);
    }
  }
  return (m - hidden) * px + strips * STRIP_PX;
}

export function dayHeight(a: TimeAxis, px: number): number {
  return visibleMin(a) * px + stripCount(a) * STRIP_PX;
}

/**
 * The minute at pixel `y` (clamped to the day). On a collapsed strip it is the proportional
 * minute and `piece` is the strip's index; at a strip's bottom edge it is the piece's end with no `piece`.
 */
export function minuteAt(a: TimeAxis, y: number, px: number): { minute: number; piece?: number } {
  const top = Math.min(Math.max(y, 0), dayHeight(a, px));
  if (isIdentity(a)) return { minute: top / px };
  let y0 = 0;
  let cursor = 0;
  for (let i = 0; i < a.pieces.length; i++) {
    const p = a.pieces[i]!;
    const h = (p.from - cursor) * px;
    if (top < y0 + h) return { minute: cursor + (top - y0) / px };
    y0 += h;
    if (top < y0 + STRIP_PX) return { minute: p.from + ((top - y0) / STRIP_PX) * (p.to - p.from), piece: i };
    y0 += STRIP_PX;
    cursor = p.to;
  }
  return { minute: Math.min(cursor + (top - y0) / px, DAY) };
}

/** The collapsed piece containing minute `m` (`from <= m < to`), else null. */
export function pieceOf(a: TimeAxis, m: number): number | null {
  if (isIdentity(a)) return null;
  for (let i = 0; i < a.pieces.length; i++) {
    const p = a.pieces[i]!;
    if (m >= p.from && m < p.to) return i;
  }
  return null;
}

/** The piece an item `[start, end)` lies wholly inside (counted, not drawn), else null. */
export function hiddenWhole(a: TimeAxis, start: number, end: number): number | null {
  if (isIdentity(a)) return null;
  for (let i = 0; i < a.pieces.length; i++) {
    const p = a.pieces[i]!;
    if (p.from <= start && start < p.to && end <= p.to) return i;
  }
  return null;
}

/** `m`, or the end of the collapsed piece containing it (a wrapped night continues into the piece at 00:00). */
export function nextVisible(a: TimeAxis, m: number): number {
  const i = pieceOf(a, m);
  if (i === null) return m;
  const p = a.pieces[i]!;
  const first = a.pieces[0]!;
  if (p.to === DAY && first.from === 0 && i !== 0) return first.to;
  return p.to;
}

function clock(min: number, hour12: boolean): string {
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (hour12) {
    const h12 = h % 12 === 0 ? 12 : h % 12;
    return m === 0 ? String(h12) : `${h12}:${String(m).padStart(2, "0")}`;
  }
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/** The range in the gutter's label style: `1–7` and `12:30–7` on a 12-hour clock, `23:00–07:00` on a 24-hour one. */
export function nightLabel(start: number, end: number, hour12: boolean): string {
  return `${clock(start, hour12)}–${clock(end, hour12)}`;
}
