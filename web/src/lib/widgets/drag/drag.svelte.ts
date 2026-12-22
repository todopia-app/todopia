import type { Action } from "svelte/action";
import type { DropIndicator } from "../../model/drop";
import { TOUCH_HOLD_MS, createGesture, type GestureOutput, type PointerKind } from "../../model/gesture";
import { autoScrollSpeed } from "./autoscroll";
import type { DropZone, DropZones } from "./zones";

// The DOM half of drag-and-drop (M2b spec §5.4): pointer listeners, the touch-hold timer, pointer
// capture on the scroller, the ghost position and auto-scroll in one requestAnimationFrame loop.
// The press / drag / click decision is `model/gesture`; where a drop lands is the caller's
// `resolve` (the sidebar passes `model/drop.resolveDrop`); what a drop does is the caller's `drop`
// (exactly one `commands.run`); what a drag carries may grow as it starts (`lift`). It writes
// nothing itself and knows nothing about rows. With
// `zones` (M3b spec §6) a pointer outside the scroller is hit-tested against the registered drop
// zones: over one, the drag hides its own indicator (`overZone`), skips its own auto-scroll and
// resolve, and calls the zone's `over` every frame (the zone scrolls itself and draws its ghost,
// `zoneGhost`, unless it asks for the source's: `DropZone.ghost`); leaving or cancelling calls `leave`; a drop over a zone calls its `drop` instead of `drop`.
//
// A lost capture (ADR 0012 decision 5): Chrome may take a mouse's or pen's capture away as the
// button goes up and send no `pointerup`. Such a drag is not cancelled: it freezes (no auto-scroll,
// no new point, no `over`) and the next pointer event decides: a move with no button, or any press,
// is the release at the last point; a move with the button down re-captures and goes on. A touch's
// lost capture cancels. A window blur cancels.
//
// Copy mode (duplicate spec §6.1): `⌥` held with a mouse, for an item the owner says can be copied
// (`copies`), read from every pointer event of the session and from `Alt`'s `keydown` / `keyup` on the
// window while dragging; a change re-resolves in the next frame with no pointer movement. `resolve`, `drop`
// and the zones get it; what a copy does is the owner's.

export interface DragOptions<Item, Target extends { kind: string }> {
  /** The scrolling container: the pointer is captured on it and it auto-scrolls. */
  scroller(): HTMLElement | undefined;
  /**
   * Where `item` would land with the pointer at `contentY` (px from the top of the scroller's
   * content, its `scrollTop` included). Called on every move or auto-scroll step, and once at the
   * drop with the final position (so a drop uses the rows current at that moment). `x`: the pointer's client px, for
   * places in a row (the top bar's goals).
   */
  resolve(item: Item, contentY: number, copy: boolean, x: number): { target: Target; indicator: DropIndicator };
  /** The drop: called once, only when the final target's `kind` is not `"none"`. */
  drop(item: Item, target: Target, copy: boolean): void;
  /** Whether `⌥` makes a mouse drag of `item` (as lifted) a copy (duplicate spec §6.1); default never. */
  copies?(item: Item): boolean;
  /**
   * What the drag carries, asked once as it starts (past the threshold, after the touch hold) with the
   * pressed source's item and the pointer's kind: `active`, `resolve`, `drop` and the zones get the answer
   * (the sidebar adds the selected set the item is a member of for a mouse drag, multi-selection R10,
   * ADR 0023). Without it, the item itself.
   */
  lift?(item: Item, pointer: PointerKind): Item;
  /** Where else the item can be dropped: other features' areas, consulted outside the scroller. */
  zones?: DropZones<Item>;
}

export interface Drag<Item> {
  /** On a draggable element; `enabled: false` makes it inert (it stays a plain element). */
  source: Action<HTMLElement, { item: Item; enabled: boolean }>;
  /** The item being dragged (after the threshold / the touch hold), else undefined. */
  readonly active: Item | undefined;
  /** The current target's indicator (`none` when idle). */
  readonly indicator: DropIndicator;
  /** Copy mode: a mouse drag of a copyable item with `⌥` held; it switches mid-drag. */
  readonly copy: boolean;
  /** The pointer is over a drop zone (the item is not over the scroller): the caller's own indicator is `none`. */
  readonly overZone: boolean;
  /** Over a drop zone that draws its own ghost (`DropZone.ghost`, default `"zone"`): the caller hides its ghost. */
  readonly zoneGhost: boolean;
  /** Where the ghost is (viewport px, its top-left corner) and how wide, while dragging. */
  readonly ghost: { x: number; y: number; width: number } | undefined;
  /** Ends a drag (or a pending press) without a drop. */
  cancel(): void;
  /** `cancel()`, and sources ignore presses from now on. */
  dispose(): void;
}

