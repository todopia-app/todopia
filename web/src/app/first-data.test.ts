import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FIRST_DATA_MS, firstData } from "./first-data";

// The first frame of a signed-in start: with the device's data, or without it once the wait is up.

const later = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const setup = (hydrateMs: number, goals: number, rows: () => Promise<unknown> = () => later(20), motto: () => Promise<unknown> = () => later(1)) => {
  const loadRows = vi.fn(rows);
  const shown = vi.fn();
  void firstData({ start: () => later(hydrateMs), goals: { size: goals } }, { motto, goalRows: loadRows }).then(shown);
  return { loadRows, shown };
};

describe("firstData", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("waits for the data on the device, and no longer", async () => {
    const { shown, loadRows } = setup(60, 0);
    await vi.advanceTimersByTimeAsync(59);
    expect(shown).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(shown).toHaveBeenCalledOnce();
    expect(loadRows).not.toHaveBeenCalled(); // no goals: their chunk is not fetched for the first frame
  });

  it("with goals waits for their rows too: they would push the lists down a moment later", async () => {
    const { shown } = setup(60, 2);
    await vi.advanceTimersByTimeAsync(79);
    expect(shown).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(shown).toHaveBeenCalledOnce();
  });

  it("waits for the motto's chunk, and for the data when that chunk fails", async () => {
    const slow = setup(10, 0, undefined, () => later(40));
    const failed = setup(60, 0, undefined, () => Promise.reject(new Error("offline")));
    await vi.advanceTimersByTimeAsync(39);
    expect(slow.shown).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(slow.shown).toHaveBeenCalledOnce();
    expect(failed.shown).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(20);
    expect(failed.shown).toHaveBeenCalledOnce();
  });

  it("a slow device or chunk holds the frame for the cap at most", async () => {
    const slow = setup(5000, 0);
    const chunk = setup(10, 1, () => later(5000));
    await vi.advanceTimersByTimeAsync(FIRST_DATA_MS - 1);
    expect(slow.shown).not.toHaveBeenCalled();
    expect(chunk.shown).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(slow.shown).toHaveBeenCalledOnce();
    expect(chunk.shown).toHaveBeenCalledOnce();
  });

  it("a start or a chunk that fails still shows the app", async () => {
    const chunk = setup(10, 1, () => Promise.reject(new Error("offline")));
    const failed = vi.fn();
    void firstData({ start: () => Promise.reject(new Error("stopped")), goals: { size: 0 } }, { motto: async () => undefined, goalRows: async () => undefined }).then(failed);
    await vi.advanceTimersByTimeAsync(10);
    expect(chunk.shown).toHaveBeenCalledOnce();
    expect(failed).toHaveBeenCalledOnce();
  });
});
