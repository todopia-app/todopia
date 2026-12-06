import { describe, expect, it } from "vitest";
import { loadTour, shouldAutoOpenTour, type TourRuleState } from "./tour-rule";

// When the welcome tour opens by itself (onboarding spec §5): once per mount, on the home route of a signed-in
// account whose settings row is there and says not done, with nothing else open.

const open: TourRuleState = { demo: false, route: "home", settingsLoaded: true, onboardingDone: false, overlay: null, editorOpen: false, alreadyOpened: false };

describe("shouldAutoOpenTour", () => {
  it("opens for a new account on the planner with nothing else open", () => {
    expect(shouldAutoOpenTour(open)).toBe(true);
  });

  it.each<[string, Partial<TourRuleState>]>([
    ["in the demo", { demo: true }],
    ["over the settings route", { route: "settings" }],
    ["before the settings row is there", { settingsLoaded: false }],
    ["once the tour was closed", { onboardingDone: true }],
    ["over another overlay", { overlay: "palette" }],
    ["over the task editor", { editorOpen: true }],
    ["a second time in the same mount", { alreadyOpened: true }],
  ])("does not open %s", (_name, change) => {
    expect(shouldAutoOpenTour({ ...open, ...change })).toBe(false);
  });
});

describe("loadTour", () => {
  it("hands over the module when the chunk loads", async () => {
    const got: string[] = [];
    await loadTour(() => Promise.resolve("module"), (m) => got.push(m), () => got.push("failed"));
    expect(got).toEqual(["module"]);
  });

  it("closes the overlay when the chunk fails (offline, a replaced deploy), so the next open retries", async () => {
    const got: string[] = [];
    await loadTour(() => Promise.reject(new Error("offline")), (m: string) => got.push(m), () => got.push("closed"));
    expect(got).toEqual(["closed"]);
  });
});