/**
 * A press that starts in one of these never starts a drag: their own press wins (typing and text
 * selection in an input, the checkbox, the row's icon buttons). A button marked
 * `data-drag-handle` is the row's body (a row's title / name button) and does start one.
 */
const NO_DRAG_SELECTOR =
  "input, textarea, select, label, [role=checkbox], [contenteditable]:not([contenteditable='false']), button:not([data-drag-handle])";

const NO_INDICATOR: DropIndicator = { kind: "none" };

function sameIndicator(a: DropIndicator, b: DropIndicator): boolean {
  switch (a.kind) {
    case "none":
      return b.kind === "none";
    case "blocked":
      return b.kind === "blocked";
    case "line":
      return b.kind === "line" && a.beforeRow === b.beforeRow && a.depth === b.depth;
    case "inside":
      return b.kind === "inside" && a.row === b.row;
  }
}

const pointerKind = (type: string): PointerKind => (type === "touch" || type === "pen" ? type : "mouse");

/**
 * Swallows the click the browser dispatches right after a drag's release (same task). Also used by
 * the calendar's gesture controller after its drags (M3b ruling R2).
 */
export function swallowNextClick(): void {
  const stop = (e: Event) => {
    e.preventDefault();
    e.stopPropagation();
    done();
  };
  const done = () => {
    window.removeEventListener("click", stop, true);
    clearTimeout(timer);
  };
  window.addEventListener("click", stop, true);
  const timer = setTimeout(done, 0);
}

interface Session<Item> {
  item: Item;
  node: HTMLElement;
  pointerId: number;
  pointer: PointerKind;
  downX: number;
  downY: number;
  /** Latest pointer position (client px). */
  x: number;
  y: number;
  /** The pointer moved since the last frame (or `⌥` changed: the next frame re-resolves). */
  moved: boolean;
  /** `⌥` is held (the last `altKey` seen); `copies`: the item may be copied by a mouse drag (set as the drag starts). */
  alt: boolean;
  copies: boolean;
  /** Fractional auto-scroll left over (scrollTop moves in whole px on some displays). */
  carry: number;
  /** The source's rect when the drag started. */
  origin: { x: number; y: number; width: number };
  scroller: HTMLElement | undefined;
  /** The drop zone the pointer was over at the last frame. */
  zone: DropZone<Item> | undefined;
  /**
   * A mouse or pen drag lost the scroller's capture: its button may be up with no `pointerup`, or
   * still down. Frozen meanwhile; the next pointer event decides (`unseenRelease`).
   */
  lost: boolean;
  timer: ReturnType<typeof setTimeout> | undefined;
  frame: number;
  cleanups: (() => void)[];
}

