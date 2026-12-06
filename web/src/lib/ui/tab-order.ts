import { focusable, tabStops } from "./focus-trap";

// `Popover`'s place in the Tab order (owner, 2026-11-22: a keyboard user who opened the task editor with
// `Enter` could not reach it): wherever the popover is in the DOM (the app mounts it at the end of its shell),
// it stands right after its home. A lazy chunk (`assets/tab-order-[hash].js`, out of the app shell, loaded by
// `tab-order-chunk.ts`): the app preloads it when idle and a popover asks for it on open; before it has
// landed, `Tab` is the browser's own.

/** `el` itself when it can take focus, else its first descendant that can (`tabindex` -1 included). */
function ownFocusable(el: Element): HTMLElement | undefined {
  return focusable(el) ? (el as HTMLElement) : [...el.querySelectorAll<HTMLElement>("*")].find(focusable);
}

/**
 * Moves focus for a `Tab` keydown `e` while the popover `root` is open (and prevents the default), or leaves the
 * key to the browser: a key an inner control handled (`defaultPrevented`: a dialog's trap, a list's indent), one
 * with a modifier other than Shift, or one whose focus is inside a popover nested in this one (`data-popover`: that
 * popover's own handler answers). Home is what the owner's `returnFocus` answered, else the anchor's own control,
 * else the opener (the first connected one); `returnFocus` is asked only for a `Tab`. `Tab` from home enters the popover's first stop, `Shift+Tab` from its
 * first stop goes home, `Tab` from its last stop goes on to the first stop after home (outside the popover),
 * `Shift+Tab` from that stop comes back to its last; between them the browser's order runs.
 */
export function onTab(
  e: KeyboardEvent,
  root: HTMLElement,
  returnFocus: (() => HTMLElement | null | undefined) | undefined,
  anchor: HTMLElement | null,
  opener: HTMLElement | null,
): void {
  if (e.key !== "Tab" || e.defaultPrevented || e.isComposing || e.altKey || e.ctrlKey || e.metaKey) return;
  const target = tabTarget(root, e.shiftKey, returnFocus?.(), anchor, opener);
  if (!target) return;
  e.preventDefault();
  target.focus();
}

function tabTarget(
  root: HTMLElement,
  shift: boolean,
  returned: HTMLElement | null | undefined,
  anchor: HTMLElement | null,
  opener: HTMLElement | null,
): HTMLElement | undefined {
  const at = returned?.isConnected ? returned : ((anchor?.isConnected ? ownFocusable(anchor) : undefined) ?? (opener?.isConnected ? opener : undefined));
  const active = document.activeElement;
  if (!at || !(active instanceof HTMLElement)) return undefined;
  const stops = tabStops(root);
  if (stops.length === 0) return undefined;
  const has = (bit: number) => stops.some((el) => (active.compareDocumentPosition(el) & bit) !== 0);
  const after = () => tabStops(document).find((el) => !root.contains(el) && (at.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0);
  if (root.contains(active)) {
    if (active.closest("[data-popover]") !== root) return undefined;
    if (shift) return has(Node.DOCUMENT_POSITION_PRECEDING) ? undefined : at;
    return has(Node.DOCUMENT_POSITION_FOLLOWING) ? undefined : after();
  }
  if (active === at) return shift ? undefined : stops[0];
  return shift && active === after() ? stops.at(-1) : undefined;
}
