import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-svelte";
import "../../ui/fonts.css";
import "../../ui/tokens.css";
import CardTime from "./CardTime.svelte";

// The time range under a calendar card's title (UX polish 5, as TickTick): 12 px and muted, the whole range or none,
// never cut. Its container stands for the card's text box (the title's 20 px line and the time's): sized here by hand.
// Chromium and WebKit (`browser-webkit`).

type Props = { start: string; end?: string; alone?: boolean };

async function setup(width: number, height: number, props: Props = { start: "1:45 PM", end: "6:15 PM" }) {
  await document.fonts.load('12px "Inter Variable"');
  const screen = await render(CardTime, { props });
  const box = screen.container as HTMLElement;
  box.style.cssText = `container-type: size; width: ${width}px; height: ${height}px; font-family: var(--font-sans)`;
  const time = box.querySelector<HTMLElement>(".time")!;
  /** The range's parts on the lines the time box shows (a part wrapped onto its clipped line is not shown). */
  const shown = () => {
    if (getComputedStyle(time).display === "none") return [];
    const bottom = time.getBoundingClientRect().bottom;
    return [...time.querySelectorAll<HTMLElement>(".range > span")].filter((p) => p.getBoundingClientRect().top < bottom - 1).map((p) => p.textContent);
  };
  /** The line of each part (14 px lines; a glyph box may stick a pixel out of its line). */
  const lines = () => [...time.querySelectorAll<HTMLElement>(".range > span")].map((p) => Math.round((p.getBoundingClientRect().top - time.getBoundingClientRect().top) / 14) || 0);
  return { box, time, shown, lines };
}

describe("CardTime", () => {
  it("is 12 px and muted, one 14 px line: the whole range when it fits", async () => {
    const { time, shown, lines } = await setup(200, 34);
    expect(getComputedStyle(time).fontSize).toBe("12px");
    expect(getComputedStyle(time).height).toBe("14px");
    expect(getComputedStyle(time).textOverflow).not.toBe("ellipsis");
    expect(shown()).toEqual(["1:45 PM", "–6:15 PM"]);
    expect(lines()).toEqual([0, 0]);
    const probe = document.createElement("div");
    probe.style.color = "var(--muted-foreground)";
    document.body.append(probe);
    expect(getComputedStyle(time).color).toBe(getComputedStyle(probe).color);
    probe.remove();
  });

  it("takes `--time-color` (light on a cover photo)", async () => {
    const { box, time } = await setup(200, 34);
    box.style.setProperty("--time-color", "rgb(255 255 255 / 0.86)");
    expect(getComputedStyle(time).color).toBe("rgba(255, 255, 255, 0.86)");
  });

  it("hides under the title's line when there is no room for its own", async () => {
    const { time, shown } = await setup(200, 33);
    expect(getComputedStyle(time).display).toBe("none");
    expect(shown()).toEqual([]);
  });

  it("with room for one time line, a range wider than the box shows nothing, never a part of it", async () => {
    const { shown } = await setup(70, 40);
    expect(shown()).toEqual([]);
  });

  it("with room for two time lines, a range wider than the box breaks between its parts, each whole", async () => {
    const { shown, lines } = await setup(70, 48);
    expect(shown()).toEqual(["1:45 PM", "–6:15 PM"]);
    expect(lines()).toEqual([0, 1]);
  });

  it("a box narrower than the widest part stays all-or-nothing on one line, however tall", async () => {
    const { shown } = await setup(55, 200);
    expect(shown()).toEqual([]);
  });

  it("alone (a drawn slot's ghost, no title above): the same rules from the box's top", async () => {
    expect((await setup(200, 14, { start: "1:45 PM", end: "6:15 PM", alone: true })).shown()).toEqual(["1:45 PM", "–6:15 PM"]);
    expect((await setup(200, 13, { start: "1:45 PM", end: "6:15 PM", alone: true })).shown()).toEqual([]);
    const two = await setup(70, 28, { start: "1:45 PM", end: "6:15 PM", alone: true });
    expect(two.shown()).toEqual(["1:45 PM", "–6:15 PM"]);
    expect(two.lines()).toEqual([0, 1]);
  });

  it("a range of no length shows its start alone", async () => {
    const { shown } = await setup(200, 34, { start: "9:00 AM" });
    expect(shown()).toEqual(["9:00 AM"]);
  });
});
