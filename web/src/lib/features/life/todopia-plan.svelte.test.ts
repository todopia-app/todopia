import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { flushSync } from "svelte";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createCommands, createRegistry } from "../../commands";
import { commandDefs } from "../../commands/defs";
import { loadRareSteps } from "../../commands/rare-steps-chunk";
import { resetUuidv7ForTest } from "../../core/id";
import { GoalMeasure, ListKind, ScheduleKind, TaskStatus, type Task } from "../../core/pb/todopia/sync/v1/entities_pb";
import { SnapshotSchema } from "../../core/pb/todopia/sync/v1/sync_pb";
import { atWallTime, deviceZone, parseIsoDate, timestampOf } from "../../core/time";
import { createSyncEngine, type SyncEngine } from "../../sync";
import type { Plan } from "../../life/plan";
import { fakeContext, type FakeContext } from "../../../../test/commands-fixtures";
import { calendarAccount, externalCalendar, externalEvent, goal, goalCheckin, list, repeating, settings, task, ts } from "../../../../test/sync-fixtures";
import { todopiaPlan } from "./todopia-plan.svelte";

// The tasks of todopia as the life pages see them, on a real engine that never leaves this device (ADR 0042).

const [YESTERDAY, TODAY, TOMORROW] = ["2026-12-26", "2026-12-27", "2026-12-28"] as const;
const zone = deviceZone();
/** An hour of a day on this device's clock, `at(TODAY, 23.5)`. */
const at = (day: string, hour: number) => atWallTime(parseIsoDate(day), hour * 60, zone);
const allDay = (id: string, day: string, over: Partial<Task> = {}) => task(id, { title: id, listId: "inbox", status: TaskStatus.TODO, scheduleKind: ScheduleKind.ALL_DAY, startDate: day, endDate: day, ...over });
const timed = (id: string, day: string, from: number, to: number, over: Partial<Task> = {}) =>
  task(id, { title: id, listId: "inbox", status: TaskStatus.TODO, scheduleKind: ScheduleKind.TIMED, startAt: timestampOf(at(day, from)), endAt: timestampOf(at(day, to)), tz: zone, ...over });
const undated = (id: string, over: Partial<Task> = {}) => task(id, { title: id, listId: "inbox", status: TaskStatus.TODO, scheduleKind: ScheduleKind.NONE, ...over });
const done = (id: string, day: string, hour: number, over: Partial<Task> = {}) => undated(id, { status: TaskStatus.DONE, completedAt: timestampOf(at(day, hour)), ...over });

let engine: SyncEngine;
let stop: () => void;

async function open(snapshot: MessageInitShape<typeof SnapshotSchema> = {}, taskMinutes = 60): Promise<{ plan: Plan; ctx: FakeContext; undo(): void; moveTo(day: string): void }> {
  engine = createSyncEngine({
    workspaceId: "w",
    baseUrl: "",
    local: { snapshot: create(SnapshotSchema, { syncId: 1n, lists: [list("inbox", { kind: ListKind.INBOX, sortKey: "A" }), list("work", { color: "blue" })], userSettings: [settings("s1", "u1")], ...snapshot }) },
  });
  await engine.start();
  const ctx = fakeContext(engine, { inboxId: () => "inbox" });
  const commands = createCommands(ctx, createRegistry(commandDefs), { apple: false });
  let today = $state<string>(TODAY);
  let plan!: Plan;
  stop = $effect.root(() => {
    plan = todopiaPlan({ engine, commands, today: () => today, taskMinutes: () => taskMinutes });
  });
  flushSync();
  return { plan, ctx, undo: () => void commands.run("app.undo"), moveTo: (day) => (today = day) };
}
const titles = (events: readonly { title: string }[]) => events.map(({ title }) => title);
const names = (tasks: readonly { t: string }[]) => tasks.map(({ t }) => t);

beforeAll(() => loadRareSteps());
beforeEach(() => {
  resetUuidv7ForTest();
  vi.useFakeTimers({ toFake: ["Date"], now: at(TODAY, 14).epochMilliseconds });
});
afterEach(async () => {
  stop();
  await engine.stop();
  vi.useRealTimers();
});

