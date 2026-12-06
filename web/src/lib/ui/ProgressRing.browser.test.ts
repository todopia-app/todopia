import { afterEach, describe, expect, it } from "vitest";
import { render } from "vitest-browser-svelte";
import "./tokens.css";
import ProgressRing from "./ProgressRing.svelte";

// The ring's shape is the theme's control corner (themes spec, shape tokens; Paper round 2): an SVG rect whose CSS
// `rx` is half of `--radius-control`, clamped by SVG to the half side. A pill corner (Default) draws a circle from
// 12 o'clock, a square one (Paper, 0.25rem) a small square from its top left; `pathLength` keeps the share the same.
// Runs in Chromium and WebKit (the CSS `rx` property and `pathLength` on a rect are the Safari risks).

const root = document.documentElement;
afterEach(() => root.removeAttribute("style"));

async function fill(done: number, total: number): Promise<SVGRectElement> {
  const screen = await render(ProgressRing, { props: { done, total, label: `${done} of ${total}` } });
  return screen.container.querySelector<SVGRectElement>(".ring-fill")!;
}

const near = (p: DOMPoint, x: number, y: number) => {
  expect(p.x).toBeCloseTo(x, 1);
  expect(p.y).toBeCloseTo(y, 1);
};

describe("ProgressRing's shape", () => {
  it("under the default pill corner is a circle from 12 o'clock", async () => {
    const f = await fill(1, 4);
    expect(parseFloat(getComputedStyle(f).rx)).toBeGreaterThanOrEqual(5.5); // clamped to the half side: a circle
    near(f.getPointAtLength(0), 7, 1.5); // the top centre
  });

  it("under a square control corner is a small square from its top left, its backdrop concentric", async () => {
    root.style.setProperty("--radius-control", "0.25rem");
    const f = await fill(1, 4);
    expect(getComputedStyle(f).rx).toBe("2px");
    near(f.getPointAtLength(0), 3.5, 1.5); // the top edge, right after the top-left corner
    expect(getComputedStyle(f.closest(".progress-ring")!).borderRadius).toBe("3.5px");
  });

  it("draws the share through pathLength, whatever the shape", async () => {
    for (const corner of ["624.9375rem", "0.25rem"]) {
      root.style.setProperty("--radius-control", corner);
      const f = await fill(1, 4);
      expect(f.getAttribute("pathLength")).toBe("100");
      expect(f.getAttribute("stroke-dasharray")).toBe("100");
      expect(f.getAttribute("stroke-dashoffset")).toBe("75");
    }
  });
});
