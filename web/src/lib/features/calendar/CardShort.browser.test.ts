import { afterEach, describe, expect, it } from "vitest";
import "../../ui/tokens.css";
import { indexedEngine, mountCalendar, reactiveView, timed, today } from "../../../../test/calendar-harness";
import { MIN_PX_PER_MIN } from "../../model/calendar-view";

// A short card at every zoom (owner 2026-12-16): its layout follows its height continuously, so the title's line is never
// clipped and nothing jumps between fixed layouts while zooming; it is never drawn under the title's line at its smallest
// (1rem); and where that minimum reaches the next card of its column, it lies over that card. Zoom is the `.body`'s
// `--px-per-min`, as the pinch writes it (nothing re-renders).

let unmount: (() => void) | undefined;
afterEach(() => {
  unmount?.();
  unmount = undefined;
});

async function mountShort() {
  const now = today();
  // A quarter at 10:00 and a two-hour task right after it, in one column.
  const m = await mountCalendar(indexedEngine([timed("t1", now, 600, 15), timed("t3", now, 615, 120)]), reactiveView({ view: "day" }));
  unmount = m.unmount;
  await m.untilQuiet();
  const body = m.el.querySelector<HTMLElement>(".body")!;
  const card = (id: string) => m.el.querySelector<HTMLElement>(`.card[data-key="${id}"]`)!;
  const zoom = (px: number) => body.style.setProperty("--px-per-min", String(px));
  return { card, zoom };
}

const rem = () => parseFloat(getComputedStyle(document.documentElement).fontSize);
const mid = (r: DOMRect) => (r.top + r.bottom) / 2;

describe("a short card", () => {
  it("keeps its title's line whole and centred, the checkbox on it, at every zoom", async () => {
    const { card, zoom } = await mountShort();
    const c = card("t1");
    zoom(4);
    // The full line and its inset above and below, on a tall card.
    const line = parseFloat(getComputedStyle(c.querySelector(".open")!).lineHeight);
    const inset = c.querySelector(".text")!.getBoundingClientRect().top - c.getBoundingClientRect().top;
    for (let px = MIN_PX_PER_MIN; px <= 2.5; px += 0.05) {
      zoom(px);
      const box = c.getBoundingClientRect();
      const letters = document.createRange();
      letters.selectNodeContents(c.querySelector(".title")!);
      const title = letters.getBoundingClientRect();
      const check = c.querySelector<HTMLElement>(".check")!;
      const at = `at ${px.toFixed(2)} px a minute (card ${box.height.toFixed(1)} px)`;
      expect(box.height, at).toBeGreaterThanOrEqual(rem() - 0.01);
      // The title is whole: its letters inside the card (to the pixel they stand on) and inside the line, which clips them.
      expect(title.top, at).toBeGreaterThanOrEqual(box.top - 0.5);
      expect(title.bottom, at).toBeLessThanOrEqual(box.bottom + 0.5);
      expect(c.querySelector(".title")!.getBoundingClientRect().height, at).toBeCloseTo(line, 1);
      // Centred while the card is too short for the full inset above and below it.
      if (box.height <= line + 2 * inset) expect(Math.abs(mid(title) - mid(box)), at).toBeLessThanOrEqual(1);
      // The checkbox is always there, centred on the title.
      expect(getComputedStyle(check).display, at).not.toBe("none");
      const r = check.querySelector("input")!.getBoundingClientRect();
      expect(r.top, at).toBeGreaterThanOrEqual(box.top - 0.01);
      expect(r.bottom, at).toBeLessThanOrEqual(box.bottom + 0.01);
      expect(Math.abs(mid(r) - mid(title)), at).toBeLessThanOrEqual(1);
    }
  });

  it("lies over the next card of its column where its minimum height reaches it, a band of the grid's colour under it", async () => {
    const { card, zoom } = await mountShort();
    zoom(MIN_PX_PER_MIN);
    const short = card("t1");
    const next = card("t3");
    expect(short.classList.contains("raised")).toBe(true);
    expect(next.classList.contains("raised")).toBe(false);
    const title = short.querySelector(".title")!.getBoundingClientRect();
    // The next card starts under the short one's title, which still shows whole: the short card is on top.
    expect(next.getBoundingClientRect().top).toBeLessThan(title.bottom);
    expect(document.elementFromPoint(title.left + 20, title.bottom - 2)?.closest(".card")).toBe(short);
    // The gap between them: the grid's own colour (`--background`) as a band under the short card.
    const probe = document.createElement("span");
    probe.style.color = "var(--background)";
    short.append(probe);
    const background = getComputedStyle(probe).color;
    probe.remove();
    expect(getComputedStyle(short).boxShadow.startsWith(background)).toBe(true);
  });
});
