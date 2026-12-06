// The time axis' zoom (spec M3a §6.2, foundation §9.1). Three sources change `px/min`:
// - `wheel` with `ctrlKey` (a trackpad pinch in Chromium and Firefox) or `metaKey`;
// - Safari's `gesturestart` / `gesturechange` / `gestureend` (a trackpad or iOS pinch);
// - two touch pointers on the scroller.
// Each request is clamped and applied once per animation frame: `set(px)` (the owner writes only
// the non-inherited `--px-per-min` on the grid body, so nothing re-renders) and `scrollTop` moves so the minute under the
// pointer, or the pinch centre, stays where it is. `onEnd(px)` follows 300 ms after the last change,
// or at once when the zoom is detached before that. While `enabled()` is false (a calendar gesture
// holds the ribbon, M3b §5.5) nothing zooms, but the page's own zoom is still prevented.
// The page itself never zooms: the zoom events' default is prevented (the scroller's
// `touch-action: pan-x pan-y` covers a touch pinch).
// The wheel listener is non-passive (it must prevent the default), and in WebKit a non-passive wheel
// listener on the scroller sends every trackpad scroll through Safari's main thread, where its
// snapping fights the momentum (jerky scrolling, the owner's Safari check). WebKit (it has
// `GestureEvent`) pinches with gesture events, not with a Ctrl+wheel, so there the wheel listener is
// attached only while Ctrl or ⌘ is held (a mouse's Ctrl/⌘+wheel zoom). Chromium and Firefox pinch
// with a Ctrl+wheel that no key press announces, so there it is always attached.

import { IDENTITY, isIdentity, minuteAt, yAt, type TimeAxis } from "../../model/time-axis";
import { HAS_GESTURE_EVENT } from "./platform";

/** WebKit pinches with `gesture*` events: its wheel listener is attached only while Ctrl/⌘ is held. */
const PINCH_IS_GESTURE = HAS_GESTURE_EVENT;

export interface ZoomOptions {
  /** The current px/min (JS state: the variable is not inherited, so never read it from the DOM). */
  get(): number;
  /** Applies a new px/min (writes `--px-per-min` on the grid body; never re-renders). */
  set(px: number): void;
  /** The smallest px/min now (read at every request: the owner's may follow its box). */
  min(): number;
  max: number;
  /** The zoom has ended: 300 ms after the last change, or at once on detach within those 300 ms. */
  onEnd(px: number): void;
  /** Px from the top of `el`'s scroll content to minute 0 (the sticky rows above the grid). */
  axisTop(): number;
  /** False while the zoom is suspended (every source is ignored); enabled when absent. */
  enabled?(): boolean;
  /** The time axis the content is laid out on (a collapsed night); the identity when absent. */
  axis?(): TimeAxis;
}

/** Wheel delta (px) → zoom factor exponent: a pinch's small deltas give a gentle, smooth zoom. */
const WHEEL_RATE = 0.01;
/** One wheel event moves at most this much delta (a mouse wheel's notch with `⌘`/`Ctrl`). */
const WHEEL_STEP_MAX = 50;
const END_MS = 300;

/**
 * The `scrollTop` that keeps the minute at `offsetY` (px below the scroller's top edge) in place
 * when px/min changes from `from` to `to`, on `axis` (a collapsed night's strips keep their px at
 * every zoom: a pointer on one keeps the strip under it, at the same px into it).
 */
export function anchoredScrollTop(
  scrollTop: number,
  offsetY: number,
  axisTop: number,
  from: number,
  to: number,
  axis: TimeAxis = IDENTITY,
): number {
  const y = scrollTop + offsetY - axisTop;
  if (isIdentity(axis)) return axisTop + (y / from) * to - offsetY;
  const hit = minuteAt(axis, y, from);
  if (hit.piece === undefined) return axisTop + yAt(axis, hit.minute, to) - offsetY;
  const top = axis.pieces[hit.piece]!.from;
  return axisTop + yAt(axis, top, to) + (y - yAt(axis, top, from)) - offsetY;
}

/** Safari's `GestureEvent` (not in lib.dom). */
interface GestureEvent extends UIEvent {
  readonly scale: number;
  readonly clientX: number;
  readonly clientY: number;
}

