import { isNotch } from "./demo-frame";
import { toCentre } from "./reveal";

// The demo comes into the middle of the screen by itself (owner 2026-12-19): a visitor who scrolls to it and slows down is
// carried the rest of the way, at the speed they had. It only ever goes on in the direction of their scroll, so it never pulls
// anyone back, holds no one at the demo, and gives way to the next wheel, touch, press or key.

/** Less of the demo than this on the screen, and the visitor is not at it yet. */
const SEEN = 0.25;
/** A fast scroll that slows down to this (px a frame) is ending: the glide takes over while the page still moves. */
const SLOW = 6;
const FAST = 24;
/** No scroll for this long is the end of one (a finger's, a mouse wheel's notches). */
const REST_MS = 160;
/** This many slow steps in a row are a swing running out; fewer may be a hand about to turn back. */
const SLOW_STEPS = 5;
/** A step of the glide is never longer than this (s): a frame the page lost is a slower moment, not a jump. */
const STEP = 1 / 30;
/** How hard the page is drawn to its place (1/s): about 0.8 s to come to rest. */
const PULL = 6.5;

/**
 * How far the page has to go to bring `top`..`bottom` to the middle of a window `height` px high when it was scrolled in the
 * direction `dir` (1 down, -1 up): 0 when the demo is hardly seen yet or lies behind.
 */
export function wayTo(dir: number, top: number, bottom: number, height: number): number {
  const seen = Math.min(bottom, height) - Math.max(top, 0);
  if (seen < (bottom - top) * SEEN) return 0;
  const by = toCentre(top, bottom, height);
  return Math.sign(by) === dir && Math.abs(by) > 1 ? by : 0;
}

/** What is left of `way` after `t` seconds, starting at `speed` px/s towards it: a spring with no swing past the end. */
export function leftOf(way: number, speed: number, t: number): number {
  // Faster than this at the start and it would pass its place.
  const v = Math.sign(way) * Math.min(Math.abs(speed), PULL * Math.abs(way));
  return (way + (PULL * way - v) * t) * Math.exp(-PULL * t);
}

export interface Settle {
  /** A wheel over the demo's own window; true: what is left of the scroll that brought the visitor here, to be dropped. */
  wheel(e: WheelEvent): boolean;
  /** Glides the page by `by` px; it gives way as the settling does. */
  go(by: number): void;
  stop(): void;
}

/** Watches the page's scroll and settles it on `place()` (from the window's top), unless `off()`. */
export function settleOn(place: () => { top: number; bottom: number }, off: () => boolean): Settle {
  let y = window.scrollY;
  let dir = 0;
  let fastest = 0;
  let slow = 0;
  let speed = 0;
  let rest = 0;
  let frame = 0;
  let gliding = false;
  let touching = false;
  /** The last wheel's size: the rest of a trackpad's swing only gets smaller. */
  let swing = 0;
  let swungAt = 0;
  /** A mouse wheel scrolls: each notch is a scroll of its own, over when the next one does not come. */
  let notches = false;

  const stop = () => {
    cancelAnimationFrame(frame);
    clearTimeout(rest);
    gliding = false;
    fastest = 0;
    y = window.scrollY;
  };
  const start = () => {
    if (window.scrollY !== y) return; // the page went on and its scroll is not heard yet (a busy moment): no rest here
    const { top, bottom } = place();
    const way = touching || off() ? 0 : wayTo(dir, top, bottom, window.innerHeight);
    fastest = 0;
    if (way) glide(way, dir * speed * 60);
  };
  const glide = (way: number, v: number) => {
    stop();
    gliding = true;
    const end = window.scrollY + way;
    let at = window.scrollY;
    let last = performance.now();
    let t = 0;
    const step = (now: number) => {
      if (Math.abs(window.scrollY - at) > 1) return stop(); // moved by another hand (the scrollbar): the page is the visitor's
      t += Math.min(STEP, Math.max(0, (now - last) / 1000));
      last = now;
      const left = leftOf(way, v, t);
      window.scrollTo({ top: Math.abs(left) < 0.5 ? end : end - left, behavior: "instant" });
      at = window.scrollY;
      if (Math.abs(left) < 0.5) stop();
      else frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
  };
  const go = (by: number) => {
    const end = document.documentElement.scrollHeight - window.innerHeight;
    const way = Math.min(end, Math.max(0, window.scrollY + by)) - window.scrollY;
    if (Math.abs(way) < 1) return;
    dir = Math.sign(way);
    glide(way, 0);
  };

  window.addEventListener(
    "scroll",
    () => {
      if (gliding) return;
      const by = window.scrollY - y;
      y = window.scrollY;
      if (!by) return;
      if (Math.sign(by) !== dir) fastest = 0;
      dir = Math.sign(by);
      speed = Math.abs(by);
      fastest = Math.max(fastest, speed);
      clearTimeout(rest);
      slow = speed < SLOW ? slow + 1 : 0;
      if (!notches && fastest > FAST && slow >= SLOW_STEPS) start();
      else {
        rest = window.setTimeout(() => {
          speed = 0;
          start();
        }, REST_MS);
      }
    },
    { passive: true },
  );

  const wheel = (e: WheelEvent) => {
    const size = Math.abs(e.deltaY);
    notches = isNotch(e);
    // After a pause any wheel is a new one.
    const more = notches || e.timeStamp - swungAt > REST_MS || size > swing + 3 || Math.sign(e.deltaY) === -dir;
    swing = size;
    swungAt = e.timeStamp;
    if (gliding && more) stop();
    return gliding;
  };
  window.addEventListener("wheel", wheel, { passive: true });
  window.addEventListener("pointerdown", stop, { passive: true });
  window.addEventListener("keydown", stop);
  window.addEventListener("touchstart", () => ((touching = true), stop()), { passive: true });
  for (const type of ["touchend", "touchcancel"]) window.addEventListener(type, () => (touching = false), { passive: true });
  return { wheel, go, stop };
}
