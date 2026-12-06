// What the calendar adapts to in the browser engine, read once at load.

/**
 * The engine has Safari's `GestureEvent` (WebKit: Safari, iOS). It pinches with `gesture*` events,
 * not with a Ctrl+wheel that no key press announces (`zoom.svelte.ts`), and its CSS scroll
 * snapping lets a finger resting on the trackpad stop a fling (`Ribbon.svelte`). Chromium replaces
 * the momentum with a snap animation of its own that a touch does not stop (owner's Chrome check);
 * Chromium and Firefox therefore settle in JS at rest.
 */
export const HAS_GESTURE_EVENT = typeof globalThis !== "undefined" && "GestureEvent" in globalThis;