describe("a day", () => {
  it("has whole days first, in the calendar's order, then the hours by the clock", async () => {
    const { plan } = await open({
      tasks: [timed("Dinner", TODAY, 19, 21), timed("Swim", TODAY, 7.5, 8.25), allDay("B", TODAY, { sortKey: "b" }), allDay("A", TODAY, { sortKey: "a" }), allDay("Later", TOMORROW), timed("Early", TOMORROW, 6, 7)],
    });
    expect(titles(plan.on(TODAY))).toEqual(["A", "B", "Swim", "Dinner"]);
    expect(plan.on(TODAY)[0]).toMatchObject({ allDay: true, date: TODAY });
    expect(plan.on(TODAY)[2]).toMatchObject({ s: 7.5, e: 8.25 });
    expect(titles(plan.on(TOMORROW))).toEqual(["Later", "Early"]);
    expect(plan.on("no day")).toEqual([]);
  });

  it("shows neither notes nor what will not be done nor the trash; what is done stays, ticked", async () => {
    const { plan } = await open({
      tasks: [
        allDay("Done", TODAY, { status: TaskStatus.DONE, completedAt: timestampOf(at(TODAY, 9)) }),
        allDay("Dropped", TODAY, { status: TaskStatus.WONT_DO, completedAt: timestampOf(at(TODAY, 9)) }),
        allDay("Gone", TODAY, { deletedAt: timestampOf(at(TODAY, 9)), trashBatchId: "b" }),
        timed("Call", TODAY, 9, 10),
      ],
    });
    expect(plan.on(TODAY).map(({ title, done: ticked }) => [title, !!ticked])).toEqual([["Done", true], ["Call", false]]);
  });

  it("holds what goes over midnight on both days, whole, as the calendar draws it", async () => {
    const { plan } = await open({ tasks: [timed("New year", TODAY, 23, 25)] });
    for (const day of [TODAY, TOMORROW]) expect(plan.on(day)).toMatchObject([{ title: "New year", allDay: true }]);
    expect(plan.on(YESTERDAY)).toEqual([]);
  });

  it("shows a series on its days; ticking one ticks that day only", async () => {
    const { plan, undo } = await open({ tasks: [repeating("yoga", "FREQ=DAILY", { kind: "allDay", start: TODAY, end: TODAY }, { title: "Yoga", listId: "inbox" })] });
    const [today] = plan.on(TODAY);
    const [tomorrow] = plan.on(TOMORROW);
    expect([today, tomorrow]).toMatchObject([{ title: "Yoga" }, { title: "Yoga", repeats: true }]);
    plan.toggle(tomorrow!.id);
    flushSync();
    expect([plan.on(TODAY), plan.on(TOMORROW)].map((day) => day.map((event) => !!event.done))).toEqual([[false], [true]]);
    undo();
    expect(plan.on(TOMORROW).map((event) => !!event.done)).toEqual([false]);
  });

  it("shows the events of connected calendars, to be read only", async () => {
    const { plan, ctx } = await open({
      tasks: [timed("Lunch", TODAY, 12, 13)],
      calendarAccounts: [calendarAccount("acc")],
      externalCalendars: [externalCalendar("cal", { accountId: "acc" })],
      externalEvents: [externalEvent("ev", { calendarId: "cal", title: "Standup", scheduleKind: ScheduleKind.TIMED, startAt: timestampOf(at(TODAY, 9)), endAt: timestampOf(at(TODAY, 9.5)), tz: zone })],
    });
    const [standup] = plan.on(TODAY);
    expect(standup).toMatchObject({ title: "Standup", s: 9, e: 9.5, external: true });
    expect(names(plan.three)).toEqual(["Lunch"]);
    plan.open(standup!.id);
    expect(ctx.run).not.toHaveBeenCalled();
    expect(ctx.ui.openEditor).not.toHaveBeenCalled();
  });
});

