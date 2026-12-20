import { describe, expect, it } from "vitest";
import { preloadThemesInBackground, shouldBackgroundPreloadThemes } from "./theme-scheduler";
import {
  getLoadedMascotTheme,
  isMascotThemeLoaded,
  LAZY_MASCOT_THEME_IDS,
  resolveDefaultMascotTheme,
  resolveMascotTheme,
} from "./themes";

describe("shouldBackgroundPreloadThemes", () => {
  it("enables background preloading on desktop with a fast or unknown connection", () => {
    expect(shouldBackgroundPreloadThemes({ swatchesVisible: true, saveData: false })).toBe(true);
    expect(shouldBackgroundPreloadThemes({ swatchesVisible: true, saveData: false, effectiveType: "4g" })).toBe(true);
  });

  it("disables background preloading on narrow/mobile viewports where swatches are hidden", () => {
    expect(shouldBackgroundPreloadThemes({ swatchesVisible: false, saveData: false, effectiveType: "4g" })).toBe(false);
  });

  it("disables background preloading when Data Saver is enabled or the network is slow", () => {
    expect(shouldBackgroundPreloadThemes({ swatchesVisible: true, saveData: true, effectiveType: "4g" })).toBe(false);
    expect(shouldBackgroundPreloadThemes({ swatchesVisible: true, saveData: false, effectiveType: "slow-2g" })).toBe(false);
    expect(shouldBackgroundPreloadThemes({ swatchesVisible: true, saveData: false, effectiveType: "2g" })).toBe(false);
    expect(shouldBackgroundPreloadThemes({ swatchesVisible: true, saveData: false, effectiveType: "3g" })).toBe(false);
  });
});

describe("preloadThemesInBackground", () => {
  it("loads unloaded themes in batches, skips already-loaded ones, and yields between batches", async () => {
    const loaded = new Set<string>(["mint"]);
    const events: string[] = [];
    const controller = new AbortController();

    await preloadThemesInBackground({
      themeIds: ["paper", "mint", "blossom", "nordic"],
      isLoaded: (id) => loaded.has(id),
      loadTheme: async (id) => {
        events.push(`load:${id}`);
        loaded.add(id);
      },
      signal: controller.signal,
      batchSize: 2,
      initialDelayMs: 0,
      delayBetweenMs: 0,
      waitUntilVisible: async () => true,
      scheduleTask: async (fn) => fn(),
      yieldMain: async () => {
        events.push("yield");
      },
    });

    expect(events).toEqual(["load:paper", "load:blossom", "yield", "load:nordic", "yield"]);
  });

  it("stops immediately when aborted mid-sequence", async () => {
    const controller = new AbortController();
    const calls: string[] = [];

    await preloadThemesInBackground({
      themeIds: ["paper", "blossom", "mint"],
      isLoaded: () => false,
      loadTheme: async (id) => {
        calls.push(id);
        controller.abort();
      },
      signal: controller.signal,
      batchSize: 1,
      initialDelayMs: 0,
      delayBetweenMs: 0,
      waitUntilVisible: async () => true,
      scheduleTask: async (fn) => fn(),
      yieldMain: async () => {},
    });

    expect(calls).toEqual(["paper"]);
  });

  it("continues preloading remaining themes if one fetch fails transiently", async () => {
    const calls: string[] = [];
    const controller = new AbortController();

    await preloadThemesInBackground({
      themeIds: ["paper", "blossom"],
      isLoaded: () => false,
      loadTheme: async (id) => {
        calls.push(id);
        if (id === "paper") throw new Error("network blip");
      },
      signal: controller.signal,
      batchSize: 1,
      initialDelayMs: 0,
      delayBetweenMs: 0,
      waitUntilVisible: async () => true,
      scheduleTask: async (fn) => fn(),
      yieldMain: async () => {},
    });

    expect(calls).toEqual(["paper", "blossom"]);
  });

  it("waits until the document is visible before fetching each batch", async () => {
    const calls: string[] = [];
    let visibleChecks = 0;
    const controller = new AbortController();

    await preloadThemesInBackground({
      themeIds: ["paper", "blossom"],
      isLoaded: () => false,
      loadTheme: async (id) => {
        calls.push(id);
      },
      signal: controller.signal,
      batchSize: 1,
      initialDelayMs: 0,
      delayBetweenMs: 0,
      waitUntilVisible: async () => {
        visibleChecks += 1;
        return visibleChecks === 1;
      },
      scheduleTask: async (fn) => fn(),
      yieldMain: async () => {},
    });

    expect(calls).toEqual(["paper"]);
  });
});

describe("lazy mascot theme registry", () => {
  it("resolves default light and dark themes synchronously and lists all 14 lazy themes", () => {
    expect(resolveDefaultMascotTheme(false).spec.id).toBe("light");
    expect(resolveDefaultMascotTheme(true).spec.id).toBe("dark");
    expect(getLoadedMascotTheme(null, false)?.spec.id).toBe("light");
    expect(getLoadedMascotTheme(null, true)?.spec.id).toBe("dark");
    expect(getLoadedMascotTheme("unknown-theme", false)?.spec.id).toBe("light");
    expect(isMascotThemeLoaded("light")).toBe(true);
    expect(isMascotThemeLoaded("dark")).toBe(true);
    expect(LAZY_MASCOT_THEME_IDS).toHaveLength(14);
    // Neon is OLED's mascot lit up.
    expect(LAZY_MASCOT_THEME_IDS).toContain("neon");
  });

  it("caches a lazy theme after loading so subsequent lookups are synchronous", async () => {
    const nordic = await resolveMascotTheme("nordic", false);
    expect(nordic.spec.id).toBe("nordic");
    expect(isMascotThemeLoaded("nordic")).toBe(true);
    expect(getLoadedMascotTheme("nordic", false)).toBe(nordic);
  });
});
