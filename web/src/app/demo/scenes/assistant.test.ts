import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { instantOfMs, parseIsoDate } from "../../../lib/core/time";
import { DEMO_USER_ID, DEMO_WORKSPACE_ID, demoSnapshot } from "../seed";
import { ASKS, GOAL } from "./assistant";

// The AI block's requests (`src/landing/assistant.ts`) on the empty week they fill: what comes out is a plan a person could keep.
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

describe("the AI block's requests", () => {
  const html = readFileSync(resolve(import.meta.dirname, "../../../../index.html"), "utf8");

  it("are the page's own, in its order", () => {
    expect([...html.matchAll(/data-ask="(\w+)"/g)].map((m) => m[1])).toEqual(Object.keys(ASKS));
  });

  it("shows no events of connected calendars: an assistant does not see them", () => {
    expect(snap().externalEvents).toEqual([]);
  });

  it("starts on an empty week: no task, no list but the Inbox, no goal", () => {
    const s = snap();
    expect([s.tasks, s.goals, s.lists.map((l) => l.name)]).toEqual([[], [], ["Inbox"]]);
  });

  it.each(Object.entries(ASKS))("%s: in the three days shown, in working hours, nothing over anything else", (_ask, changes) => {
    for (const c of changes) {
      expect(c.title).not.toContain(", "); // the chat reads the card's name by its commas
      expect([c.day >= 1 && c.day <= 3, c.at >= 10 * 60 && c.at + c.min <= 20 * 60], c.title).toEqual([true, true]);
      expect(c.list, c.title).not.toBe("");
    }
    for (const a of changes) for (const b of changes) if (a !== b && a.day === b.day) expect(a.at + a.min <= b.at || b.at + b.min <= a.at, `${a.title} over ${b.title}`).toBe(true);
  });

  it("the goal is the one that was asked for: its number and its time are the request's, and every step has its parts", () => {
    expect(GOAL).toMatchObject({ startValue: 0, targetValue: 5, unit: "km", days: 90 });
    expect(html).toContain("run 5 km without stopping in three months");
    for (const c of ASKS.goal!) expect(c.list && c.subs?.length, c.title).toBeGreaterThan(0);
  });

});
