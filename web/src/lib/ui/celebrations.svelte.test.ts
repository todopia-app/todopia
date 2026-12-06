import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { celebrate, celebrating } from "./celebrations.svelte";
import { COMPLETE_MS } from "./motion";

describe("celebrations", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.runAllTimers();
    vi.useRealTimers();
  });

  it("marks the ids for COMPLETE_MS, then clears them", () => {
    expect(celebrating("a")).toBe(false);
    celebrate(["a", "b"]);
    expect(celebrating("a")).toBe(true);
    expect(celebrating("b")).toBe(true);
    expect(celebrating("c")).toBe(false);
    vi.advanceTimersByTime(COMPLETE_MS - 1);
    expect(celebrating("a")).toBe(true);
    vi.advanceTimersByTime(1);
    expect(celebrating("a")).toBe(false);
    expect(celebrating("b")).toBe(false);
  });

  it("a second celebrate during the window restarts that id's timer only", () => {
    celebrate(["a", "b"]);
    vi.advanceTimersByTime(COMPLETE_MS / 2);
    celebrate(["a"]);
    vi.advanceTimersByTime(COMPLETE_MS / 2);
    expect(celebrating("b")).toBe(false);
    expect(celebrating("a")).toBe(true);
    vi.advanceTimersByTime(COMPLETE_MS / 2);
    expect(celebrating("a")).toBe(false);
  });
});
