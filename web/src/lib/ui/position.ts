import type { Placement, VirtualElement } from "@floating-ui/dom";

type FloatingUI = typeof import("@floating-ui/dom");

type Point = { x: number; y: number };

// Floating UI is its own lazy chunk (`assets/floating-[hash].js`, out of the app shell; `pnpm size`
// checks the entry never holds it): nothing is placed before the first menu or popover opens, and the
// app preloads it when idle (`loadFloating`), so a first open almost always finds it loaded.
let lib: FloatingUI | undefined;
let pending: Promise<FloatingUI> | undefined;

/** Loads Floating UI once (a failed load is retried by the next call). The app's idle preload calls it. */
export function loadFloating(): Promise<FloatingUI> {
  pending ??= import("@floating-ui/dom").then(
    (m) => (lib = m),
    (e: unknown) => {
      pending = undefined;
      throw e;
    },
  );
  return pending;
}

/**
 * Places the `position: fixed` element `floating` next to `reference` (an element, a viewport
 * point such as the pointer of a context menu, or a virtual element that reports its own rect, as
 * the popover does to outlive its anchor) and keeps it there while the page scrolls, resizes
 * or either box changes size. It flips to the other side when it does not fit and is shifted to stay
 * 8px inside the viewport. Returns the cleanup that stops the tracking. Opened before Floating UI has
 * loaded, the element is transparent (`opacity: 0`: it stays focusable, a menu focuses its first row)
 * until its first placement; if the load fails it is shown where it is.
 */
export function anchorFloating(
  reference: Element | VirtualElement | Point,
  floating: HTMLElement,
  placement: Placement = "bottom-start",
): () => void {
  const ref: Element | VirtualElement =
    reference instanceof Element || "getBoundingClientRect" in reference
      ? reference
      : { getBoundingClientRect: () => new DOMRect(reference.x, reference.y, 0, 0) };
  let stopped = false;
  let stop: (() => void) | undefined;
  let hidden = false;
  const show = () => {
    if (hidden) floating.style.opacity = "";
    hidden = false;
  };
  const start = (ui: FloatingUI) => {
    if (stopped) return;
    stop = ui.autoUpdate(ref, floating, () => {
      void ui
        .computePosition(ref, floating, {
          placement,
          strategy: "fixed",
          // `crossAxis`: a box taller than the room on both sides is also held inside, as the old clamp did.
          middleware: [ui.offset(4), ui.flip({ padding: 8 }), ui.shift({ padding: 8, crossAxis: true })],
        })
        .then(({ x, y }) => {
          if (stopped) return; // a placement computed before the cleanup
          floating.style.left = `${x}px`;
          floating.style.top = `${y}px`;
          show();
        });
    });
  };
  if (lib) start(lib);
  else {
    hidden = true;
    floating.style.opacity = "0";
    loadFloating().then(start, show);
  }
  return () => {
    stopped = true;
    stop?.();
    show();
  };
}