describe("today's three and later", () => {
  it("the first three tasks of today, and how many more there are", async () => {
    const { plan, moveTo } = await open({ tasks: [timed("Swim", TODAY, 7, 8), ...["a", "b", "c"].map((id) => allDay(id, TODAY, { sortKey: id })), allDay("Next", TOMORROW)] });
    expect([names(plan.three), plan.more]).toEqual([["a", "b", "c"], 1]);
    moveTo(TOMORROW);
    expect([names(plan.three), plan.more]).toEqual([["Next"], 0]);
  });

  it("what is typed takes a place of today while there is one, and waits in the Inbox after that", async () => {
    const { plan, ctx } = await open();
    // The list last added to in the sidebar is another one: what is typed here belongs to the Inbox all the same.
    ctx.view.setTarget("work");
    for (const title of ["First", "Second", "Third"]) plan.addToday(title);
    plan.addToday("Fourth");
    plan.addLater("Fifth");
    flushSync();
    expect(names(plan.three)).toEqual(["First", "Second", "Third"]);
    expect(names(plan.later)).toEqual(["Fourth", "Fifth"]);
    expect(new Set([...engine.tasks.values()].map(({ listId }) => listId))).toEqual(new Set(["inbox"]));
  });

  it("later is the Inbox's own: no other list, no backlog, no note, no date", async () => {
    const { plan } = await open({
      tasks: [undated("Bank"), undated("Elsewhere", { listId: "work" }), undated("Someday", { status: TaskStatus.BACKLOG }), undated("A note", { status: TaskStatus.NOTE }), allDay("Dated", TOMORROW), done("Finished", TODAY, 9)],
    });
    expect(names(plan.later)).toEqual(["Bank"]);
  });

  it("a task goes from today to later and back, and each is one step of ⌘Z", async () => {
    const { plan, undo } = await open({ tasks: [allDay("a", TODAY)] });
    plan.move("a", "later");
    expect([names(plan.three), names(plan.later)]).toEqual([[], ["a"]]);
    plan.move("a", "today");
    expect([names(plan.three), names(plan.later)]).toEqual([["a"], []]);
    undo();
    undo();
    expect(names(plan.three)).toEqual(["a"]);
  });

  it("the three are the first unfinished ones, with their hours; a finished one makes room, and can be opened again", async () => {
    const { plan } = await open({ tasks: [...["a", "b"].map((id) => allDay(id, TODAY, { sortKey: id })), timed("Swim", TODAY, 7.5, 8), timed("Call", TODAY, 9, 10), timed("Dinner", TODAY, 19, 21)] });
    expect(plan.three.map(({ t, s }) => [t, s])).toEqual([["a", undefined], ["b", undefined], ["Swim", 7.5]]);
    plan.toggle("b");
    plan.toggle("a");
    expect([names(plan.three), plan.more, names(plan.finished)]).toEqual([["Swim", "Call", "Dinner"], 0, ["a", "b"]]);
    plan.toggle("b");
    expect([names(plan.three), plan.more, names(plan.finished)]).toEqual([["b", "Swim", "Call"], 1, ["a"]]);
    for (const id of ["b", "Swim", "Call", "Dinner"]) plan.toggle(id);
    expect([names(plan.three), plan.more, names(plan.finished)]).toEqual([[], 0, ["Dinner", "Call", "Swim", "b", "a"]]);
  });

  it("the finished ones are today's, the last one first; at midnight they are gone", async () => {
    const ticked = (id: string, day: string, hour: number) => allDay(id, day, { status: TaskStatus.DONE, completedAt: timestampOf(at(TODAY, hour)) });
    const { plan, moveTo } = await open({ tasks: [ticked("early", TODAY, 8), ticked("late", TODAY, 13), ticked("noon", TODAY, 12), ticked("ahead", TOMORROW, 9), allDay("open", TODAY), done("undated", TODAY, 10)] });
    expect(names(plan.finished)).toEqual(["late", "noon", "early"]);
    moveTo(TOMORROW);
    expect([names(plan.three), names(plan.finished)]).toEqual([[], ["ahead"]]);
  });

  it("today's one of a series is finished for today and makes room", async () => {
    const { plan, undo } = await open({ tasks: [repeating("yoga", "FREQ=DAILY", { kind: "allDay", start: TODAY, end: TODAY }, { title: "Yoga", listId: "inbox" }), timed("Swim", TODAY, 7, 8)] });
    expect(names(plan.three)).toEqual(["Yoga", "Swim"]);
    plan.toggle(plan.three[0]!.id);
    expect([names(plan.three), names(plan.finished)]).toEqual([["Swim"], ["Yoga"]]);
    undo();
    expect([names(plan.three), names(plan.finished)]).toEqual([["Yoga", "Swim"], []]);
  });

  it("what is typed finds a place while fewer than three are unfinished", async () => {
    const { plan } = await open({ tasks: ["a", "b", "c"].map((id) => allDay(id, TODAY, { sortKey: id })) });
    plan.toggle("a");
    plan.addToday("New");
    plan.addToday("Waits");
    expect([new Set(names(plan.three)), names(plan.later)]).toEqual([new Set(["b", "c", "New"]), ["Waits"]]);
  });

  it("the unfinished ones change places with finished ones between them in the calendar", async () => {
    const ticked = (id: string) => allDay(id, TODAY, { headerSortKey: id, status: TaskStatus.DONE, completedAt: timestampOf(at(TODAY, 9)) });
    const { plan } = await open({ tasks: [allDay("a", TODAY, { headerSortKey: "a" }), ticked("b"), allDay("c", TODAY, { headerSortKey: "c" }), ticked("d"), allDay("e", TODAY, { headerSortKey: "e" })] });
    expect(names(plan.three)).toEqual(["a", "c", "e"]);
    plan.place("e", 1);
    expect(names(plan.three)).toEqual(["a", "e", "c"]);
    plan.place("a", 2);
    expect(names(plan.three)).toEqual(["e", "c", "a"]);
    plan.place("c", 0);
    expect(names(plan.three)).toEqual(["c", "e", "a"]);
  });

  it("what began before today keeps its place on top, and the others change theirs below it", async () => {
    const { plan } = await open({ tasks: [allDay("Trip", YESTERDAY, { endDate: TODAY }), ...["a", "b"].map((id) => allDay(id, TODAY, { headerSortKey: id })), timed("Swim", TODAY, 7, 8)] });
    plan.toggle("Swim");
    expect(names(plan.three)).toEqual(["Trip", "a", "b"]);
    expect([plan.canPlace("Trip", 1), plan.canPlace("a", 0), plan.canPlace("b", 1)]).toEqual([false, false, true]);
    plan.place("b", 1);
    expect(names(plan.three)).toEqual(["Trip", "b", "a"]);
  });

  it("whole days change places by hand; the hours keep theirs", async () => {
    const { plan } = await open({ tasks: [...["a", "b"].map((id) => allDay(id, TODAY, { sortKey: id })), timed("Swim", TODAY, 7, 8)] });
    plan.place("a", 1);
    expect(names(plan.three)).toEqual(["b", "a", "Swim"]);
    plan.place("a", 0);
    expect(names(plan.three)).toEqual(["a", "b", "Swim"]);
    plan.place("Swim", 0);
    plan.place("a", 2);
    expect(names(plan.three)).toEqual(["a", "b", "Swim"]);
  });
});

