import { describe, expect, it } from "vitest";
import { ICONS, type IconName } from "./icons";

const NAMES: IconName[] = [
  "check",
  "trash-2",
  "plus",
  "more-horizontal",
  "chevron-down",
  "chevron-up",
  "chevron-left",
  "chevron-right",
  "chevrons-down-up",
  "chevrons-up-down",
  "x",
  "calendar",
  "search",
  "repeat",
  "paperclip",
  "sidebar",
  "settings",
  "theme",
  "command",
];

describe("ICONS", () => {
  it("has exactly the icons the app shell draws (an icon only a lazy chunk draws lives beside that chunk, M5 covers R1; chevron-left for the month grid, calendar for the schedule chip, chevron-up for the calendar's all-day lane, search for the command palette's top-bar button, repeat for repeating tasks, paperclip for a task with attachments, settings for the top bar's gear, theme for its theme button, layers for the Calendars button)", () => {
    expect(Object.keys(ICONS).sort()).toEqual([...NAMES].sort());
  });

  it.each(NAMES)("%s is non-empty, plain Feather shape markup", (name) => {
    const markup = ICONS[name];
    expect(markup.length).toBeGreaterThan(0);
    const tags = [...markup.matchAll(/<\/?([a-zA-Z][\w-]*)/g)].map((m) => m[1]);
    expect(tags.length).toBeGreaterThan(0);
    for (const tag of tags) expect(["path", "line", "polyline", "circle", "rect", "polygon"]).toContain(tag);
    expect(markup).not.toMatch(/<script/i);
    expect(markup).not.toMatch(/style\s*=/i);
    expect(markup).not.toMatch(/\bon\w+\s*=/i);
  });
});
