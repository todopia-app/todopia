import { describe, expect, it } from "vitest";
import { APP, MIN_SCALE, viewOf } from "./camera";

describe("viewOf", () => {
  it("shows the whole app on a stage of its shape", () => {
    expect(viewOf(600 * 1.6, 600, 700, null)).toEqual({ left: 0, top: 0, scale: 0.8, k: 1 });
  });

  it("a phone sees a part at a readable size, around what the scene looks at, never past the app's edges", () => {
    const at = (pan: number) => viewOf(366, 465, pan, null);
    expect(at(600)).toMatchObject({ scale: MIN_SCALE, left: 600 * MIN_SCALE - 183 });
    expect(at(0).left).toBe(0);
    expect(at(APP.width).left).toBeCloseTo(APP.width * MIN_SCALE - 366);
  });

  it("comes close to a point, with the asked width of the app still in view", () => {
    const zoom = { x: 600, y: 375, k: 3, w: 600 };
    const v = viewOf(1200, 750, 0, zoom);
    expect(v.k).toBe(2);
    expect(v).toMatchObject({ scale: 2, left: 600, top: 375 });
    expect(viewOf(1200, 750, 0, { ...zoom, k: 1.5 }).k).toBe(1.5);
  });

  it("a phone looks at the zoom's own point for it; a wide stage does not", () => {
    const zoom = { x: 200, y: 100, k: 1, w: 300, phone: 900 };
    expect(viewOf(366, 465, 0, zoom).left).toBeGreaterThan(viewOf(366, 465, 0, { ...zoom, phone: undefined }).left);
    expect(viewOf(1200, 750, 0, { ...zoom, k: 2 }).left).toBe(viewOf(1200, 750, 0, { ...zoom, k: 2, phone: undefined }).left);
  });
});
