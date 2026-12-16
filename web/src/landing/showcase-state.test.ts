import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  aiView,
  DOCKER_SELFHOST_CMD,
  GOAL_INITIAL,
  GOAL_TARGET,
  goalView,
  isAiScenarioId,
  nextGoalCheckin,
  THEME_SHOWCASE,
  themeShowcaseOf,
} from "./showcase-state";

describe("goalView & nextGoalCheckin", () => {
  it("computes clamped progress, readout, milestones, and pace", () => {
    expect(goalView(GOAL_INITIAL)).toEqual({
      value: 31500,
      ratio: 31500 / 50000,
      readout: "· 31,500 / 50,000",
      pace: "On pace · Est. Sep 14",
      reached: [true, true, false, false],
    });
    expect(goalView(-100).value).toBe(0);
    expect(goalView(Number.NaN).value).toBe(0);
    expect(goalView(999_999)).toMatchObject({
      value: GOAL_TARGET,
      ratio: 1,
      pace: "Target reached",
      reached: [true, true, true, true],
    });
    expect(goalView(15_000).pace).toBe("Need +420 / day · Est. Nov 2");
  });

  it("advances by 2,500 and wraps cleanly from target back to 15,000", () => {
    expect(nextGoalCheckin(31_500)).toBe(34_000);
    expect(nextGoalCheckin(49_000)).toBe(50_000);
    expect(nextGoalCheckin(50_000)).toBe(15_000);
  });
});

describe("aiView", () => {
  it("renders truthful MCP scenarios without Google Calendar reads and uses Undo / Replay", () => {
    expect(isAiScenarioId("plan")).toBe(true);
    expect(isAiScenarioId("nope")).toBe(false);
    for (const id of ["plan", "move", "break"] as const) {
      const applied = aiView(id, false);
      const reverted = aiView(id, true);
      expect(applied.actionLabel).toBe("Undo");
      expect(reverted.actionLabel).toBe("Replay");
      expect(JSON.stringify(applied)).not.toMatch(/google calendar|redo/i);
      expect(JSON.stringify(reverted)).not.toMatch(/google calendar|redo/i);
      expect(applied.slots.length).toBeGreaterThan(reverted.slots.length);
    }
  });
});

describe("DOCKER_SELFHOST_CMD & THEME_SHOWCASE", () => {
  it("matches selfhost/README.md quick-start commands", () => {
    const readme = readFileSync(resolve(import.meta.dirname, "../../../selfhost/README.md"), "utf8");
    for (const line of DOCKER_SELFHOST_CMD.split("\n")) {
      expect(readme).toContain(line);
    }
  });

  it("maps the 6 showcase themes and falls back to Sakura", () => {
    expect(THEME_SHOWCASE.map((t) => t.id)).toEqual(["blossom", "paper", "midnight", "forest", "halloween", "christmas"]);
    expect(themeShowcaseOf("forest")).toMatchObject({ id: "forest", name: "Forest", demoHref: "/app/demo#theme=forest" });
    expect(themeShowcaseOf("unknown").id).toBe("blossom");
  });
});