export function createDrag<Item, Target extends { kind: string }>(o: DragOptions<Item, Target>): Drag<Item> {
  const gesture = createGesture();
  let session: Session<Item> | undefined;
  let disposed = false;

  let active = $state.raw<Item | undefined>(undefined);
  let indicator = $state.raw<DropIndicator>(NO_INDICATOR);
  let ghost = $state.raw<{ x: number; y: number; width: number } | undefined>(undefined);
  let overZone = $state(false);
  let zoneGhost = $state(false);
  let copy = $state(false);

  const listen = <K extends keyof WindowEventMap>(
    s: Session<Item>,
    type: K,
    fn: (e: WindowEventMap[K]) => void,
    capture = true,
  ): void => {
    window.addEventListener(type, fn, capture);
    s.cleanups.push(() => window.removeEventListener(type, fn, capture));
  };

  const contentY = (s: Session<Item>, el: HTMLElement, rect: DOMRect) => s.y - rect.top - el.clientTop + el.scrollTop;

  const resolveNow = (s: Session<Item>, el: HTMLElement, rect: DOMRect) => {
    const r = o.resolve(s.item, contentY(s, el, rect), copy, s.x);
    if (!sameIndicator(indicator, r.indicator)) indicator = r.indicator;
    return r;
  };

  /** The drop zone under the pointer, only while it is outside the scroller's own rect. */
  const zoneAt = (s: Session<Item>, rect: DOMRect): DropZone<Item> | undefined => {
    if (!o.zones) return undefined;
    const inside = s.x >= rect.left && s.x < rect.right && s.y >= rect.top && s.y < rect.bottom;
    return inside ? undefined : o.zones.at(s.item, s.x, s.y);
  };

  /**
   * The pointer is outside the scroller over a zone that refuses the item (a note or a list over the
   * calendar): the drag has no target there, so a drop does nothing (owner, notes 2026-11-21: the
   * note moved in the sidebar instead).
   */
  const refusedAt = (s: Session<Item>, rect: DOMRect): boolean => {
    if (!o.zones) return false;
    const inside = s.x >= rect.left && s.x < rect.right && s.y >= rect.top && s.y < rect.bottom;
    return !inside && o.zones.covers(s.x, s.y);
  };

  const placeGhost = (s: Session<Item>) => {
    ghost = { x: s.origin.x + s.x - s.downX, y: s.origin.y + s.y - s.downY, width: s.origin.width };
  };

  /** One animation frame while dragging: auto-scroll, then re-resolve and move the ghost if needed. */
  const frame = () => {
    const s = session;
    const el = s?.scroller;
    if (!s || !el) return;
    s.frame = requestAnimationFrame(frame);
    // A lost capture's button may be up already: nothing scrolls on and the drop point stays.
    if (s.lost) return;
    const rect = el.getBoundingClientRect();
    const zone = zoneAt(s, rect);
    const entered = zone !== s.zone;
    if (entered) {
      s.zone?.leave();
      s.zone = zone;
      overZone = zone !== undefined;
      zoneGhost = zone !== undefined && (zone.ghost ?? "zone") === "zone";
      if (zone) indicator = NO_INDICATOR;
    }
    if (zone) {
      // Over a zone the zone scrolls itself (and, unless `ghost: "source"`, draws its own ghost).
      s.carry = 0;
      if (s.moved) placeGhost(s);
      s.moved = false;
      zone.over(s.item, s.x, s.y, copy);
      return;
    }
    if (refusedAt(s, rect)) {
      s.carry = 0;
      if (s.moved) placeGhost(s);
      s.moved = false;
      if (indicator.kind !== "none") indicator = NO_INDICATOR;
      return;
    }
    const speed = autoScrollSpeed(s.y, rect.top, rect.bottom);
    let scrolled = false;
    if (speed === 0) {
      s.carry = 0;
    } else {
      s.carry += speed;
      const step = Math.trunc(s.carry);
      if (step !== 0) {
        const before = el.scrollTop;
        el.scrollTop = before + step;
        scrolled = el.scrollTop !== before;
        s.carry = scrolled ? s.carry - step : 0; // at the end of the content: do not build up
      }
    }
    if (s.moved) placeGhost(s);
    if (s.moved || scrolled || entered) resolveNow(s, el, rect);
    s.moved = false;
  };

  /** Tears the session down: timer, frame loop, listeners, capture, reactive state. */
  const end = (s: Session<Item>) => {
    if (session !== s) return;
    session = undefined;
    clearTimeout(s.timer);
    cancelAnimationFrame(s.frame);
    for (const fn of s.cleanups) fn();
    if (s.scroller?.hasPointerCapture(s.pointerId)) s.scroller.releasePointerCapture(s.pointerId);
    s.zone?.leave();
    s.zone = undefined;
    overZone = false;
    zoneGhost = false;
    copy = false;
    active = undefined;
    indicator = NO_INDICATOR;
    ghost = undefined;
  };

  /**
   * A drag ends: with `drop`, resolve the final position and drop there unless it is `none`; over
   * a drop zone at the final position, the zone's `drop` takes it instead (the zone's own
   * `leave` is then not called: its drop ends its state).
   */
  const finish = (s: Session<Item>, drop: boolean, released: boolean) => {
    let target: Target | undefined;
    let zone: DropZone<Item> | undefined;
    const c = copy; // `end` resets it
    try {
      const el = s.scroller;
      if (drop && el) {
        const rect = el.getBoundingClientRect();
        zone = zoneAt(s, rect);
        if (zone) {
          if (s.zone && s.zone !== zone) s.zone.leave();
          s.zone = undefined; // `end` must not leave the zone that takes the drop
        } else if (!refusedAt(s, rect)) {
          target = o.resolve(s.item, contentY(s, el, rect), c, s.x).target;
        }
      }
    } finally {
      end(s);
    }
    if (released) {
      swallowNextClick();
    } else {
      // Cancelled while the pointer is still down (Esc): its release must not click what is under it.
      const id = s.pointerId;
      const release = (e: PointerEvent) => {
        if (e.pointerId !== id) return;
        window.removeEventListener("pointerup", release, true);
        window.removeEventListener("pointercancel", release, true);
        if (e.type === "pointerup") swallowNextClick();
      };
      window.addEventListener("pointerup", release, true);
      window.addEventListener("pointercancel", release, true);
    }
    if (zone) zone.drop(s.item, s.x, s.y, c);
    else if (target && target.kind !== "none") o.drop(s.item, target, c);
  };

  const begin = (s: Session<Item>) => {
    const el = o.scroller();
    if (!el || !s.node.isConnected) {
      gesture.send({ type: "cancel" });
      end(s);
      return;
    }
    s.scroller = el;
    if (o.lift) s.item = o.lift(s.item, s.pointer);
    s.copies = s.pointer === "mouse" && o.copies?.(s.item) === true;
    copy = s.copies && s.alt;
    // Capture on the scroller, not the source: windowed rendering may unmount the source row while
    // auto-scrolling, and removing a captured element ends the capture.
    try {
      el.setPointerCapture(s.pointerId);
    } catch {
      // The pointer is already gone; its pointerup / pointercancel ends the session.
    }
    const lost = (e: PointerEvent) => {
      // Only the scroller's own capture (a touch's implicit capture on the source ends when ours
      // begins, and that event bubbles here).
      if (e.target !== el || e.pointerId !== s.pointerId || session !== s) return;
      // A mouse or pen: the next pointer event tells a release with no `pointerup` from a button
      // still down. A touch's lost capture means the browser took it.
      if (s.pointer !== "touch" && gesture.state === "dragging") s.lost = true;
      else handle(s, gesture.send({ type: "cancel" }), false);
    };
    el.addEventListener("lostpointercapture", lost);
    s.cleanups.push(() => el.removeEventListener("lostpointercapture", lost));
    // The ghost takes the box of the source's `data-drag-face` (a sidebar row's pill, which starts at its
    // indent), else the source's own.
    const rect = (s.node.querySelector("[data-drag-face]") ?? s.node).getBoundingClientRect();
    s.origin = { x: rect.left, y: rect.top, width: rect.width };
    getSelection()?.removeAllRanges();
    active = s.item;
    placeGhost(s);
    resolveNow(s, el, el.getBoundingClientRect());
    s.moved = false;
    s.frame = requestAnimationFrame(frame);
  };

  const handle = (s: Session<Item>, out: GestureOutput, released: boolean) => {
    switch (out.kind) {
      case "start":
        begin(s);
        return;
      case "drag":
        s.moved = true;
        return;
      case "drop":
        finish(s, true, released);
        return;
      case "cancel":
        finish(s, false, released);
        return;
      case "click": // a plain press: the browser's own click follows
      case "scroll": // a touch swipe before the hold: the browser scrolls
        end(s);
        return;
      case "none":
        return;
    }
  };

  /** `⌥` was seen held or released: in copy mode the next frame re-resolves. */
  const setAlt = (s: Session<Item>, alt: boolean) => {
    s.alt = alt;
    if (copy !== (s.copies && alt)) {
      copy = !copy;
      s.moved = true;
    }
  };

  /** A lost capture's button went up unseen: the drop is at the last point. */
  const unseenRelease = (s: Session<Item>) => {
    handle(s, gesture.send({ type: "up", x: s.x, y: s.y, t: performance.now() }), true);
    end(s);
  };

  const press = (node: HTMLElement, item: Item, e: PointerEvent) => {
    if (disposed || session || !e.isPrimary || e.button !== 0) return;
    const hit = e.target instanceof Element ? e.target.closest(NO_DRAG_SELECTOR) : null;
    if (hit && node.contains(hit)) return;
    const pointer = pointerKind(e.pointerType);
    const s: Session<Item> = {
      item,
      node,
      pointerId: e.pointerId,
      pointer,
      downX: e.clientX,
      downY: e.clientY,
      x: e.clientX,
      y: e.clientY,
      moved: false,
      alt: e.altKey,
      copies: false,
      carry: 0,
      origin: { x: 0, y: 0, width: 0 },
      scroller: undefined,
      zone: undefined,
      lost: false,
      timer: undefined,
      frame: 0,
      cleanups: [],
    };
    session = s;
    gesture.send({ type: "down", x: e.clientX, y: e.clientY, t: performance.now(), pointer });

    const mine = (ev: PointerEvent) => ev.pointerId === s.pointerId && session === s;
    // A press anywhere since a lost capture (a pen back with a new pointer id included): that
    // button went up unseen. In the capture phase, before the press's own listeners.
    listen(s, "pointerdown", () => {
      if (session === s && s.lost) unseenRelease(s);
    });
    listen(s, "pointermove", (ev) => {
      if (!mine(ev)) return;
      if (s.lost) {
        if (ev.buttons === 0) return unseenRelease(s);
        s.lost = false;
        try {
          s.scroller?.setPointerCapture(s.pointerId);
        } catch {
          // Not capturable now: the window listeners still follow the pointer.
        }
      }
      s.x = ev.clientX;
      s.y = ev.clientY;
      setAlt(s, ev.altKey);
      handle(s, gesture.send({ type: "move", x: ev.clientX, y: ev.clientY, t: performance.now() }), false);
    });
    listen(s, "pointerup", (ev) => {
      if (!mine(ev)) return;
      s.x = ev.clientX;
      s.y = ev.clientY;
      setAlt(s, ev.altKey);
      handle(s, gesture.send({ type: "up", x: ev.clientX, y: ev.clientY, t: performance.now() }), true);
      end(s); // whatever the gesture said, this press is over
    });
    listen(s, "pointercancel", (ev) => {
      if (!mine(ev)) return;
      handle(s, gesture.send({ type: "cancel" }), true); // no click follows a pointercancel
      end(s);
    });
    listen(s, "keydown", (ev) => {
      if (ev.key !== "Escape" || gesture.state !== "dragging" || session !== s) return;
      ev.preventDefault();
      ev.stopPropagation();
      // After a lost capture the button may be up already: no release is waited for.
      handle(s, gesture.send({ type: "cancel" }), s.lost);
    });
    // Pressing or releasing ⌥ mid-drag switches copy and move; a lone Alt release would focus the menu on Windows.
    const altKey = (ev: KeyboardEvent) => {
      if (ev.key !== "Alt" || gesture.state !== "dragging" || session !== s) return;
      ev.preventDefault();
      setAlt(s, ev.type === "keydown");
    };
    listen(s, "keydown", altKey);
    listen(s, "keyup", altKey);
    listen(s, "contextmenu", (ev) => {
      if (session !== s) return;
      if (gesture.state === "dragging") {
        // A touch long-press fires it mid-drag: the drag wins.
        ev.preventDefault();
        ev.stopPropagation();
      } else {
        gesture.send({ type: "cancel" }); // the menu wins over a pending press
        end(s);
      }
    });
    listen(s, "selectstart", (ev) => {
      if (session === s) ev.preventDefault(); // presses in text fields never get here
    });
    // The window loses focus (⌘-Tab, a system dialog): the release may happen elsewhere, so the
    // drag cancels (a zone's hold and ghost go with it) and no click is waited for. Bubble phase on
    // the window: an element's own blur does not reach it.
    listen(
      s,
      "blur",
      (ev) => {
        if (ev.target !== window || session !== s) return;
        if (gesture.state === "dragging") handle(s, gesture.send({ type: "cancel" }), true);
        else {
          gesture.send({ type: "cancel" });
          end(s);
        }
      },
      false,
    );
    if (pointer === "touch") {
      s.timer = setTimeout(() => {
        if (session === s) handle(s, gesture.send({ type: "tick", t: performance.now() }), false);
      }, TOUCH_HOLD_MS);
    }
  };

  const source: Drag<Item>["source"] = (node, params) => {
    let p = params;
    const apply = () => {
      // A touch scroll is never blocked before the hold fires (spec §5.4).
      node.style.touchAction = p.enabled ? "pan-y" : "";
    };
    const down = (e: PointerEvent) => {
      if (p.enabled) press(node, p.item, e);
    };
    // Once the hold has made it a drag, a touch move must not scroll (or the browser takes the
    // pointer with a pointercancel). Touch events stay targeted at this node even if it is
    // unmounted meanwhile, so the listener lives on the node until its drag ends.
    const touchmove = (e: TouchEvent) => {
      if (session?.node === node && gesture.state === "dragging" && e.cancelable) e.preventDefault();
    };
    apply();
    node.addEventListener("pointerdown", down);
    node.addEventListener("touchmove", touchmove, { passive: false });
    return {
      update(next) {
        p = next;
        apply();
      },
      destroy() {
        node.removeEventListener("pointerdown", down);
        node.style.touchAction = "";
        const off = () => node.removeEventListener("touchmove", touchmove);
        if (session?.node === node) session.cleanups.push(off);
        else off();
      },
    };
  };

  const cancel = () => {
    const s = session;
    if (!s) return;
    if (gesture.state === "dragging") handle(s, gesture.send({ type: "cancel" }), s.lost);
    else {
      gesture.send({ type: "cancel" });
      end(s);
    }
  };

  return {
    source,
    get active() {
      return active;
    },
    get indicator() {
      return indicator;
    },
    get copy() {
      return copy;
    },
    get overZone() {
      return overZone;
    },
    get zoneGhost() {
      return zoneGhost;
    },
    get ghost() {
      return ghost;
    },
    cancel,
    dispose() {
      cancel();
      disposed = true;
    },
  };
}
