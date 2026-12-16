// The press / drag / click core (M2b spec §5.4), pure and DOM-free. The sidebar's drag layer
// (widgets/drag) feeds it pointer samples; M3's calendar reuses it. Foundation §9.2's creating /
// moving / resizing states are what the caller makes of `dragging` depending on where the press
// started, not extra states here. It knows nothing about rows.

export type PointerKind = "mouse" | "pen" | "touch";

export type GestureEvent =
  /**
   * `hold` (touch only, default true): the press starts with a hold and a move past the slop before
   * it is a scroll. False: the press drags after `MOVE_THRESHOLD` like a mouse and never scrolls
   * (the calendar's lifted card and handles, whose `touch-action: none` keeps the browser from
   * scrolling; M3b §5.3).
   */
  | { type: "down"; x: number; y: number; t: number; pointer: PointerKind; hold?: boolean }
  | { type: "move"; x: number; y: number; t: number }
  | { type: "up"; x: number; y: number; t: number }
  /** The DOM layer sends one when the touch hold may have elapsed (it owns the timer). */
  | { type: "tick"; t: number }
  /** Esc, pointercancel, lost capture. */
  | { type: "cancel" };

export type GestureOutput =
  | { kind: "none" }
  | { kind: "start"; x: number; y: number }
  /** `dx` / `dy` are relative to the down point. */
  | { kind: "drag"; x: number; y: number; dx: number; dy: number }
  | { kind: "drop"; x: number; y: number }
  | { kind: "click" }
  | { kind: "cancel" }
  /** A touch moved past the slop before the hold: the browser scrolls, no gesture (back to idle). */
  | { kind: "scroll" };

/** Mouse and pen: the press becomes a drag after moving further than this (px). */
export const MOVE_THRESHOLD = 4;
/** Touch: the press becomes a drag after being held this long (ms). */
export const TOUCH_HOLD_MS = 300;
/** How long a calendar drag from the grid rests on the header before it takes it (owner 2026-12-16): a lift that overshoots does not. */
export const HEADER_HOLD_MS = 350;
/** Touch: moving further than this (px) before the hold is a scroll. */
export const TOUCH_SLOP = 8;

export type GestureState = "idle" | "pressing" | "dragging";

const NONE: GestureOutput = { kind: "none" };

export function createGesture(): { readonly state: GestureState; send(e: GestureEvent): GestureOutput } {
  let state: GestureState = "idle";
  /** The press waits for the touch hold (a touch press without `hold: false`). */
  let holds = false;
  let downX = 0;
  let downY = 0;
  let downT = 0;
  let lastX = 0;
  let lastY = 0;

  const start = (): GestureOutput => {
    state = "dragging";
    return { kind: "start", x: lastX, y: lastY };
  };

  return {
    get state() {
      return state;
    },
    send(e) {
      switch (e.type) {
        case "down":
          if (state !== "idle") return NONE; // a second pointer never restarts a press
          state = "pressing";
          holds = e.pointer === "touch" && e.hold !== false;
          downX = lastX = e.x;
          downY = lastY = e.y;
          downT = e.t;
          return NONE;
        case "move": {
          if (state === "idle") return NONE;
          lastX = e.x;
          lastY = e.y;
          const dx = e.x - downX;
          const dy = e.y - downY;
          if (state === "dragging") return { kind: "drag", x: e.x, y: e.y, dx, dy };
          const dist = Math.hypot(dx, dy);
          if (holds) {
            if (e.t - downT >= TOUCH_HOLD_MS) return start(); // the hold elapsed before its tick ran
            if (dist > TOUCH_SLOP) {
              state = "idle";
              return { kind: "scroll" };
            }
            return NONE;
          }
          return dist > MOVE_THRESHOLD ? start() : NONE;
        }
        case "tick":
          if (state === "pressing" && holds && e.t - downT >= TOUCH_HOLD_MS) return start();
          return NONE;
        case "up": {
          const was = state;
          state = "idle";
          if (was === "pressing") return { kind: "click" };
          if (was === "dragging") return { kind: "drop", x: e.x, y: e.y };
          return NONE;
        }
        case "cancel": {
          const was = state;
          state = "idle";
          return was === "dragging" ? { kind: "cancel" } : NONE;
        }
      }
    },
  };
}
