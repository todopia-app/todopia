import { describe, expect, it } from "vitest";
import { CALENDAR_VIEW_KEY, parseCalendarView } from "../../lib/model/calendar-view";
import { parseSidebarView, SIDEBAR_VIEW_KEY } from "../../lib/model/sidebar-view";
import { createDemoStorage } from "./storage";

// The demo's per-device storage (ADR 0042): in memory, starting on the view its frame's width holds (`demoView`).
describe("createDemoStorage", () => {
  it("starts the calendar on a week where it is wide, on three days on a phone", () => {
    expect(parseCalendarView(createDemoStorage(1920).getItem(CALENDAR_VIEW_KEY), false)).toMatchObject({ view: "week" });
    expect(parseCalendarView(createDemoStorage(375).getItem(CALENDAR_VIEW_KEY), true)).toMatchObject({ view: "days", days: 3 });
  });

  it("starts a scene of the calendar alone on its days, the lists put away", () => {
    const s = createDemoStorage(800, 3);
    expect(parseCalendarView(s.getItem(CALENDAR_VIEW_KEY), false)).toMatchObject({ view: "days", days: 3 });
    expect(parseSidebarView(s.getItem(SIDEBAR_VIEW_KEY))).toMatchObject({ hidden: true });
  });

  it("is a Storage of its own: writes stay in it, each demo starts fresh", () => {
    const s = createDemoStorage(1280);
    s.setItem("tp.sidebar", '{"hidden":true}');
    expect(s.getItem("tp.sidebar")).toBe('{"hidden":true}');
    expect(s.length).toBe(2);
    expect(s.key(1)).toBe("tp.sidebar");
    s.removeItem("tp.sidebar");
    expect(s.getItem("tp.sidebar")).toBeNull();
    expect(createDemoStorage(1280).getItem("tp.sidebar")).toBeNull();
    s.clear();
    expect(s.length).toBe(0);
  });
});
