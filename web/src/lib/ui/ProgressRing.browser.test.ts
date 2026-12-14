import { afterEach, describe, expect, it } from "vitest";
import { render } from "vitest-browser-svelte";
import "./tokens.css";
import ProgressRing from "./ProgressRing.svelte";

// The ring stays a true circle (`rx: 50%`, `border-radius: var(--radius-full)`) regardless of the theme's
// `--radius-control` corner (quiet-ui polish: Default's 10px control corner no longer squares the day/subtask ring).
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
  it("is a circle from 12 o'clock with a round backdrop", async () => {
    const f = await fill(1, 4);
    expect(getComputedStyle(f).rx).toBe("50%");
    near(f.getPointAtLength(0), 7, 1.5); // the top centre
    expect(parseFloat(getComputedStyle(f.closest(".progress-ring")!).borderRadius)).toBeGreaterThanOrEqual(999);
  });

  it("stays a circle even under a square control corner", async () => {
    root.style.setProperty("--radius-control", "0.25rem");
    const f = await fill(1, 4);
    expect(getComputedStyle(f).rx).toBe("50%");
    near(f.getPointAtLength(0), 7, 1.5);
    expect(parseFloat(getComputedStyle(f.closest(".progress-ring")!).borderRadius)).toBeGreaterThanOrEqual(999);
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
