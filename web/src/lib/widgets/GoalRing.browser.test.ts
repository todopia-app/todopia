import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-svelte";
import GoalRing from "./GoalRing.svelte";

// The progress ring (goals spec §6.1): the arc is `progress` of the circle; decorative.

const arc = async (progress: number) => {
  const { container } = await render(GoalRing, { props: { progress, color: "green", size: 18 } });
  const svg = container.querySelector("svg")!;
  const [track, bar] = svg.querySelectorAll("circle");
  const [drawn, whole] = bar!.getAttribute("stroke-dasharray")!.split(" ").map(Number);
  return { svg, track: track!, bar: bar!, share: drawn! / whole! };
};

describe("GoalRing", () => {
  it("draws progress of the circle and hides itself from assistive technology", async () => {
    for (const p of [0, 0.25, 1]) expect((await arc(p)).share).toBeCloseTo(p);
    expect((await arc(0.5)).svg.getAttribute("aria-hidden")).toBe("true");
  });

  it("takes its hue's ink for the arc and the muted token for the track", async () => {
    const { bar, track } = await arc(0.5);
    expect(bar.getAttribute("stroke")).toBe("var(--pop-green-ink)");
    expect(track.getAttribute("stroke")).toBe("var(--muted)");
  });

  it("carries no Tailwind utility name, whose global rule would draw a square around the circle", async () => {
    const { svg } = await arc(0.5);
    // `ring` is Tailwind's 1px box-shadow utility: a scoped `.ring` class also picks it up.
    expect(svg.classList.contains("ring")).toBe(false);
  });
});
