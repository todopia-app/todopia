/**
 * The index to focus when Tab (or Shift+Tab) is pressed inside a trapped container with `count`
 * focusable elements and `active` the focused one (-1 when focus is outside the list). Always
 * wraps, so focus cannot leave; -1 when nothing is focusable.
 */
export function trapTarget(count: number, active: number, shift: boolean): number {
  if (count <= 0) return -1;
  if (active < 0) return shift ? count - 1 : 0;
  return (active + (shift ? -1 : 1) + count) % count;
}

const FOCUSABLE = 'a[href], button, iframe, input:not([type="hidden"]), select, textarea, [contenteditable]:not([contenteditable="false"]), [tabindex]';

/** Whether `el` can take focus (`tabindex` -1 included): a focusable element, not disabled, not inert. */
export function focusable(el: Element): boolean {
  return el instanceof HTMLElement && el.matches(FOCUSABLE) && !(el as HTMLButtonElement).disabled && el.closest("[inert]") === null;
}

/**
 * The elements `Tab` stops at in `scope`, in document order: focusable, `tabindex` ≥ 0 (a roving widget's other
 * items are not stops), rendered and visible. `Dialog`'s trap and `Popover`'s place in the Tab order (`tab-order.ts`) use it.
 */
export function tabStops(scope: ParentNode): HTMLElement[] {
  return [...scope.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (el) => focusable(el) && el.tabIndex >= 0 && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden",
  );
}

