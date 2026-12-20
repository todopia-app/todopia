import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { ScheduleKind } from "../../../lib/core/pb/todopia/sync/v1/entities_pb";
import { instantOf, instantOfMs, localDay, minuteOfDay, parseIsoDate } from "../../../lib/core/time";
import { DEMO_USER_ID, DEMO_WORKSPACE_ID, demoSnapshot } from "../seed";
import { ASKS, GOAL } from "./assistant";

// The AI block's requests (`src/landing/assistant.ts`) against the demo they change: what they move is there, and what comes out
// is a plan a person could keep.
// The scenes read the season's theme off the address.
vi.stubGlobal("location", { hash: "" });
const { SCENES } = await import("./scenes");

const ZONE = "Europe/Chisinau";
const today = parseIsoDate("2026-11-24");
const snap = () => {
  const s = demoSnapshot({ zone: ZONE, userId: DEMO_USER_ID, workspaceId: DEMO_WORKSPACE_ID, today, now: instantOfMs(Date.parse("2026-11-24T07:20:00Z")) });
  SCENES.assistant!.seed!(s);
  return s;
};

/** The timed tasks of the three days the block shows, as `[title, day, from, to]`. */
function plan(s = snap()): [string, number, number, number][] {
  return s.tasks
    .filter((t) => t.scheduleKind === ScheduleKind.TIMED)
    .map((t): [string, number, number, number] => {
      const start = instantOf(t.startAt!);
      const from = minuteOfDay(start, ZONE);
      const length = (instantOf(t.endAt!).epochMilliseconds - start.epochMilliseconds) / 60_000;
      return [t.title, today.until(localDay(start, ZONE)).days, from, from + length];
    })
    .filter(([, day]) => day >= 1 && day <= 3);
}

describe("the AI block's requests", () => {
  const html = readFileSync(resolve(import.meta.dirname, "../../../../index.html"), "utf8");

  it("are the page's own, in its order", () => {
    expect([...html.matchAll(/data-ask="(\w+)"/g)].map((m) => m[1])).toEqual(Object.keys(ASKS));
  });

  it("shows no events of connected calendars: an assistant does not see them", () => {
    expect(snap().externalEvents).toEqual([]);
  });

  it.each(Object.entries(ASKS))("%s: moves what is there, adds to lists that are there, and nothing overlaps after it", (_ask, changes) => {
    const s = snap();
    const after = new Map(plan(s).map((p) => [p[0], p]));
    for (const c of changes) {
      if (c.list) expect(s.lists.map((l) => l.name)).toContain(c.list);
      else expect(after.has(c.title), `no task "${c.title}" to move`).toBe(true);
      expect(c.title).not.toContain(", "); // the chat reads the card's name by its commas
      after.set(c.title, [c.title, c.day, c.at, c.at + c.min]);
    }
    const all = [...after.values()];
    for (const a of all) for (const b of all) if (a !== b && a[1] === b[1]) expect(a[3] <= b[2] || b[3] <= a[2], `${a[0]} over ${b[0]}`).toBe(true);
  });

  it("the goal is one a person could set: it goes up, its milestones stand on the way, and every step has its parts", () => {
    expect(GOAL.targetValue).toBeGreaterThan(GOAL.startValue);
    for (const [i, m] of GOAL.milestones.entries()) {
      expect(m).toBeGreaterThan(GOAL.milestones[i - 1] ?? GOAL.startValue);
      expect(m).toBeLessThan(GOAL.targetValue);
    }
    for (const c of ASKS.goal!) expect(c.list && c.subs?.length, c.title).toBeGreaterThan(0);
    expect(html).toContain("Your goal is ten orders.");
  });

  it("a sick day leaves tomorrow empty but for the birthday", () => {
    const moved = new Set(ASKS.sick!.map((c) => c.title));
    expect(plan().filter(([title, day]) => day === 1 && !moved.has(title))).toEqual([]);
    expect(ASKS.sick!.every((c) => !c.list && c.day > 1)).toBe(true);
  });
});
