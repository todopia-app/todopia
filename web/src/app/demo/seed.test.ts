import { describe, expect, it } from "vitest";
import { CalendarLoadState, CoverSource, EventResponse, ListKind, MascotLighting, Plan, ScheduleKind, TaskStatus } from "../../lib/core/pb/todopia/sync/v1/entities_pb";
import { accessOf } from "../../lib/sync";
import { instantOf, instantOfMs, isoDate, localDay, minuteOfDay, parseIsoDate } from "../../lib/core/time";
import { DEMO_USER_ID, DEMO_WORKSPACE_ID, demoSnapshot } from "./seed";

const ZONE = "Europe/Chisinau";
const base = { zone: ZONE, userId: DEMO_USER_ID, workspaceId: DEMO_WORKSPACE_ID };
// A Tuesday, 10:43 local (EET, UTC+2).
const today = parseIsoDate("2026-11-24");
const now = instantOfMs(Date.parse("2026-11-24T08:43:00Z"));
const snap = () => demoSnapshot({ ...base, today, now });
const dayOf = (t: { startAt?: Parameters<typeof instantOf>[0] }) => isoDate(localDay(instantOf(t.startAt!), ZONE));
const top = (s = snap()) => s.tasks.filter((t) => t.parentTaskId === "");

describe("demoSnapshot", () => {
  it("builds the days around today, in the zone: yesterday done, today and the next days planned", () => {
    const timed = snap().tasks.filter((t) => t.scheduleKind === ScheduleKind.TIMED);
    expect(timed.length).toBeGreaterThan(15);
    const days = new Set(timed.map(dayOf));
    // Yesterday through four days ahead, and the rest of the week from Monday; yesterday and the days after it hold tasks.
    for (const d of days) expect(d >= "2026-11-23" && d <= "2026-11-29", d).toBe(true);
    for (const d of ["2026-11-23", "2026-11-24", "2026-11-25", "2026-11-26"]) expect(days.has(d), d).toBe(true);
    expect(timed.filter((t) => dayOf(t) === "2026-11-23").every((t) => t.status === TaskStatus.DONE)).toBe(true);
    for (const t of timed) expect(t.tz).toBe(ZONE);
    // The three days the demo opens on (today and two more) hold most of the story.
    expect(timed.filter((t) => ["2026-11-24", "2026-11-25", "2026-11-26"].includes(dayOf(t))).length).toBeGreaterThanOrEqual(12);
  });

  it("starts the week on Monday and fills every day of it, whatever today is (owner 2026-11-26)", () => {
    // Monday 2026-11-23 … Sunday 2026-11-29: today on a Monday, a Thursday and a Sunday.
    const week = ["2026-11-23", "2026-11-24", "2026-11-25", "2026-11-26", "2026-11-27", "2026-11-28", "2026-11-29"];
    for (const iso of ["2026-11-23", "2026-11-26", "2026-11-29"]) {
      const s = demoSnapshot({ ...base, today: parseIsoDate(iso), now: instantOfMs(Date.parse(`${iso}T08:43:00Z`)) });
      expect(s.userSettings[0]!.weekStart).toBe(1);
      const days = new Set(s.tasks.filter((t) => t.scheduleKind === ScheduleKind.TIMED).map(dayOf));
      for (const d of week) expect(days.has(d), `${iso}: ${d}`).toBe(true);
      // The story stays on today: lunch with Anna today, the long walk tomorrow.
      expect(dayOf(s.tasks.find((t) => t.title === "Lunch with Anna")!)).toBe(iso);
    }
  });

  it("marks done exactly the tasks that end before now", () => {
    const timed = snap().tasks.filter((t) => t.scheduleKind === ScheduleKind.TIMED);
    expect(timed.some((t) => t.status === TaskStatus.DONE)).toBe(true);
    for (const t of timed) {
      const ended = instantOf(t.endAt!).epochMilliseconds <= now.epochMilliseconds;
      expect(t.status).toBe(ended ? TaskStatus.DONE : TaskStatus.TODO);
      if (ended) expect(t.completedAt).toBeDefined();
    }
  });

  it("keeps local times across a DST change", () => {
    // Europe/Chisinau leaves summer time on Sunday 2026-10-25 (+03 → +02): today Oct 24, the days after cross it.
    const s = demoSnapshot({ ...base, today: parseIsoDate("2026-10-24"), now: instantOfMs(Date.parse("2026-10-24T05:00:00Z")) });
    const lunch = s.tasks.find((t) => t.title === "Lunch with Anna")!; // today, summer time
    const walk = s.tasks.find((t) => t.title === "Long walk")!; // tomorrow, winter time
    expect(dayOf(lunch)).toBe("2026-10-24");
    expect(dayOf(walk)).toBe("2026-10-25");
    expect(minuteOfDay(instantOf(lunch.startAt!), ZONE)).toBe(12 * 60 + 30);
    expect(minuteOfDay(instantOf(walk.startAt!), ZONE)).toBe(12 * 60 + 45);
    // The same kind of wall time on both sides of the change are different UTC offsets.
    expect(new Date(Number(lunch.startAt!.seconds) * 1000).getUTCHours()).toBe(9);
    expect(new Date(Number(walk.startAt!.seconds) * 1000).getUTCHours()).toBe(10);
  });

  it("has one Inbox and four lists anyone has, each its own colour (owner 2026-11-24: not an IT team's)", () => {
    const lists = snap().lists;
    expect(lists.filter((l) => l.kind === ListKind.INBOX)).toHaveLength(1);
    const custom = lists.filter((l) => l.kind === ListKind.CUSTOM);
    expect(custom.map((l) => l.name)).toEqual(["Work", "Home", "Health", "Family & friends"]);
    expect(new Set(custom.map((l) => l.color)).size).toBe(4);
    for (const l of lists) expect(l.workspaceId).toBe(DEMO_WORKSPACE_ID);
  });

  it("leaves tasks without a date in the Inbox and every list", () => {
    const s = snap();
    const name = (id: string) => s.lists.find((l) => l.id === id)!.name;
    const loose = top(s).filter((t) => t.scheduleKind === ScheduleKind.NONE);
    const by = (n: string) => loose.filter((t) => name(t.listId) === n).length;
    expect(by("Inbox")).toBe(4);
    expect(by("Work")).toBeGreaterThanOrEqual(3);
    expect(by("Health")).toBeGreaterThanOrEqual(3);
    expect(by("Home")).toBeGreaterThanOrEqual(2);
    expect(by("Family & friends")).toBeGreaterThanOrEqual(1);
  });

  it("has two all-day bars and no Conference prep", () => {
    const s = snap();
    const bars = s.tasks.filter((t) => t.scheduleKind === ScheduleKind.ALL_DAY);
    expect(bars.map((t) => [t.title, t.startDate])).toEqual([
      ["Mom's birthday", "2026-11-25"],
      ["Pay the rent", "2026-11-26"],
    ]);
    expect(s.tasks.some((t) => t.title === "Conference prep")).toBe(false);
  });

  it("gives every task a markdown note; subtasks have none", () => {
    for (const t of top()) expect(t.descriptionMd, t.title).not.toBe("");
    expect(top().some((t) => /\*\*.+\*\*/.test(t.descriptionMd))).toBe(true);
  });

  it("has subtasks under their parent, in its list, some of them done", () => {
    const s = snap();
    const subs = s.tasks.filter((t) => t.parentTaskId !== "");
    expect(subs.length).toBeGreaterThanOrEqual(10);
    for (const c of subs) {
      const p = s.tasks.find((t) => t.id === c.parentTaskId)!;
      expect(c.listId).toBe(p.listId);
      expect(c.scheduleKind).toBe(ScheduleKind.NONE);
    }
    expect(subs.some((c) => c.status === TaskStatus.DONE)).toBe(true);
    expect(subs.some((c) => c.status === TaskStatus.TODO)).toBe(true);
    const deck = s.tasks.find((t) => t.title === "Prepare the presentation")!;
    expect(subs.filter((c) => c.parentTaskId === deck.id).map((c) => c.title)).toEqual(["Outline", "Slides", "Rehearse once"]);
  });

  it("puts Unsplash covers with their author on a few tasks, three of them in the days the demo opens on", () => {
    const covered = snap().tasks.filter((t) => t.cover !== undefined);
    expect(covered.length).toBeGreaterThanOrEqual(5);
    for (const t of covered) {
      expect(t.cover!.source).toBe(CoverSource.UNSPLASH);
      expect(t.cover!.ref).toMatch(/^https:\/\/images\.unsplash\.com\//);
      expect(t.cover!.authorName).not.toBe("");
      expect(t.cover!.photoId).not.toBe("");
    }
    const opening = covered.filter((t) => t.scheduleKind === ScheduleKind.TIMED && ["2026-11-24", "2026-11-25", "2026-11-26"].includes(dayOf(t)));
    expect(opening.length).toBeGreaterThanOrEqual(3);
  });

  it("has one settings row for the user, hiding Completed blocks and night hours; unique ids and sort keys", () => {
    const s = snap();
    expect(s.userSettings).toHaveLength(1);
    expect(s.userSettings[0]!.userId).toBe(DEMO_USER_ID);
    expect(s.userSettings[0]!.hideCompleted).toBe(true);
    expect(s.userSettings[0]!.nightHidden).toBe(true);
    expect(s.userSettings[0]!.mascotLighting).toBe(MascotLighting.CLASSIC); // as the landing's hero, owner 2026-12-19
    expect(s.userSettings[0]!.hideCompletedSubtasks).toBe(false);
    expect(s.userSettings[0]!.motto).toBe("Small steps, every day."); // owner 2026-11-24
    expect(s.userSettings[0]!.mottoHidden).toBe(false);
    const ids = [...s.lists, ...s.tasks, ...s.goals, ...s.goalCheckins].map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    const keys = s.tasks.map((t) => t.sortKey);
    expect(keys.every((k) => k !== "")).toBe(true);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("seeds two active goals with check-ins and completed steps, plus one brand-new 0% goal", () => {
    const s = snap();
    expect(s.goals.map((g) => [g.title, g.targetValue])).toEqual([
      ["Save $10,000", 10000],
      ["Read 24 books", 24],
      ["Learn Spanish", 100],
    ]);
    expect(s.goalCheckins.length).toBeGreaterThanOrEqual(8);
    const [savings, reading, spanish] = s.goals;
    for (const g of [savings!, reading!]) {
      const steps = s.tasks.filter((t) => t.goalId === g.id);
      expect(steps.filter((t) => t.status === TaskStatus.DONE).length, g.title).toBeGreaterThanOrEqual(3);
      expect(steps.some((t) => t.status === TaskStatus.TODO), g.title).toBe(true);
    }
    const spanishSteps = s.tasks.filter((t) => t.goalId === spanish!.id);
    expect(spanishSteps.length).toBeGreaterThanOrEqual(5);
    expect(spanishSteps.every((t) => t.status === TaskStatus.TODO)).toBe(true);
    expect(s.goalCheckins.filter((c) => c.goalId === spanish!.id)).toEqual([]);

    const clientMeeting = s.tasks.find((t) => t.title === "Client meeting")!;
    expect(clientMeeting.goalId).toBe(savings!.id);
    expect(clientMeeting.cover?.ref).toContain("photo-1554768804-50c1e2b50a6e");
  });
});

describe("the demo's entitlement (ADR 0064)", () => {
  it("is UNLIMITED: editing is never paused, no billing", () => {
    const s = snap();
    expect(s.entitlements.map((e) => [e.plan, e.userId, e.workspaceId, e.accessUntil])).toEqual([[Plan.UNLIMITED, DEMO_USER_ID, DEMO_WORKSPACE_ID, undefined]]);
    expect(accessOf(s.entitlements[0], Date.now())).toMatchObject({ canEdit: true, billing: false });
  });
});

describe("the demo's Google calendars (external calendars, ADR 0045)", () => {
  it("connects a work and a home account, every calendar hidden by default and loaded", () => {
    const s = snap();
    expect(s.calendarAccounts.map((a) => a.email)).toEqual(["work@example.com", "home@example.com"]);
    const [work, home] = s.calendarAccounts.map((a) => a.id);
    expect(s.externalCalendars.map((c) => [c.name, c.accountId])).toEqual([
      ["Meetings", work],
      ["Team OOO", work],
      ["Family", home],
      ["Birthdays", home],
      ["Football", home],
    ]);
    for (const c of s.externalCalendars) expect([c.hidden, c.loadState], c.name).toEqual([true, CalendarLoadState.LOADED]);
    for (const c of s.externalCalendars) expect(s.externalEvents.some((e) => e.calendarId === c.id), c.name).toBe(true);
  });

  it("the demo shows the Work meetings: a weekly sync, a 1:1, a tentative review and an all-day offsite, around today", () => {
    const s = snap();
    const byTitle = new Map(s.externalEvents.map((e) => [e.title, e]));
    expect(byTitle.get("Weekly sync")).toMatchObject({ recurring: true, conferenceUrl: expect.stringMatching(/^https:\/\/meet\.google\.com\//) });
    expect(byTitle.get("Design review")?.response).toBe(EventResponse.TENTATIVE);
    expect(byTitle.get("Team offsite")?.scheduleKind).toBe(ScheduleKind.ALL_DAY);
    const meetings = s.externalCalendars.find((c) => c.name === "Meetings")!.id;
    expect(byTitle.get("Sam out")?.calendarId).not.toBe(meetings);
    // Every event sits around today, on the visitor's wall clock.
    const first = today;
    for (const e of s.externalEvents) {
      const d = e.scheduleKind === ScheduleKind.ALL_DAY ? parseIsoDate(e.startDate)! : localDay(instantOfMs(Number(e.startAt!.seconds) * 1000), base.zone);
      const offset = d.since(first).days;
      expect(offset, e.title).toBeGreaterThanOrEqual(-1);
      expect(offset, e.title).toBeLessThanOrEqual(4);
    }
  });
});
