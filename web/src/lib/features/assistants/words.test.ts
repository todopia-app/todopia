import { describe, expect, it } from "vitest";
import { ago, dayMonth, markOf } from "./words";

// Settings → AI assistants' marks and times (AI assistants spec §1.1). Local dates at midday, so any zone reads the same day.

const NOW = new Date(2026, 11, 14, 12, 0).getTime();
const MIN = 60_000;

describe("markOf", () => {
  it("a known assistant's tile letters, else the name's first two characters", () => {
    expect(markOf("claude", "Claude")).toBe("Cl");
    expect(markOf("claude-code", "Claude Code")).toBe("CC");
    expect(markOf("", "Raycast")).toBe("Ra");
    expect(markOf(undefined, "  Zed")).toBe("Ze");
    expect(markOf("toString", "My app")).toBe("My"); // not a key of the marks
    expect(markOf("", "")).toBe("?");
  });
});

describe("dayMonth", () => {
  it("reads '13 Dec', with the year only when it is another year's", () => {
    expect(dayMonth(new Date(2026, 11, 13, 12).getTime(), NOW)).toBe("13 Dec");
    expect(dayMonth(new Date(2025, 11, 13, 12).getTime(), NOW)).toBe("13 Dec 2025");
  });
});

describe("ago", () => {
  it("counts minutes, then hours, then says yesterday, then the date", () => {
    expect(ago(NOW - 30_000, NOW)).toBe("just now");
    expect(ago(NOW + 5 * MIN, NOW)).toBe("just now"); // a clock ahead of this device's
    expect(ago(NOW - MIN, NOW)).toBe("1 minute ago");
    expect(ago(NOW - 2 * MIN, NOW)).toBe("2 minutes ago");
    expect(ago(NOW - 60 * MIN, NOW)).toBe("1 hour ago");
    expect(ago(NOW - 23 * 60 * MIN, NOW)).toBe("23 hours ago");
    expect(ago(NOW - 30 * 60 * MIN, NOW)).toBe("yesterday");
    expect(ago(new Date(2026, 11, 10, 12).getTime(), NOW)).toBe("10 Dec");
  });
});
