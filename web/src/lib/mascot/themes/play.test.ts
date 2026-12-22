import { describe, expect, it } from "vitest";
import type { MascotThemeDefinition, MascotThemePlugin } from "../types";
import { annTheme } from "./ann";
import { christmasTheme } from "./christmas";
import { createFrameEffects, createFrameInput, createMockHost } from "./compact-test-helpers";
import { espressoTheme } from "./espresso";
import { forestTheme } from "./forest";
import { halloweenTheme } from "./halloween";
import { lavenderTheme } from "./lavender";
import { midnightTheme } from "./midnight";
import { mintTheme } from "./mint";
import { nordicTheme } from "./nordic";
import { oledTheme } from "./oled";
import { oliveTheme } from "./olive";
import { paperTheme } from "./paper";
import { sakuraTheme } from "./sakura";

// Every theme played with hard, the way a visitor of the landing does: a sweep of the pointer, quick clicks all over the
// mascot and beside it (the props), a petting, a drag, minutes of frames, the theme put away in the middle of a trick. No
// trick may throw, and none may leave a number that is none in what is drawn: Three.js draws such a mesh nowhere, silently.
// The tricks themselves are each theme's own tests.

const THEMES: readonly MascotThemeDefinition[] = [
  annTheme, christmasTheme, espressoTheme, forestTheme, halloweenTheme, lavenderTheme, midnightTheme, mintTheme, nordicTheme, oledTheme, oliveTheme, paperTheme, sakuraTheme,
];

const FRAME_MS = 1000 / 60;
const SIZE = 320;

function played(theme: MascotThemeDefinition) {
  const bundle = createMockHost(false);
  const { host } = bundle;
  const plugin: MascotThemePlugin = theme.createPlugin!(host, true);
  let now = 1000;
  let look = { x: 0, y: 0 };
  let dragging = false;
  const frames = (ms: number) => {
    for (const end = now + ms; now < end; now += FRAME_MS) {
      const input = createFrameInput({ now, t: now / 1000, lookX: look.x, lookY: look.y, isHovered: true, isDragging: dragging, activeExpression: host.getExpression() });
      plugin.onFrame(input, createFrameEffects());
    }
  };
  const move = (x: number, y: number) => {
    look = { x: (x / SIZE) * 2 - 1, y: 1 - (y / SIZE) * 2 };
    bundle.dispatchPointerMove(x, y);
    frames(FRAME_MS);
  };
  const drawn = () => {
    const wrong: string[] = [];
    host.scene.updateMatrixWorld(true);
    host.scene.traverse((o) => {
      if (o.matrixWorld.elements.some((n) => !Number.isFinite(n))) wrong.push(`${o.type} ${o.name || o.id}`);
    });
    return wrong;
  };
  return { ...bundle, plugin, frames, move, drawn, click: (n: number, x: number, y: number) => plugin.onClick?.(n, now, x, y), drag: (on: boolean) => (dragging = on), now: () => now };
}

/** Points all over the canvas: the face, the frame, the props at its sides. */
const SPOTS = [0.14, 0.26, 0.38, 0.44, 0.5, 0.56, 0.62, 0.74, 0.86].flatMap((x) => [0.2, 0.34, 0.46, 0.52, 0.58, 0.66, 0.74, 0.86].map((y) => [x * SIZE, y * SIZE] as const));

describe("a theme's mascot played with", () => {
  for (const theme of THEMES) {
    it(`${theme.spec.id}: a sweep, quick clicks everywhere, petting, a spin and a long rest`, () => {
      const m = played(theme);
      try {
        m.plugin.onActivateSpin?.(m.now());
        m.plugin.onPointerEnter?.();
        for (let i = 0; i <= 12; i++) m.move(40 + i * 20, 90 + i * 10);
        let clicks = 0;
        for (const [x, y] of SPOTS) {
          m.plugin.hitTestInteractive?.(x, y);
          m.click(++clicks, x, y);
          m.frames(70);
        }
        expect(m.drawn()).toEqual([]);
        // The same spot again and again: every step of a trick that counts.
        for (let i = 0; i < 12; i++) {
          m.click(++clicks, SIZE / 2, SIZE / 2);
          m.frames(90);
        }
        for (let i = 0; i < 24; i++) m.move(i % 2 ? 110 : 210, 166);
        m.plugin.onNudge?.();
        m.drag(true);
        m.host.spinVel.set(6, 14, 2);
        for (let i = 0; i < 8; i++) {
          m.plugin.onDrag?.(30, -6);
          m.move(160 + i * 14, 160 - i * 3);
        }
        m.drag(false);
        m.frames(4000);
        expect(m.drawn()).toEqual([]);
        m.plugin.onPointerLeave?.();
        m.frames(60_000); // everything resets, regrows and settles
        expect(m.drawn()).toEqual([]);
      } finally {
        m.plugin.dispose();
        m.cleanup();
      }
    });

    it(`${theme.spec.id}: put away in the middle of a trick, it comes back`, () => {
      const m = played(theme);
      try {
        for (let i = 1; i <= 6; i++) m.click(i, SIZE * 0.44, SIZE * 0.4);
        m.frames(120);
        m.plugin.setActive(false, false);
        m.frames(3000);
        m.plugin.setActive(true, false);
        m.click(1, SIZE * 0.44, SIZE * 0.4);
        m.frames(3000);
        expect(m.drawn()).toEqual([]);
      } finally {
        m.plugin.dispose();
        m.cleanup();
      }
    });
  }
});
