import { describe, expect, it } from "vitest";
import { notificationOf } from "./notification";

const BERLIN = { locale: "en-US", zone: "Europe/Berlin" };
const NEW_YORK = { locale: "en-US", zone: "America/New_York" };

const timed = {
  v: 1,
  task: "t1",
  occ: "2026-11-23",
  title: "Stand-up",
  list: "Work",
  kind: "timed",
  start: "2026-11-23T09:00:00Z",
  clock: "24h",
  fireAt: "2026-11-23T08:45:00Z",
};
const allDay = { ...timed, kind: "allDay", start: "2026-11-23", fireAt: "2026-11-23T08:00:00Z" };
const at = (iso: string) => Date.parse(iso);
const FIRE = at("2026-11-23T08:45:00Z");

describe("notificationOf: a timed reminder", () => {
  it("reads the start's time in the device's zone, the list as the body, the occurrence's tag", () => {
    expect(notificationOf(timed, FIRE, BERLIN)).toEqual({
      title: "Stand-up · 10:00",
      options: {
        body: "Work",
        tag: "task:t1:2026-11-23",
        renotify: true,
        icon: "/apple-touch-icon.png",
        data: { task: "t1", occ: "2026-11-23" },
      },
    });
  });

  it("follows the device's zone, not the server's", () => {
    expect(notificationOf(timed, FIRE, NEW_YORK).title).toBe("Stand-up · 04:00");
  });

  it("a 12-hour clock reads the locale's AM / PM (Intl's own output)", () => {
    expect(notificationOf({ ...timed, clock: "12h" }, FIRE, BERLIN).title).toBe(
      `Stand-up · ${new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Europe/Berlin" }).format(at(timed.start))}`,
    );
    expect(notificationOf({ ...timed, clock: "12h" }, FIRE, BERLIN).title).toBe("Stand-up · 10:00 AM");
  });

  it("the locale clock leaves the hour cycle to the locale", () => {
    expect(notificationOf({ ...timed, clock: "locale" }, FIRE, { locale: "en-US", zone: "Europe/Berlin" }).title).toBe(
      "Stand-up · 10:00 AM",
    );
    expect(notificationOf({ ...timed, clock: "locale" }, FIRE, { locale: "de-DE", zone: "Europe/Berlin" }).title).toBe(
      "Stand-up · 10:00",
    );
  });

  it("a start that is not today on the device names its day (R17)", () => {
    expect(notificationOf(timed, at("2026-11-22T09:00:00Z"), BERLIN).title).toBe("Stand-up · Tomorrow 10:00");
    expect(notificationOf({ ...timed, start: "2026-11-26T09:00:00Z" }, FIRE, BERLIN).title).toBe(
      "Stand-up · Thu 26 Nov 10:00",
    );
  });

  it("today and tomorrow are the device's dates, not UTC's", () => {
    // 23:30 UTC on the 22nd is already the 23rd in Berlin: the 10:00 start is today there.
    expect(notificationOf(timed, at("2026-11-22T23:30:00Z"), BERLIN).title).toBe("Stand-up · 10:00");
    // 04:00 in New York on the 23rd, seen at 22:00 New York time on the 22nd: tomorrow.
    expect(notificationOf(timed, at("2026-11-23T03:00:00Z"), NEW_YORK).title).toBe("Stand-up · Tomorrow 04:00");
  });

  it("an empty title reads Untitled task", () => {
    expect(notificationOf({ ...timed, title: "" }, FIRE, BERLIN).title).toBe("Untitled task · 10:00");
    expect(notificationOf({ ...timed, title: "   " }, FIRE, BERLIN).title).toBe("Untitled task · 10:00");
  });

  it("a plain task (no occurrence) has no occ in its data and an empty one in its tag", () => {
    const n = notificationOf({ ...timed, occ: "" }, FIRE, BERLIN);
    expect(n.options.tag).toBe("task:t1:");
    expect(n.options.data).toEqual({ task: "t1" });
  });

  it("an empty list name leaves the body out", () => {
    expect(notificationOf({ ...timed, list: "" }, FIRE, BERLIN).options).not.toHaveProperty("body");
  });

  it("an unknown clock reads as the locale's", () => {
    expect(notificationOf({ ...timed, clock: "36h" }, FIRE, { locale: "de-DE", zone: "Europe/Berlin" }).title).toBe(
      "Stand-up · 10:00",
    );
  });
});

describe("notificationOf: an all-day reminder", () => {
  it("reads Today, Tomorrow or the date on the device", () => {
    expect(notificationOf(allDay, FIRE, BERLIN).title).toBe("Stand-up · Today");
    expect(notificationOf(allDay, at("2026-11-22T08:00:00Z"), BERLIN).title).toBe("Stand-up · Tomorrow");
    expect(notificationOf(allDay, at("2026-11-20T08:00:00Z"), BERLIN).title).toBe("Stand-up · Mon 23 Nov");
  });

  it("the device's date decides, not UTC's", () => {
    // 23:30 UTC on the 22nd is the 23rd in Berlin.
    expect(notificationOf(allDay, at("2026-11-22T23:30:00Z"), BERLIN).title).toBe("Stand-up · Today");
    expect(notificationOf(allDay, at("2026-11-23T03:00:00Z"), NEW_YORK).title).toBe("Stand-up · Tomorrow");
  });

  it("keeps the list, the tag and the data", () => {
    expect(notificationOf(allDay, FIRE, BERLIN).options).toEqual({
      body: "Work",
      tag: "task:t1:2026-11-23",
      renotify: true,
      icon: "/apple-touch-icon.png",
      data: { task: "t1", occ: "2026-11-23" },
    });
  });
});

describe("notificationOf: an unreadable payload still shows something", () => {
  const fallback = {
    title: "todopia · Reminder",
    options: { tag: "todopia", renotify: true, icon: "/apple-touch-icon.png", data: {} },
  };

  it.each([
    ["null", null],
    ["a string", "x"],
    ["another version", { v: 2 }],
    ["no task", { ...timed, task: "" }],
    ["an unknown kind", { ...timed, kind: "monthly" }],
    ["an unreadable start", { ...timed, start: "soon" }],
    ["an all-day start that is no date", { ...allDay, start: "2026-11-23T09:00:00Z" }],
    ["a title that is no string", { ...timed, title: 7 }],
  ])("%s", (_name, p) => {
    expect(notificationOf(p, FIRE, BERLIN)).toEqual(fallback);
  });

  it("a zone the device cannot read", () => {
    expect(notificationOf(timed, FIRE, { locale: "en-US", zone: "Mars/Olympus" })).toEqual(fallback);
  });
});
