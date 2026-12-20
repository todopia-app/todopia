// Where a logo stands about the mascot (`orbit.ts`), pure: a loose cloud, each logo bobbing on its own.

/** The cloud's half width and half height where there is room, px. */
export const CLOUD = { x: 340, y: 180 } as const;

/** Each logo's place in the cloud, from its middle: −1 … 1 on each axis. None stands where the mascot is. */
const SPOTS = [
  [-0.92, -0.09],
  [-0.62, 0.67],
  [-0.48, -0.83],
  [0.05, -1],
  [0.55, -0.74],
  [0.95, -0.03],
  [0.62, 0.7],
] as const;
/** How far a logo bobs and sways, px. */
const BOB = 9;
const SWAY = 6;

/** The logo `i` at `t` (radians of its slow beat). */
export function spot(i: number, t: number, rx: number, ry: number): { x: number; y: number } {
  const [cx, cy] = SPOTS[i % SPOTS.length]!;
  return {
    x: cx * rx + Math.cos(t * 0.7 + i * 2.3) * SWAY,
    y: cy * ry + Math.sin(t + i * 1.7) * BOB,
  };
}
