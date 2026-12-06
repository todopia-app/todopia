import { describe, expect, it } from "vitest";
import {
  CalendarAccountState,
  CalendarLoadState,
  EntityKind,
  EventResponse,
  Op,
  ScheduleKind,
  type ExternalCalendar,
  type ExternalEvent,
} from "../core/pb/todopia/sync/v1/entities_pb";
import { epochDayOfIso } from "../core/time";
import { fakeEngine } from "../../../test/commands-fixtures";
import { calendarAccount, externalCalendar, externalEvent, task, ts } from "../../../test/sync-fixtures";
import { dayItems } from "./calendar";
import { calendarGroups, calendarStatus, eventItems, eventLook, setColor, setHidden, showOnly, updatedAgo } from "./external-calendars";

const ZONE = "Europe/Berlin";
const day = (iso: string) => epochDayOfIso(iso)!;
const at = (iso: string) => ts(Date.parse(iso));
const timed = (start: string, end: string) => ({ scheduleKind: ScheduleKind.TIMED, startAt: at(start), endAt: at(end) });

function engineWith(o: { calendars?: ExternalCalendar[]; events?: ExternalEvent[] } = {}) {
  return fakeEngine({
    calendarAccounts: [calendarAccount("a1", { createdAt: ts(1000) }), calendarAccount("a2", { createdAt: ts(2000) })],
    externalCalendars: o.calendars ?? [externalCalendar("c1", { accountId: "a1" })],
    externalEvents: o.events ?? [],
  });
}

describe("eventItems", () => {
  it("places a timed event like a task", () => {
    const schedule = timed("2026-11-27T09:00:00Z", "2026-11-27T10:30:00Z");
    const engine = engineWith({ events: [externalEvent("e1", schedule)] });
    const items = eventItems(engine, day("2026-11-27"), ZONE);
    const asTask = dayItems(fakeEngine({ tasks: [task("t1", schedule)] }), day("2026-11-27"), ZONE).grid[0]!;
    expect(items.header).toEqual([]);
    expect(items.grid).toEqual([{ id: "e1", task: "e1", event: true, startMin: asTask.startMin, endMin: asTask.endMin, done: false, wontDo: false }]);
    expect(items.grid[0]).toMatchObject({ startMin: 10 * 60, endMin: 11 * 60 + 30 }); // Berlin is UTC+1 in November
  });

  it("a timed event across local midnight is a header bar with its start minute", () => {
    const engine = engineWith({ events: [externalEvent("e1", timed("2026-11-27T22:00:00Z", "2026-11-28T01:00:00Z"))] });
    expect(eventItems(engine, day("2026-11-28"), ZONE).header).toEqual([
      { id: "e1", task: "e1", event: true, from: day("2026-11-27"), to: day("2026-11-28"), startMin: 23 * 60, done: false, wontDo: false },
    ]);
  });

  it("an all-day event is a header bar with inclusive dates", () => {
    const engine = engineWith({ events: [externalEvent("e1", { scheduleKind: ScheduleKind.ALL_DAY, startDate: "2026-11-27", endDate: "2026-11-29" })] });
    for (const d of ["2026-11-27", "2026-11-28", "2026-11-29"]) {
      expect(eventItems(engine, day(d), ZONE)).toEqual({
        grid: [],
        header: [{ id: "e1", task: "e1", event: true, from: day("2026-11-27"), to: day("2026-11-29"), done: false, wontDo: false }],
      });
    }
    expect(eventItems(engine, day("2026-11-30"), ZONE).header).toEqual([]);
  });

  it("a hidden calendar's events are not items", () => {
    const engine = engineWith({
      calendars: [externalCalendar("c1", { hidden: true })],
      events: [externalEvent("e1", timed("2026-11-27T09:00:00Z", "2026-11-27T10:00:00Z"))],
    });
    expect(eventItems(engine, day("2026-11-27"), ZONE)).toEqual({ grid: [], header: [] });
  });

  it("a LOADING calendar's events are not items, nor those of a calendar the device does not have", () => {
    const engine = engineWith({
      calendars: [externalCalendar("c1", { loadState: CalendarLoadState.LOADING })],
      events: [
        externalEvent("e1", timed("2026-11-27T09:00:00Z", "2026-11-27T10:00:00Z")),
        externalEvent("e2", { ...timed("2026-11-27T11:00:00Z", "2026-11-27T12:00:00Z"), calendarId: "gone" }),
      ],
    });
    expect(eventItems(engine, day("2026-11-27"), ZONE)).toEqual({ grid: [], header: [] });
  });
});

describe("eventLook", () => {
  const cal = externalCalendar("c1", { color: "green" });

  it("takes the event's own hue, else its calendar's", () => {
    expect(eventLook(externalEvent("e1", { color: "red" }), cal).hue).toBe("red");
    expect(eventLook(externalEvent("e1"), cal).hue).toBe("green");
    expect(eventLook(externalEvent("e1", { color: "teal" }), cal).hue).toBe("green"); // not a hue: the calendar's
  });

  it("is hollow for tentative and needs action, filled otherwise", () => {
    expect(eventLook(externalEvent("e1", { response: EventResponse.TENTATIVE }), cal).hollow).toBe(true);
    expect(eventLook(externalEvent("e1", { response: EventResponse.NEEDS_ACTION }), cal).hollow).toBe(true);
    expect(eventLook(externalEvent("e1", { response: EventResponse.ACCEPTED }), cal).hollow).toBe(false);
    expect(eventLook(externalEvent("e1", { response: EventResponse.NONE }), cal).hollow).toBe(false);
  });

  it("busy only reads Busy; otherwise the title", () => {
    expect(eventLook(externalEvent("e1", { busyOnly: true, title: "" }), cal).title).toBe("Busy");
    expect(eventLook(externalEvent("e1", { title: "Weekly sync" }), cal).title).toBe("Weekly sync");
  });
});

