import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { onBack } from "./back";

// A phone's back closes the newest layer, once each; with a mouse, or without the browser's `CloseWatcher`, nothing is asked for.

let up: FakeWatcher[];
class FakeWatcher {
  onclose: (() => void) | null = null;
  constructor() {
    up.push(this);
  }
  destroy() {
    up = up.filter((w) => w !== this);
  }
}
/** The browser's back: the newest watcher hears it and is spent; false: the page is left. */
const back = () => {
  const w = up.pop();
  w?.onclose?.();
  return w !== undefined;
};
let coarse = true;
beforeEach(() => {
  up = [];
  coarse = true;
  vi.useFakeTimers();
  vi.stubGlobal("CloseWatcher", FakeWatcher);
  vi.stubGlobal("matchMedia", () => ({ matches: coarse }));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("onBack", () => {
  it("closes the newest layer first, then the one under it, then leaves the page", () => {
    const closed: string[] = [];
    let offTask = () => {};
    let offMenu = () => {};
    offTask = onBack(() => (closed.push("task"), offTask()));
    offMenu = onBack(() => (closed.push("menu"), offMenu()));
    expect(back()).toBe(true);
    vi.runAllTimers();
    expect(back()).toBe(true);
    vi.runAllTimers();
    expect(closed).toEqual(["menu", "task"]);
    expect(back()).toBe(false);
  });

  it("a layer that stays up hears the next back too", () => {
    const close = vi.fn();
    const off = onBack(close);
    back();
    vi.runAllTimers();
    back();
    expect(close).toHaveBeenCalledTimes(2);
    off();
    vi.runAllTimers();
    expect(back()).toBe(false);
  });

  it("a layer closed another way leaves nothing behind", () => {
    const close = vi.fn();
    onBack(close)();
    expect(back()).toBe(false);
    expect(close).not.toHaveBeenCalled();
  });

  it("asks for nothing with a mouse (Esc has its own rules) or where the browser has none", () => {
    coarse = false;
    onBack(() => {})();
    expect(up).toEqual([]);
    coarse = true;
    vi.stubGlobal("CloseWatcher", undefined);
    expect(() => onBack(() => {})()).not.toThrow();
  });
});
