import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import type { SeatedMascotHandle } from "../mascot/index";
import { dressTiles } from "./theme-mascots";

// The theme tiles' mascots with the 3D engine faked: which tiles get one, what moves them, and that all of it goes again.

type Engine = Awaited<ReturnType<NonNullable<Parameters<typeof dressTiles>[1]>>>;

let grid: HTMLElement;
let undress = () => {};
beforeEach(async () => {
  await page.viewport(1200, 800);
  grid = document.createElement("div");
  grid.innerHTML = ["dark", "paper"]
    .map((id) => `<button data-theme-tile="${id}" style="padding: 20px"><span class="swatch" style="position: relative; display: block; width: 56px; height: 56px"></span>${id}</button>`)
    .join("");
  document.body.append(grid);
});
afterEach(() => {
  undress();
  grid.remove();
});

function engine(over: Partial<Engine> = {}) {
  const mascots: Record<string, { hop: ReturnType<typeof vi.fn>; setHovered: ReturnType<typeof vi.fn>; dispose: ReturnType<typeof vi.fn> }> = {};
  const stage = { seat: () => ({ hovered: false }), dispose: vi.fn() };
  let lose = () => {};
  const fake = {
    isSoftwareWebGL: () => false,
    createMascotStage: (onLost?: () => void) => {
      lose = onLost ?? lose;
      return stage;
    },
    loadMascotTheme: () => Promise.resolve(),
    mountMascot3D: (_slot: HTMLElement, id: string) => {
      const m = { hop: vi.fn(), setHovered: vi.fn(), dispose: vi.fn(), look: vi.fn(), blink: vi.fn() };
      mascots[id] = m;
      return m as unknown as SeatedMascotHandle;
    },
    ...over,
  } as unknown as Engine;
  return { load: vi.fn(() => Promise.resolve(fake)), mascots, stage, lose: () => lose() };
}
const actors = () => grid.querySelectorAll(".swatch > .theme-actor").length;

it("every tile gets its theme's mascot: the hovered one is told, a click hops; undress takes all out and frees the stage", async () => {
  const e = engine();
  undress = dressTiles(grid, e.load);
  await expect.poll(actors).toBe(2);
  const dark = grid.querySelector<HTMLElement>('[data-theme-tile="dark"]')!;
  await userEvent.hover(dark);
  await expect.poll(() => e.mascots.dark!.setHovered.mock.lastCall?.[0]).toBe(true);
  expect(e.mascots.paper!.setHovered).not.toHaveBeenCalledWith(true);
  await userEvent.click(dark);
  expect(e.mascots.dark!.hop).toHaveBeenCalledOnce();
  undress();
  expect(actors()).toBe(0);
  expect(e.mascots.dark!.dispose).toHaveBeenCalledOnce();
  expect(e.stage.dispose).toHaveBeenCalledOnce();
});

it("a theme whose chunk does not load keeps its picture, the others still get theirs", async () => {
  const e = engine({ loadMascotTheme: (id: string | null) => (id === "dark" ? Promise.reject(new Error("offline")) : Promise.resolve()) } as Partial<Engine>);
  undress = dressTiles(grid, e.load);
  await expect.poll(actors).toBe(1);
  expect(Object.keys(e.mascots)).toEqual(["paper"]);
});

it("a lost context brings the pictures back; no GPU never leaves them", async () => {
  const e = engine();
  undress = dressTiles(grid, e.load);
  await expect.poll(actors).toBe(2);
  e.lose();
  expect(actors()).toBe(0);
  const none = engine({ isSoftwareWebGL: () => true });
  undress = dressTiles(grid, none.load);
  await new Promise((r) => setTimeout(r, 100));
  expect(actors()).toBe(0);
});

it("a narrow window does not even load the engine", async () => {
  await page.viewport(390, 800);
  const e = engine();
  undress = dressTiles(grid, e.load);
  await new Promise((r) => setTimeout(r, 50));
  expect(e.load).not.toHaveBeenCalled();
});
