/**
 * How far the page scrolls to show `top`..`bottom` (in the window) whole under the sticky top bar, centred in the room left;
 * 0 when it is whole already. What is taller than the room starts right under the bar.
 */
export function toReveal(top: number, bottom: number): number {
  const bar = document.querySelector<HTMLElement>(".top")?.getBoundingClientRect().bottom ?? 0;
  if (top >= bar && bottom <= window.innerHeight) return 0;
  return top - bar - Math.max(0, (window.innerHeight - bar - (bottom - top)) / 2);
}

/** The room under the top bar. */
export const room = () => window.innerHeight - (document.querySelector<HTMLElement>(".top")?.getBoundingClientRect().bottom ?? 0);
