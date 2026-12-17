import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  aiView,
  DOCKER_SELFHOST_CMD,
  isAiScenarioId,
  THEME_SHOWCASE,
  themeShowcaseOf,
} from "./showcase-state";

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
