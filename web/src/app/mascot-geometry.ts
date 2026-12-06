// The app mascot's geometry and rules (spec 2026-11-30-app-mascot-design, Behaviour, Touch), pure: CSS px.

/** A square: its top-left corner and side. */
export interface Box {
  x: number;
  y: number;
  s: number;
}

/** The small stage's side: a ~28 px mascot (the engine frames it at ~60 % of its stage). */
export const SMALL = 46;
/** The canvas overhangs its frame by this share of the frame on every side (props, hops, spins). */
export const OVERHANG = 0.4;
/** The big frame's side, and where it hangs from the logo. */
export const BIG = 320;
const BIG_DX = 64;
const BIG_DY = 72;
/** The big frame keeps this far from the window's edges. */
const MARGIN = 24;
/** A press that moves farther is a spin, never a long press. */
const SPIN_PX = 6;

/** The small stage: 46 px centred on the logo's slot. */
export function homeBox(slot: { left: number; top: number; width: number; height: number }): Box {
  return { x: slot.left + slot.width / 2 - SMALL / 2, y: slot.top + slot.height / 2 - SMALL / 2, s: SMALL };
}

/** The big frame: 320 px at the logo + (64, 72), at most the window's width less two margins and half its height. */
export function bigFrame(home: Box, view: { w: number; h: number }): Box {
  const s = Math.min(BIG, view.w - 2 * MARGIN, view.h * 0.5);
  const x = Math.max(MARGIN, Math.min(home.x + BIG_DX, view.w - MARGIN - s));
  const y = Math.max(0, Math.min(home.y + BIG_DY, view.h - MARGIN - s));
  return { x, y, s };
}

/** The whole canvas around a frame (the big stage takes clicks on all of it). */
export function wideBox(frame: Box): Box {
  return { x: frame.x - OVERHANG * frame.s, y: frame.y - OVERHANG * frame.s, s: (1 + 2 * OVERHANG) * frame.s };
}

/** The transform (origin 0 0) that draws the wide layout as the small canvas around the home stage. */
export function shrink(home: Box, wide: Box, frame: Box): { tx: number; ty: number; k: number } {
  return { tx: home.x - OVERHANG * SMALL - wide.x, ty: home.y - OVERHANG * SMALL - wide.y, k: SMALL / frame.s };
}

export function shrinkTransform(home: Box, wide: Box, frame: Box): string {
  const { tx, ty, k } = shrink(home, wide, frame);
  return `translate(${tx}px, ${ty}px) scale(${k})`;
}

/**
 * The play zone that keeps the big mode open: everything from the window's top-left corner (the logo, its way home)
 * to 0.9 × the side past the mascot's centre, right and down, and a circle of the side around the centre.
 */
export function inPlayZone(p: { x: number; y: number }, frame: Box): boolean {
  const cx = frame.x + frame.s / 2;
  const cy = frame.y + frame.s / 2;
  const reach = 0.9 * frame.s;
  if (p.x <= cx + reach && p.y <= cy + reach) return true;
  return Math.hypot(p.x - cx, p.y - cy) <= frame.s;
}

/**
 * The touch play zone: a phone has no "leaving" and the canvas covers most of its screen, so a tap closes the big mode
 * unless it lands on the mascot's frame grown by 10 % of its side (review I7).
 */
export function inTouchZone(p: { x: number; y: number }, frame: Box): boolean {
  const pad = 0.1 * frame.s;
  return p.x >= frame.x - pad && p.x <= frame.x + frame.s + pad && p.y >= frame.y - pad && p.y <= frame.y + frame.s + pad;
}

/** True when a press moved far enough to be a spin. */
export function isSpin(dx: number, dy: number): boolean {
  return Math.hypot(dx, dy) > SPIN_PX;
}
