// Auto-scroll while dragging (M2b spec §5.4), pure. The drag layer calls it once per animation
// frame with the pointer and the scroller's visible top / bottom (client coordinates).

/** Depth (px) of the band along the top and bottom edge that scrolls. */
export const AUTO_SCROLL_ZONE = 40;
/** Speed (px per frame) at the edge and beyond it. */
export const AUTO_SCROLL_MAX = 20;

/** Depth into a zone as a fraction 0..1 (beyond the edge counts as the edge). */
const depth = (into: number, zone: number) => Math.min(Math.max(into / zone, 0), 1);

/**
 * Signed speed in px per frame: negative scrolls up, positive down, 0 outside both zones;
 * proportional to the depth into the zone, `AUTO_SCROLL_MAX` at the edge and beyond it (the
 * pointer is captured, so it may leave the scroller). When the zones overlap (a scroller shorter
 * than two zones) the two pulls are summed, so the nearer edge wins.
 */
export function autoScrollSpeed(pointerY: number, top: number, bottom: number, zone = AUTO_SCROLL_ZONE): number {
  if (!Number.isFinite(pointerY) || zone <= 0) return 0;
  const down = depth(pointerY - (bottom - zone), zone);
  const up = depth(top + zone - pointerY, zone);
  return AUTO_SCROLL_MAX * (down - up);
}

/** How long the pointer rests in an edge zone before `edgeRest` is on: the night strip's hold, and the phone's lists sheet's. */
export const EDGE_REST_MS = 600;
/** How far (px) a resting pointer may stray: a hand is never quite still. */
export const EDGE_REST_SLOP = 8;

/** Where and since when a pointer rests in an edge zone. */
export interface EdgeRest {
  x: number;
  y: number;
  at: number;
}

/**
 * One frame of a pointer in a zone that scrolls only for one that rests there, so a drag that merely crosses it moves
 * nothing: it has rested once `now - at` is `EDGE_REST_MS`. `rest` is the last frame's (undefined: the pointer has just
 * come; the caller drops it when the pointer leaves). Until it has rested a move beyond the slop counts afresh; after
 * that it may move about the zone.
 */
export function edgeRest(rest: EdgeRest | undefined, x: number, y: number, now: number): EdgeRest {
  return rest && (now - rest.at >= EDGE_REST_MS || Math.hypot(x - rest.x, y - rest.y) <= EDGE_REST_SLOP) ? rest : { x, y, at: now };
}
