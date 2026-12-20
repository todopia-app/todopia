/** How far the page scrolls to put `top`..`bottom` (from the window's top) in the middle of a window `height` px high; what is
 *  taller than the window starts at its top. (No top bar is on the screen at the demo, `features.ts`.) */
export function toCentre(top: number, bottom: number, height: number): number {
  return top - Math.max(0, (height - (bottom - top)) / 2);
}

/** The same, and 0 when all of it is in the window already. */
export function toReveal(top: number, bottom: number): number {
  return top >= 0 && bottom <= window.innerHeight ? 0 : toCentre(top, bottom, window.innerHeight);
}
