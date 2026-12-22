import { afterEach, describe, expect, it, vi } from "vitest";
import { startWeather } from "./weather-chunk";
import calendar from "./Calendar.svelte?raw";
import dateCell from "./DateCell.svelte?raw";
import forecast from "./forecast.svelte.ts?raw";

// The weather chunk (spec §8) weighs nothing while the weather is off: the shell reaches it only through a dynamic import.

describe("weather chunk", () => {
  it("is imported dynamically by the calendar's forecast, never statically", () => {
    expect(forecast).toMatch(/import\(\s*["']\.\/weather-chunk["']\s*\)/);
    for (const source of [calendar, dateCell, forecast]) {
      expect(source).not.toMatch(/^\s*import\s[^;]*from\s+["']\.\/(weather-chunk|Weather(Chip|Cell|Hours)\.svelte)["']/m);
      expect(source).not.toMatch(/^\s*import\s[^;]*from\s+["']\.\.\/\.\.\/weather["']/m);
    }
  });
});

describe("startWeather", () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  afterEach(() => {
    vi.restoreAllMocks();
    if (original) Object.defineProperty(globalThis, "localStorage", original);
    else Reflect.deleteProperty(globalThis, "localStorage");
  });

  it("with the device storage blocked warns and still returns a working store", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      get() {
        throw new Error("blocked");
      },
    });
    const w = startWeather();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("storage is blocked"), expect.anything());
    expect(w.store.day("2026-01-01")).toBeUndefined();
    expect(w.store.hours("2026-01-01")).toEqual([]);
    w.store.dispose();
  });
});