describe("changes", () => {
  it("adds a task with hours, or for a whole day", async () => {
    const { plan } = await open();
    plan.addEvent({ title: "Swim", date: TOMORROW, s: 7.5, e: 8.25 });
    plan.addEvent({ title: "Call", date: TOMORROW, s: 10 });
    plan.addEvent({ title: "Birthday", date: TOMORROW });
    expect(plan.on(TOMORROW)).toMatchObject([
      { title: "Birthday", allDay: true },
      { title: "Swim", s: 7.5, e: 8.25 },
      { title: "Call", s: 10, e: 11 },
    ]);
    expect([...engine.tasks.values()].every(({ listId }) => listId === "inbox")).toBe(true);
  });

  it("moves the hours, renames, and opens the editor in full", async () => {
    const { plan, ctx } = await open({ tasks: [timed("Swim", TODAY, 7, 8)] });
    plan.reschedule("Swim", 9.25, 10.75);
    plan.rename("Swim", "Swim far");
    expect(plan.on(TODAY)).toMatchObject([{ title: "Swim far", s: 9.25, e: 10.75 }]);
    plan.open("Swim");
    expect(ctx.ui.openEditor).toHaveBeenCalledWith(expect.objectContaining({ id: "Swim", mode: "full" }));
  });

  it("moves a task shorter than it is drawn as it is", async () => {
    const { plan } = await open({ tasks: [timed("Pills", TODAY, 9, 9 + 5 / 60)] });
    const lasts = () => {
      const { startAt, endAt } = engine.tasks.get("Pills")!;
      return Number(endAt!.seconds - startAt!.seconds) / 60;
    };
    const [shown] = plan.on(TODAY);
    expect(shown!.e! - shown!.s!).toBe(0.25);
    plan.reschedule("Pills", 10, 10.25);
    expect(plan.on(TODAY)[0]!.s).toBe(10);
    expect(lasts()).toBe(5);
    // The toast's Undo.
    plan.reschedule("Pills", 9, 9.25);
    expect(lasts()).toBe(5);
  });

  it("gives one of later a time today, as long as the person's tasks last, in one step of ⌘Z", async () => {
    const { plan, undo } = await open({ tasks: [undated("Bank")] }, 5);
    plan.reschedule("Bank", 13.25, 13.25 + plan.taskHours);
    expect(names(plan.later)).toEqual([]);
    expect(plan.on(TODAY)).toMatchObject([{ title: "Bank", s: 13.25 }]);
    const { startAt, endAt } = engine.tasks.get("Bank")!;
    expect(Number(endAt!.seconds - startAt!.seconds) / 60).toBe(5);
    undo();
    expect([names(plan.later), plan.on(TODAY)]).toEqual([["Bank"], []]);
  });

  it("removes to the trash, and ⌘Z brings it back", async () => {
    const { plan, undo } = await open({ tasks: [undated("Bank")] });
    plan.remove("Bank");
    expect(plan.later).toEqual([]);
    expect(engine.tasks.get("Bank")?.deletedAt).toBeDefined();
    undo();
    expect(names(plan.later)).toEqual(["Bank"]);
  });
});

