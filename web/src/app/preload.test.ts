import { describe, expect, it, vi } from "vitest";
import { preloadAllWhenIdle, preloadOnInput, preloadWhenIdle } from "./preload";

// The editor chunk is preloaded once the page is idle after start (spec M2c §6.5), so opening the
// editor never waits on the network in practice.

describe("preloadWhenIdle", () => {
  it("loads in requestIdleCallback when the browser has it", () => {
    let idle: (() => void) | undefined;
    const win = { requestIdleCallback: vi.fn((cb: () => void) => void (idle = cb)), setTimeout: vi.fn() };
    const load = vi.fn(() => Promise.resolve());
    preloadWhenIdle(load, win);
    expect(load).not.toHaveBeenCalled();
    expect(win.setTimeout).not.toHaveBeenCalled();
    idle!();
    expect(load).toHaveBeenCalledOnce();
  });

  it("on a page that is never idle, loads 2 s after start", () => {
    vi.useFakeTimers();
    try {
      // A browser under an endless animation on a slow machine: a callback runs at its deadline, one without never does.
      const busy = {
        requestIdleCallback: (cb: () => void, o?: { timeout?: number }) => void (o?.timeout !== undefined && setTimeout(cb, o.timeout)),
        setTimeout: vi.fn(),
      };
      const one = vi.fn(() => Promise.resolve());
      const another = vi.fn(() => Promise.resolve());
      preloadWhenIdle(one, busy);
      preloadAllWhenIdle([another], busy);
      vi.advanceTimersByTime(1999);
      expect(one).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(one).toHaveBeenCalledOnce();
      expect(another).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it("falls back to a 2 s timeout without it", () => {
    const win = { setTimeout: vi.fn() };
    const load = vi.fn(() => Promise.resolve());
    preloadWhenIdle(load, win);
    expect(win.setTimeout).toHaveBeenCalledExactlyOnceWith(expect.any(Function), 2000);
    (win.setTimeout.mock.calls[0]![0] as () => void)();
    expect(load).toHaveBeenCalledOnce();
  });

  it("swallows a failed load (the description stays read-only until the editor loads it again)", async () => {
    let idle: (() => void) | undefined;
    const win = { requestIdleCallback: (cb: () => void) => void (idle = cb), setTimeout: vi.fn() };
    const failed = Promise.reject(new Error("offline"));
    preloadWhenIdle(() => failed, win);
    idle!();
    await expect(failed).rejects.toThrow("offline");
    await Promise.resolve(); // no unhandled rejection reaches the test runner
  });

  it("gives each of several loads its own idle callback, in order; one that never settles holds back none", () => {
    const callbacks: (() => void)[] = [];
    const win = { requestIdleCallback: vi.fn((cb: () => void) => void callbacks.push(cb)), setTimeout: vi.fn() };
    const order: string[] = [];
    const hanging = vi.fn(() => (order.push("hanging"), new Promise<void>(() => {})));
    const failing = vi.fn(() => (order.push("failing"), Promise.reject(new Error("offline"))));
    const last = vi.fn(() => (order.push("last"), Promise.resolve()));

    preloadAllWhenIdle([hanging, failing, last], win);
    expect(callbacks).toHaveLength(3);
    for (const cb of callbacks) cb();
    expect(order).toEqual(["hanging", "failing", "last"]);
  });

  it("without requestIdleCallback, schedules every load at the 2 s fallback", () => {
    const win = { setTimeout: vi.fn() };
    const a = vi.fn(() => Promise.resolve());
    const b = vi.fn(() => Promise.resolve());
    preloadAllWhenIdle([a, b], win);
    expect(win.setTimeout).toHaveBeenCalledTimes(2);
    for (const [cb, ms] of win.setTimeout.mock.calls as [() => void, number][]) {
      expect(ms).toBe(2000);
      cb();
    }
    expect(a).toHaveBeenCalledOnce();
    expect(b).toHaveBeenCalledOnce();
  });
});

describe("preloadOnInput", () => {
  /** A window that hands its listeners an event of our own: a dispatched one is never `isTrusted`. */
  const page = () => {
    const heard = new Map<string, (e: Event) => void>();
    return {
      requestIdleCallback: vi.fn((cb: () => void) => cb()),
      setTimeout: vi.fn(),
      addEventListener: (type: string, f: (e: Event) => void) => void heard.set(type, f),
      removeEventListener: (type: string) => void heard.delete(type),
      input: (type: string, isTrusted = true) => heard.get(type)?.({ type, isTrusted } as Event),
    };
  };

  for (const type of ["pointermove", "pointerdown", "keydown"]) {
    it(`loads nothing until the visitor's first input (${type}), then once, when idle`, () => {
      const win = page();
      const load = vi.fn(() => Promise.resolve());
      preloadOnInput(load, win);
      expect(win.requestIdleCallback).not.toHaveBeenCalled();
      win.input(type);
      win.input(type);
      win.input("pointerdown");
      expect(win.requestIdleCallback).toHaveBeenCalledOnce();
      expect(load).toHaveBeenCalledOnce();
    });
  }

  it("does not take a scene's own pointer for a visitor", () => {
    const win = page();
    const load = vi.fn(() => Promise.resolve());
    preloadOnInput(load, win);
    win.input("pointermove", false);
    expect(load).not.toHaveBeenCalled();
    win.input("pointermove");
    expect(load).toHaveBeenCalledOnce();
  });
});
