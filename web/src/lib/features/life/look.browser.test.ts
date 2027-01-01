import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../../ui/tokens.css";
import "./ui/ui.css";
import { contrastRatio, type Rgba } from "../../ui/contrast";
import { THEMES } from "../../ui/themes/catalog";
import { loadLook, loadScene } from "./look.svelte";

// Every theme's dress can be read (spec 2026-12-31 §6): the colours as the browser works them out, whatever a sheet writes
// them in. WCAG AA for text is 4.5.

const AA = 4.5;
const root = document.documentElement;
let probe: HTMLElement;
let brush: CanvasRenderingContext2D;

/** What `var(--…)` is on a page. */
function colour(token: string): Rgba {
  probe.style.color = "";
  probe.style.color = `var(${token})`;
  brush.clearRect(0, 0, 1, 1);
  brush.fillStyle = getComputedStyle(probe).color;
  brush.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = brush.getImageData(0, 0, 1, 1).data;
  return { r: r! / 255, g: g! / 255, b: b! / 255, a: a! / 255 };
}

beforeAll(() => {
  // As the shell has it: the window wears `life`, the page in it `pp`.
  const shell = document.body.appendChild(document.createElement("div"));
  shell.className = "life";
  shell.innerHTML = '<div class="pp"><i></i></div>';
  probe = shell.querySelector("i")!;
  brush = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
});
afterAll(() => {
  probe.closest(".life")!.remove();
  delete root.dataset.theme;
});

describe.each(THEMES)("$id", ({ id, load, scheme }) => {
  beforeAll(async () => {
    await Promise.all([load?.(), loadLook(id)]);
    root.dataset.theme = id;
    probe.parentElement!.dataset.scheme = scheme;
  });

  it.each([
    ["what is written on the accent", "--on-accent", "--accent"],
    ["the accent as ink on a card", "--accent-ink", "--card"],
    ["the accent as ink on a row", "--accent-ink", "--row"],
    ["words on a card", "--ink", "--card"],
    ["quiet words on a card", "--mut", "--card"],
  ])("%s", (_what, ink, ground) => {
    const [on, under] = [colour(ink), colour(ground)];
    expect(under.a, `${ground} is opaque`).toBe(1);
    expect(on.a, `${ink} is a colour`).toBeGreaterThan(0);
    expect(contrastRatio(on, under), `${ink} on ${ground}`).toBeGreaterThanOrEqual(AA);
  });

  it("has its own scene", async () => {
    expect((await loadScene(id)).default).toBeTypeOf("function");
  });
});