describe("finished tasks by day", () => {
  it("are counted on the day of this device's clock, for a week, midnight included", async () => {
    const { plan } = await open({
      tasks: [done("late", YESTERDAY, 23.9), done("early", TODAY, 0.1), done("noon", TODAY, 12, { listId: "work" }), done("a week ago", "2026-12-21", 0), done("older", "2026-12-20", 23.9), done("trash", TODAY, 9, { deletedAt: timestampOf(at(TODAY, 10)), trashBatchId: "b" }), undated("open")],
    });
    expect(plan.done).toEqual({ [TODAY]: 2, [YESTERDAY]: 1, "2026-12-21": 1 });
  });

  it("count what was ticked a moment ago, before the server has said when", async () => {
    const { plan } = await open({ tasks: [allDay("a", TODAY)] });
    expect(plan.done).toEqual({});
    plan.toggle("a");
    expect(plan.done).toEqual({ [TODAY]: 1 });
    expect(plan.finished).toMatchObject([{ t: "a", done: true }]);
    plan.toggle("a");
    expect(plan.done).toEqual({});
  });
});

describe("goals", () => {
  it("by a number: where they are, where they go, by when; in the sidebar's order, the trash left out", async () => {
    const { plan, ctx } = await open({
      goals: [goal("g", { title: "Followers", startValue: 0, targetValue: 1000, deadline: "2027-06-01", area: "work", color: "green" }), goal("closed", { deletedAt: timestampOf(at(TODAY, 9)), trashBatchId: "b" })],
      goalCheckins: [goalCheckin("c", "g", { value: 250, date: YESTERDAY })],
    });
    expect(plan.goals).toMatchObject([{ id: "g", title: "Followers", share: 0.25, number: { at: "250" }, by: "2027-06-01", area: "work", c: "var(--pop-green-ink)", moved: YESTERDAY }]);
    plan.openGoal("g");
    expect(ctx.ui.openGoal).toHaveBeenCalledWith("g");
  });

  it("by steps: the open ones in order, the done one; a tick moves the goal; Later shows each goal's next step only", async () => {
    const step = (id: string, over = {}) => undated(id, { goalId: "g", sortKey: id, ...over });
    const { plan } = await open({
      goals: [goal("g", { measure: GoalMeasure.STEPS, area: "body", color: "orange" })],
      tasks: [step("a"), step("b"), step("c", { status: TaskStatus.DONE }), step("n", { status: TaskStatus.NOTE }), step("w", { status: TaskStatus.WONT_DO }), undated("free", { sortKey: "z" })],
    });
    const [only] = plan.goals;
    expect(only).toMatchObject({ share: 1 / 3, steps: { open: [{ id: "a" }, { id: "b" }], done: [{ id: "c" }] } });
    expect(only).not.toHaveProperty("c");
    expect(plan.later.map(({ id }) => id)).toEqual(["a", "free"]);
    plan.toggle("a");
    expect(plan.goals[0]!.share).toBeCloseTo(2 / 3);
    expect(plan.later.map(({ id }) => id)).toEqual(["b", "free"]);
  });
});