describe("calendarGroups and calendarStatus", () => {
  it("calendarGroups orders by account then sortKey", () => {
    const engine = engineWith({
      calendars: [
        externalCalendar("c3", { accountId: "a2", sortKey: "a" }),
        externalCalendar("c2", { accountId: "a1", sortKey: "b" }),
        externalCalendar("c1", { accountId: "a1", sortKey: "a" }),
      ],
    });
    expect(calendarGroups(engine).map((g) => [g.account.id, g.calendars.map((c) => c.id)])).toEqual([
      ["a1", ["c1", "c2"]],
      ["a2", ["c3"]],
    ]);
  });

  it("calendarStatus: reconnect and unreachable from the account, loading while a shown calendar loads, else ok", () => {
    const ok = calendarAccount("a1");
    const loaded = externalCalendar("c1");
    const loading = externalCalendar("c2", { loadState: CalendarLoadState.LOADING });
    const hiddenLoading = externalCalendar("c3", { hidden: true, loadState: CalendarLoadState.LOADING });
    expect(calendarStatus(calendarAccount("a1", { state: CalendarAccountState.RECONNECT }), [loading])).toBe("reconnect");
    expect(calendarStatus(calendarAccount("a1", { state: CalendarAccountState.UNREACHABLE }), [loading])).toBe("unreachable");
    expect(calendarStatus(ok, [loaded, loading])).toBe("loading");
    expect(calendarStatus(ok, [loaded, hiddenLoading])).toBe("ok");
    expect(calendarStatus(ok, [])).toBe("ok");
  });
});

describe("the switches as mutations", () => {
  const engine = engineWith({
    calendars: [
      externalCalendar("c1", { accountId: "a1" }),
      externalCalendar("c2", { accountId: "a1", hidden: true, loadState: CalendarLoadState.OFF }),
      externalCalendar("c3", { accountId: "a2" }),
    ],
  });
  const summary = (muts: ReturnType<typeof setHidden>) =>
    muts.map((m) => ({ id: m.id, entity: m.entity, op: m.op, paths: m.mask?.paths, hidden: m.patch.case === "externalCalendar" && m.patch.value.hidden }));

  it("setHidden skips unchanged rows", () => {
    expect(summary(setHidden(engine, ["c1", "c2", "c3"], true))).toEqual([
      { id: "c1", entity: EntityKind.EXTERNAL_CALENDAR, op: Op.UPDATE, paths: ["hidden"], hidden: true },
      { id: "c3", entity: EntityKind.EXTERNAL_CALENDAR, op: Op.UPDATE, paths: ["hidden"], hidden: true },
    ]);
    expect(summary(setHidden(engine, ["c2", "nope"], false))).toEqual([
      { id: "c2", entity: EntityKind.EXTERNAL_CALENDAR, op: Op.UPDATE, paths: ["hidden"], hidden: false },
    ]);
    expect(setHidden(engine, ["c1"], false)).toEqual([]);
  });

  it("showOnly hides every other calendar of every account", () => {
    expect(summary(showOnly(engine, "c2"))).toEqual([
      { id: "c1", entity: EntityKind.EXTERNAL_CALENDAR, op: Op.UPDATE, paths: ["hidden"], hidden: true },
      { id: "c2", entity: EntityKind.EXTERNAL_CALENDAR, op: Op.UPDATE, paths: ["hidden"], hidden: false },
      { id: "c3", entity: EntityKind.EXTERNAL_CALENDAR, op: Op.UPDATE, paths: ["hidden"], hidden: true },
    ]);
  });

  it("setColor sets the hue alone", () => {
    const [m] = setColor("c1", "purple");
    expect(m).toMatchObject({ id: "c1", entity: EntityKind.EXTERNAL_CALENDAR, op: Op.UPDATE, mask: { paths: ["color"] } });
    expect(m!.patch.case === "externalCalendar" && m!.patch.value.color).toBe("purple");
  });
});

describe("updatedAgo", () => {
  const now = Date.parse("2026-11-27T12:00:00Z");
  it("says how long ago the last sync landed", () => {
    expect(updatedAgo(undefined, now)).toBe("Not updated yet");
    expect(updatedAgo(now - 20_000, now)).toBe("Updated just now");
    expect(updatedAgo(now - 2 * 60_000, now)).toBe("Updated 2 min ago");
    expect(updatedAgo(now - 3 * 3_600_000, now)).toBe("Updated 3 h ago");
    expect(updatedAgo(now - 3 * 86_400_000, now)).toBe("Updated 3 days ago");
    expect(updatedAgo(now - 86_400_000, now)).toBe("Updated 1 day ago");
  });
});
