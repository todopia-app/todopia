import { tabStops, trapTarget } from "./focus-trap";

// Tab navigation off (a synced preference, spec 2026-12-23): a `Tab` pressed by accident moves nothing on the page,
// where a focus is also a selection. `Shell` calls `holdTab` in its window `keydown`, after every control inside had
// its say and before `Popover`'s own Tab order, which leaves a prevented key alone.

const MODAL = '[aria-modal="true"]';
const POPOVER = "[data-popover]";

/** Whether a `Tab` has nowhere to go while Tab navigation is off: no dialog and no popover is open. */
export function tabHeld(): boolean {
  return document.querySelector(`${MODAL}, ${POPOVER}`) === null;
}

/**
 * Keeps an unhandled `Tab` / `Shift+Tab` off the page: with a popover open (the innermost) focus walks its stops and
 * wraps, or enters it from outside; with none it stays where it is. A dialog traps its own.
 */
export function holdTab(e: KeyboardEvent): void {
  if (e.key !== "Tab" || e.defaultPrevented || e.isComposing || e.altKey || e.ctrlKey || e.metaKey) return;
  if (document.querySelector(MODAL)) return;
  e.preventDefault();
  const popover = [...document.querySelectorAll(POPOVER)].at(-1);
  if (!popover) return;
  const stops = tabStops(popover);
  stops[trapTarget(stops.length, stops.indexOf(document.activeElement as HTMLElement), e.shiftKey)]?.focus();
}