export function attachZoom(el: HTMLElement, o: ZoomOptions): () => void {
  const clamp = (px: number) => Math.min(o.max, Math.max(o.min(), px));
  const enabled = () => o.enabled?.() ?? true;
  /** The px/min the next frame applies, and the anchor's viewport y. */
  let want: number | undefined;
  let anchorY = 0;
  let frame = 0;
  /** The exact `scrollTop` written on the last zoom frame, checked before the next frame's write to avoid drift without a post-write layout read. */
  let pending: number | undefined;
  let endTimer: ReturnType<typeof setTimeout> | undefined;
  /** Safari's pinch: the px/min at `gesturestart` (its `scale` is relative to it). */
  let gestureBase: number | undefined;
  /** Touch pointers on the scroller, and the pinch's start (distance, px/min) once there are two. */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- pointer bookkeeping, never rendered
  const touches = new Map<number, { x: number; y: number }>();
  let pinch: { dist: number; px: number } | undefined;

  const apply = () => {
    frame = 0;
    if (want === undefined) return;
    const to = want;
    want = undefined;
    if (!enabled()) return; // suspended after the request
    const from = o.get();
    if (to === from) return;
    // Read geometry and scroll position BEFORE mutating `--px-per-min` (clean layout; never read
    // `scrollTop` after the write, which would force a synchronous full-grid layout inside rAF).
    const rect = el.getBoundingClientRect();
    const offsetY = anchorY - rect.top - el.clientTop;
    // `scrollTop` lands on whole (device) px: continue from the exact value of the last frame
    // while it was neither clamped nor scrolled away from, so a long pinch does not drift.
    const cur = el.scrollTop;
    const base = pending !== undefined && Math.abs(cur - pending) < 1 ? pending : cur;
    const top = anchoredScrollTop(base, offsetY, o.axisTop(), from, to, o.axis?.());
    o.set(to);
    el.scrollTop = top;
    pending = top;
    clearTimeout(endTimer);
    endTimer = setTimeout(() => {
      endTimer = undefined;
      pending = undefined;
      o.onEnd(o.get());
    }, END_MS);
  };

  const request = (px: number, clientY: number) => {
    if (!enabled()) return;
    want = clamp(px);
    anchorY = clientY;
    if (!frame) frame = requestAnimationFrame(apply);
  };

  const onWheel = (e: WheelEvent) => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    if (gestureBase !== undefined) return; // Safari's own pinch is already zooming
    const unit = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : e.deltaMode === WheelEvent.DOM_DELTA_PAGE ? el.clientHeight : 1;
    const delta = Math.max(-WHEEL_STEP_MAX, Math.min(WHEEL_STEP_MAX, e.deltaY * unit));
    request((want ?? o.get()) * Math.exp(-delta * WHEEL_RATE), e.clientY);
  };

  const onGestureStart = (e: Event) => {
    e.preventDefault();
    gestureBase = o.get();
  };
  const onGestureChange = (e: Event) => {
    e.preventDefault();
    const g = e as GestureEvent;
    request((gestureBase ?? o.get()) * g.scale, g.clientY);
  };
  const onGestureEnd = (e: Event) => {
    e.preventDefault();
    gestureBase = undefined;
  };

  const distance = () => {
    const [a, b] = [...touches.values()];
    return Math.hypot(a!.x - b!.x, a!.y - b!.y);
  };
  const centreY = () => {
    const [a, b] = [...touches.values()];
    return (a!.y + b!.y) / 2;
  };
  const onPointerDown = (e: PointerEvent) => {
    if (e.pointerType !== "touch") return;
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    pinch = touches.size === 2 ? { dist: Math.max(1, distance()), px: o.get() } : undefined;
  };
  const onPointerMove = (e: PointerEvent) => {
    const t = touches.get(e.pointerId);
    if (!t) return;
    t.x = e.clientX;
    t.y = e.clientY;
    if (!pinch) return;
    e.preventDefault();
    request((pinch.px * distance()) / pinch.dist, centreY());
  };
  const onPointerUp = (e: PointerEvent) => {
    if (!touches.delete(e.pointerId)) return;
    pinch = undefined;
  };

  // The wheel listener (above): always, or in WebKit while Ctrl or ⌘ is down.
  let wheeling = false;
  const wheelOn = (on: boolean) => {
    if (on === wheeling) return;
    wheeling = on;
    if (on) el.addEventListener("wheel", onWheel, { passive: false });
    else el.removeEventListener("wheel", onWheel);
  };
  // A modifier's own keydown may not carry its flag (WebKit), and its keyup still may: read the key too.
  const held = (e: KeyboardEvent, key: string) => (key === "Control" ? e.metaKey : key === "Meta" ? e.ctrlKey : e.ctrlKey || e.metaKey);
  const onKey = (e: KeyboardEvent) =>
    wheelOn(e.type === "keydown" ? e.key === "Control" || e.key === "Meta" || e.ctrlKey || e.metaKey : held(e, e.key));
  const onBlur = () => wheelOn(false);
  if (PINCH_IS_GESTURE) {
    // Captured: a handler below (a popover's) may stop a key's propagation.
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("keyup", onKey, true);
    window.addEventListener("blur", onBlur);
  } else {
    wheelOn(true);
  }

  const listeners: [string, EventListener][] = [
    ["gesturestart", onGestureStart],
    ["gesturechange", onGestureChange],
    ["gestureend", onGestureEnd],
    ["pointerdown", onPointerDown as EventListener],
    ["pointermove", onPointerMove as EventListener],
    ["pointerup", onPointerUp as EventListener],
    ["pointercancel", onPointerUp as EventListener],
  ];
  for (const [type, fn] of listeners) el.addEventListener(type, fn, { passive: false });
  return () => {
    for (const [type, fn] of listeners) el.removeEventListener(type, fn);
    wheelOn(false);
    window.removeEventListener("keydown", onKey, true);
    window.removeEventListener("keyup", onKey, true);
    window.removeEventListener("blur", onBlur);
    cancelAnimationFrame(frame);
    // A zoom that ended less than END_MS ago is still reported, so its value is not lost.
    if (endTimer !== undefined) {
      clearTimeout(endTimer);
      o.onEnd(o.get());
    }
  };
}
