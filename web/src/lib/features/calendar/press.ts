// The press of a calendar card or bar (UX polish 2026-11-19; a micro-sink since 2026-11-21, owner): a pressed card or
// bar sinks in by at most `SINK_PX` on each side, whatever its size, and by at most `SINK_MAX` of a short side. The
// fixed `scale: 0.97` it replaces sank by the box's size: a card zoomed in to ~1000 px moved its checkbox ~16 px
// from under the pointer while the button was down, the release landed beside it and the click reached nothing.
// The scale is per axis (`--sink-x`, `--sink-y`, read by the `:active` rules of `Card` and `HeaderLanes`), measured
// on each press, so the zoom and the window are taken as they are; a press on the checkbox (the card's one input) is
// the checkbox's, not the card's: no sink. One delegated listener on the calendar's box, not one per card.

import type { Attachment } from "svelte/attachments";

/** The most a pressed card or bar moves in from each side, in CSS px. */
export const SINK_PX = 1;

/** The most a pressed card or bar shrinks along one axis, as a share of its length (a short card, a bar's height). */
export const SINK_MAX = 0.02;

/** The scale of one axis of a box `size` px long: at most `SINK_PX` in from each side, at most `SINK_MAX`. */
export function sinkScale(size: number): number {
  return size > 0 ? 1 - Math.min(SINK_MAX, (2 * SINK_PX) / size) : 1;
}

/** On the calendar's box: each `pointerdown` on a card or bar (`[data-task-item]`) sets its `--sink-x` / `--sink-y`. */
export const pressSink: Attachment<HTMLElement> = (box) => {
  const down = (e: PointerEvent): void => {
    const target = e.target instanceof Element ? e.target : null;
    const item = target?.closest<HTMLElement>("[data-task-item]");
    if (!target || !item) return;
    const still = target.closest("input, [data-no-gesture]") !== null;
    // The layout size, not the transformed one (a release still easing back).
    item.style.setProperty("--sink-x", still ? "1" : String(sinkScale(item.offsetWidth)));
    item.style.setProperty("--sink-y", still ? "1" : String(sinkScale(item.offsetHeight)));
  };
  box.addEventListener("pointerdown", down, { capture: true, passive: true });
  return () => box.removeEventListener("pointerdown", down, { capture: true });
};