describe("notes", () => {
  const lists = [
    list("inbox", { kind: ListKind.INBOX, sortKey: "A" }),
    list("work", { name: "Work", color: "blue", sortKey: "b" }),
    list("trips", { name: "Trips", color: "green", sortKey: "c" }),
    list("gone", { name: "Gone", sortKey: "d", deletedAt: ts(5) }),
  ];
  const note = (id: string, changed: number, over: Partial<Task> = {}) => undated(id, { status: TaskStatus.NOTE, updatedAt: ts(changed), ...over });

  it("are those of every list, nested ones too: the pinned ones first, then the one changed last", async () => {
    const { plan } = await open({
      lists,
      tasks: [note("Old", 10, { listId: "trips" }), note("New", 30), note("Kept", 1, { pinned: true, listId: "work" }), undated("Call", { listId: "work" }), note("Under a task", 20, { parentTaskId: "Call", listId: "work" }), note("Thrown away", 40, { deletedAt: ts(41) }), note("Of a list in the trash", 50, { listId: "gone" })],
    });
    expect(titles(plan.notes)).toEqual(["Kept", "New", "Under a task", "Old"]);
    expect(plan.notes[0]).toMatchObject({ pinned: true, at: 1, list: { id: "work", name: "Work", c: "var(--pop-blue-ink)" } });
    expect(plan.noteLists.map(({ id }) => id)).toEqual(["inbox", "work", "trips"]);
  });

  it("one is pinned and let go again, each an undo step", async () => {
    const { plan, undo } = await open({ tasks: [note("A", 2), note("B", 1)] });
    plan.pinNote("B");
    expect(titles(plan.notes)).toEqual(["B", "A"]);
    plan.pinNote("B");
    expect(plan.notes.map(({ pinned }) => pinned)).toEqual([false, false]);
    undo();
    expect(plan.notes[0]).toMatchObject({ title: "B", pinned: true });
  });

  it("a jotted one goes to the list Notes, which is made with the first", async () => {
    const { plan, undo } = await open();
    plan.addNote("That soup");
    plan.addNote(`${"ten words of a longer thought that is not a title any more"} and goes on`);
    expect(plan.notes.map(({ list: { name } }) => name)).toEqual(["Notes", "Notes"]);
    expect(plan.noteLists).toHaveLength(1);
    expect(plan.notes.find(({ text }) => text !== "")).toMatchObject({ title: "ten words of a longer thought that is not a title any more…", text: "ten words of a longer thought that is not a title any more and goes on" });
    undo();
    undo();
    expect([plan.notes.length, [...engine.lists.values()].some(({ name }) => name === "Notes")]).toEqual([0, false]);
  });

  it("one opens in the full editor, a new one over the page it was asked for on", async () => {
    const { plan, ctx } = await open({ tasks: [note("A", 1)] });
    plan.openNote("A");
    expect(ctx.ui.openEditor).toHaveBeenLastCalledWith({ id: "A", mode: "full" });
    plan.newNote("work");
    const made = plan.notes.find(({ title }) => title === "")!;
    expect(made.list.id).toBe("work");
    expect(ctx.ui.openEditor).toHaveBeenLastCalledWith({ id: made.id, mode: "full" });
    expect(ctx.ui.navigate).not.toHaveBeenCalled();
  });
});
