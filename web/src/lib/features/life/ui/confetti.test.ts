import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { confetti } from './confetti';

let frames: FrameRequestCallback[];
const painted = vi.fn();
const context = new Proxy({} as CanvasRenderingContext2D, { get: (_, name) => (name === 'clearRect' ? () => {} : painted), set: () => true });
const canvas = (found: CanvasRenderingContext2D | null = context) => ({ width: 0, height: 0, getContext: () => found }) as unknown as HTMLCanvasElement;

beforeEach(() => {
  frames = [];
  painted.mockClear();
  vi.stubGlobal('devicePixelRatio', 2);
  vi.stubGlobal('innerWidth', 800);
  vi.stubGlobal('innerHeight', 600);
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  vi.stubGlobal('requestAnimationFrame', (frame: FrameRequestCallback) => frames.push(frame));
  vi.stubGlobal('cancelAnimationFrame', () => (frames = []));
});
afterEach(() => vi.unstubAllGlobals());

it('falls until the last piece is down, then stops drawing', () => {
  const sheet = canvas();
  confetti(sheet);
  expect([sheet.width, sheet.height]).toEqual([1600, 1200]);
  let drawn = 0;
  while (frames.length && drawn < 2000) {
    frames.shift()!(0);
    drawn++;
  }
  expect(drawn).toBeGreaterThan(60);
  expect(drawn).toBeLessThan(2000);
  expect(painted).toHaveBeenCalled();
});

it('can be stopped halfway', () => {
  const stop = confetti(canvas());
  expect(frames).toHaveLength(1);
  stop();
  expect(frames).toHaveLength(0);
});

it('stays away when a person asked for less motion, or without a canvas', () => {
  confetti(canvas(null))();
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  confetti(canvas())();
  expect(frames).toHaveLength(0);
  expect(painted).not.toHaveBeenCalled();
});
