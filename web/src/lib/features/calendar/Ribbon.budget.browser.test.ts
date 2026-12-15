import { describe, expect, it } from "vitest";
import { server } from "vitest/browser";
import {
  DAYS,
  frames,
  freeScroll,
  installRibbonHarness,
  mountRibbon,
  nextFrame,
  offEdge,
  recordFrames,
  START,
  untilQuiet,
  type Load,
} from "../../../../test/ribbon-harness";
import { EDGE_PX } from "../../model/ribbon";

// The ribbon gate's frame budgets (spec M3a §9.1: criteria 1 and 2). Chromium only, where headless
// frame timing is trustworthy, and alone: this file is the `browser-budget` project
// (`fileParallelism: false`, run by `pnpm test:budget`), because parallel browser-test load made
// them flake (controller ruling P8). The correctness criteria are in `Ribbon.browser.test.ts`.

const CHROMIUM = server.browser === "chromium";
const MAX_FRAME_MS = 20;
/**
 * Criterion 2's start allowance, the owner's ruling G3 (Task 1 gate, round 2): the first two frames
 * of a zoom gesture may miss one vsync (≤ 34 ms); every later frame is ≤ MAX_FRAME_MS. The first
 * zoom step after a pause costs ~9–14 ms of layout against ~2 ms steady (it recurs after idle, a
 * scroll or a mount), so frame #0 or #1 lands at ~33 ms in headless Chromium.
 */
const ZOOM_START_FRAMES = 2;
const ZOOM_START_MAX_FRAME_MS = 34;
/**
 * The load the frame budgets bind at: the spec's 500 tasks in the visible week (§10.2), owner's
 * ruling P25 (Task 12). The dense load (72 cards on every rendered day, ~1500 in the DOM, ruling
 * G2) stays a stress run: it prints its frames and checks correctness (alignment, no card
 * re-rendered) but not the frame times, which miss at that load (Task 12 report).
 */
const binding = (load: Load) => load === "visibleWeek";

installRibbonHarness();

describe("Ribbon frame budgets", () => {
  it.runIf(CHROMIUM).each<Load>(["dense", "visibleWeek"])("(1) %s: a 30-day scroll and a smooth period jump keep every frame ≤ 20 ms (binding at visibleWeek)", async (load) => {
    const m = await mountRibbon(load);
    const stop = recordFrames();
    await freeScroll(m.el, 30 * m.colW + m.colW / 3, 120);
    await untilQuiet();
    const scrolled = stop();
    expect(m.ribbon.leftDay()).toBe(START + 30);
    expect(offEdge(m)).toBeLessThanOrEqual(EDGE_PX);

    const left = m.ribbon.leftDay();
    const stopJump = recordFrames();
    m.ribbon.scrollToDay(left + DAYS, true);
    await untilQuiet();
    const jumped = stopJump();
    expect(m.ribbon.leftDay()).toBe(left + DAYS);
    expect(offEdge(m)).toBeLessThanOrEqual(EDGE_PX);

    const max = Math.max(...scrolled, ...jumped);
    console.info(`${load} scroll: ${scrolled.length} frames, jump: ${jumped.length} frames, max ${max.toFixed(1)} ms`);
    expect(scrolled.length).toBeGreaterThan(60);
    expect(jumped.length).toBeGreaterThan(10);
    if (binding(load)) expect(max).toBeLessThanOrEqual(MAX_FRAME_MS);
  });

  it.runIf(CHROMIUM).each<Load>(["dense", "visibleWeek"])("(2) %s: a zoom 1 → 4 → the floor re-renders no card and keeps its first two frames ≤ 34 ms, every later frame ≤ 20 ms (binding at visibleWeek)", async (load) => {
    const m = await mountRibbon(load);
    const cards = m.el.querySelector(".grid")!;
    const mutations: MutationRecord[] = [];
    const observer = new MutationObserver((r) => mutations.push(...r));
    observer.observe(cards, { subtree: true, childList: true, attributes: true, characterData: true });
    const box = m.el.getBoundingClientRect();
    const wheel = (deltaY: number) =>
      m.el.dispatchEvent(
        new WheelEvent("wheel", { deltaY, ctrlKey: true, clientX: box.left + 600, clientY: box.top + 400, bubbles: true, cancelable: true }),
      );
    const stop = recordFrames();
    while (m.px() < 4) {
      wheel(-4);
      await nextFrame();
    }
    // Out until the scale stops falling: the floor (the day fills the grid).
    for (let was = Infinity; m.px() < was; ) {
      was = m.px();
      wheel(4);
      await nextFrame();
    }
    await frames(2);
    const deltas = stop();
    observer.disconnect();
    const max = Math.max(...deltas);
    const slow = deltas.flatMap((d, i) => (d > MAX_FRAME_MS ? [`#${i} ${d.toFixed(1)} ms`] : []));
    console.info(`${load} zoom: ${deltas.length} frames, max ${max.toFixed(1)} ms, over budget [${slow.join(", ")}], first 3 [${deltas
        .slice(0, 3)
        .map((d) => d.toFixed(1))
        .join(", ")}], ${mutations.length} mutations`);
    expect(m.px()).toBeCloseTo(Math.max(0.25, (m.el.clientHeight - m.axisTop()) / 1440), 5);
    expect(deltas.length).toBeGreaterThan(60);
    if (binding(load)) {
      expect(Math.max(...deltas.slice(0, ZOOM_START_FRAMES))).toBeLessThanOrEqual(ZOOM_START_MAX_FRAME_MS);
      expect(Math.max(...deltas.slice(ZOOM_START_FRAMES))).toBeLessThanOrEqual(MAX_FRAME_MS);
    }
    expect(mutations).toHaveLength(0);
    // The variable lives on the grid body alone: a card below it sees the initial value.
    expect(getComputedStyle(m.el.querySelector(".card")!).getPropertyValue("--px-per-min").trim()).toBe("1");
  });
});
