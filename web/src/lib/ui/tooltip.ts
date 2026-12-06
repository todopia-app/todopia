import { inputMode } from "./input-modality";
import { anchorFloating } from "./position";
import "./tooltip.css";

// The app's tooltip (spec 2026-11-30-tooltips): one element for the whole page, shown for any element marked
// `data-tip="<label>"` (and `data-tip-key="<registry shortcut>"` for its key, shown through the `format` it is installed
// with: `ui` cannot import the commands' platform rule nor `widgets/formatShortcut`), in place of the browser's slow `title`.
// A lazy chunk (`assets/tooltip-[hash].js`), installed by `app` at idle (`loadTooltips`): before it lands no tooltip
// shows, and the element's `aria-label` is its name all along. The tooltip only repeats it, so it is `aria-hidden`.
//
// Shown after `DELAY_MS` of a mouse or pen resting on the element, at once within `WARM_MS` of the last one hiding
// (moving along a row of buttons), and at once on a keyboard focus (never a click's). Hidden on leave, a press (and
// not again until the pointer leaves), any key such as `Esc` (left to reach whatever else closes on it), blur, scroll, the window
// losing focus, the element leaving the page. Never over a menu or window its element opened (`aria-haspopup` with
// `aria-expanded`; a disclosure's `aria-expanded` alone keeps its tooltip).

export const DELAY_MS = 400;
export const WARM_MS = 500;
const CHECK_MS = 200;

const SELECTOR = "[data-tip]";

/** A menu or window the element opened shows (`aria-haspopup` + `aria-expanded`): the tooltip would cover it. */
const opened = (el: HTMLElement): boolean => el.hasAttribute("aria-haspopup") && el.getAttribute("aria-expanded") === "true";

/**
 * What the tooltip is placed against: the element, or, when it draws no box of its own (`display: contents`, the Today
 * button's slot), its first descendant that does; a box-less anchor measures at the page's corner (owner 2026-11-30).
 */
const anchorOf = (el: HTMLElement): HTMLElement => {
  if (el.getClientRects().length > 0) return el;
  for (const child of el.querySelectorAll<HTMLElement>("*")) if (child.getClientRects().length > 0) return child;
  return el;
};

let installed = false;

/** Installs the tooltip on the page the first time it is called (`loadTooltips`); later calls do nothing. */
export function installOnce(format: (shortcut: string) => string): void {
  if (installed) return;
  installed = true;
  installTooltips(format);
}

/** Installs the tooltip's listeners on `root`, keys shown through `format`; returns the uninstall (used by tests). */
export function installTooltips(format: (shortcut: string) => string, root: Document = document): () => void {
  let tip: HTMLDivElement | undefined;
  let label: HTMLSpanElement | undefined;
  let key: HTMLElement | undefined;
  let target: HTMLElement | undefined; // the element the tooltip is for, shown or scheduled
  let shown = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopPlacing: (() => void) | undefined;
  let hiddenAt = Number.NEGATIVE_INFINITY;
  let latched: HTMLElement | undefined; // pressed: no tooltip until the pointer leaves it

  const element = (): HTMLDivElement => {
    if (tip) return tip;
    tip = root.createElement("div");
    tip.className = "tp-tooltip";
    tip.setAttribute("aria-hidden", "true");
    tip.hidden = true;
    label = root.createElement("span");
    key = root.createElement("kbd");
    tip.append(label, key);
    root.body.append(tip);
    return tip;
  };

  const hide = () => {
    clearTimeout(timer);
    timer = undefined;
    target = undefined;
    if (!shown) return;
    shown = false;
    hiddenAt = performance.now();
    stopPlacing?.();
    stopPlacing = undefined;
    if (tip) {
      tip.hidden = true;
      delete tip.dataset.open;
    }
  };

  const show = (el: HTMLElement) => {
    timer = undefined;
    const text = el.dataset.tip;
    if (!text || !el.isConnected || opened(el)) return hide();
    const t = element();
    label!.textContent = text;
    const k = el.dataset.tipKey;
    key!.textContent = k ? format(k) : "";
    key!.hidden = !k;
    stopPlacing?.();
    t.hidden = false;
    shown = true;
    target = el;
    const stop = anchorFloating(anchorOf(el), t, "bottom");
    // The element may leave the page under the tooltip (a route change, a list re-rendered) or open its window: checked
    // a few times a second, not every frame (a keyboard-shown tooltip can stay up a while).
    const watch = setInterval(() => (!el.isConnected || opened(el)) && hide(), CHECK_MS);
    stopPlacing = () => {
      clearInterval(watch);
      stop();
    };
    requestAnimationFrame(() => {
      if (target === el && shown) t.dataset.open = "";
    });
  };

  const schedule = (el: HTMLElement, at: number) => {
    if (target === el) return;
    hide();
    target = el;
    if (at <= 0) show(el);
    else timer = setTimeout(() => show(el), at);
  };

  const tipOf = (node: EventTarget | null): HTMLElement | undefined =>
    node instanceof Element ? ((node.closest(SELECTOR) as HTMLElement | null) ?? undefined) : undefined;

  const onover = (e: PointerEvent) => {
    if (e.pointerType === "touch") return;
    const el = tipOf(e.target);
    if (!el || el === latched || el === target) return;
    schedule(el, performance.now() - hiddenAt < WARM_MS || shown ? 0 : DELAY_MS);
  };
  const onout = (e: PointerEvent) => {
    const el = tipOf(e.target);
    if (!el) return;
    const to = e.relatedTarget;
    if (to instanceof Node && el.contains(to)) return; // into a child (the icon's svg)
    if (latched === el) latched = undefined;
    if (target === el) hide();
  };
  const ondown = (e: PointerEvent) => {
    const el = tipOf(e.target);
    latched = el;
    hide();
  };
  const onfocusin = (e: FocusEvent) => {
    const el = tipOf(e.target);
    if (!el) return;
    if (inputMode() === "keyboard") schedule(el, 0);
  };
  const onfocusout = (e: FocusEvent) => {
    if (target && e.target instanceof Node && target.contains(e.target)) hide();
  };
  // Any key hides it (`Esc` included, never swallowed): a shortcut acts, typing goes on; a `Tab` focus shows the next.
  const onkey = hide;

  const listeners: [EventTarget, string, EventListener][] = [
    [root, "pointerover", onover as EventListener],
    [root, "pointerout", onout as EventListener],
    [root, "pointerdown", ondown as EventListener],
    [root, "focusin", onfocusin as EventListener],
    [root, "focusout", onfocusout as EventListener],
    [root, "keydown", onkey as EventListener],
    [root, "scroll", hide],
    [root.defaultView ?? window, "blur", ((e: Event) => e.target === (root.defaultView ?? window) && hide()) as EventListener],
  ];
  for (const [t, type, fn] of listeners) t.addEventListener(type, fn, { capture: true, passive: true });
  return () => {
    hide();
    for (const [t, type, fn] of listeners) t.removeEventListener(type, fn, { capture: true });
    tip?.remove();
  };
}
