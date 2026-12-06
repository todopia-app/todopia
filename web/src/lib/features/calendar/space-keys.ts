import type { CreatePress, Point, Press } from "../../model/calendar-gesture";
import { spaceMove } from "../../model/space-move";

// Space held mid-create moves the drawn task (owner 2026-11-30, as macOS's screenshot rectangle). In the draft's lazy
// chunk (`Draft.svelte` re-exports it; `app` preloads it at idle), so the gesture controller in the shell only calls
// it: before the chunk lands a Space is not taken.

/** The gesture session's part this reads and writes (`gestures.svelte.ts` `TaskSession`). */
export interface SpaceSession {
  press: Press;
  /** The point the current proposal was made from. */
  point: Point | undefined;
  /** ⌘ / Ctrl held: one-minute steps. */
  fine?: boolean;
  /** Space is down: the press and the point when it went down. */
  space?: { base: CreatePress; from: Point };
}

/**
 * A key during a drag: Space on a create (a drawn slot or header days) starts or ends the move, prevented and stopped
 * (no page scroll, no keymap `Space`). True when it took the key.
 */
export function spaceKey(s: SpaceSession, ev: KeyboardEvent): boolean {
  if (ev.code !== "Space" || (s.press.kind !== "slot" && s.press.kind !== "headerCell")) return false;
  ev.preventDefault();
  ev.stopPropagation();
  if (ev.type === "keyup") s.space = undefined;
  else if (!s.space && s.point) s.space = { base: s.press, from: s.point };
  return true;
}

/** The point to propose from while Space is down (the press moved with it, `spaceMove`); else `point` as it is. */
export function spaced(s: SpaceSession, point: Point): Point {
  if (!s.space) return point;
  const m = spaceMove(s.space.base, s.space.from, point, !s.fine);
  s.press = m.press;
  return m.pointer;
}
