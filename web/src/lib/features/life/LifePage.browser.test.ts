import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { flushSync } from "svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../../ui/tokens.css";
import { commandDefs, createCommands, createRegistry } from "../../commands";
import { ListKind, ScheduleKind, TaskStatus } from "../../core/pb/todopia/sync/v1/entities_pb";
import { SnapshotSchema } from "../../core/pb/todopia/sync/v1/sync_pb";
import { deviceZone, localDay, nowInstant } from "../../core/time";
import { createSyncEngine, type SyncEngine } from "../../sync";
import { fakeAccess, fakeContext } from "../../../../test/commands-fixtures";
import { Cell } from "../../../../test/reactive.svelte";
import { lifeRecord, list, settings, task } from "../../../../test/sync-fixtures";
import LifeOverlays from "./LifeOverlays.svelte";
import LifePage from "./LifePage.svelte";
import { pageOfClick } from "./go";
import { updateRecord } from "../../life/mutations";
import { updateTask } from "../../model/task-update";
import { startLife, type LifeSession } from "./session.svelte";

// A life page in the place of the calendar, with the real session on an engine that never leaves this device (ADR 0042).

const today = () => localDay(nowInstant(), deviceZone()).toString();
let engine: SyncEngine | undefined;
let session: LifeSession | undefined;

async function open(o: MessageInitShape<typeof SnapshotSchema> = {}, props: Partial<{ page: "today" | "notes" | "journal" | "money" | "vision"; arrived: boolean }> = {}) {
  engine = createSyncEngine({
    workspaceId: "w",
    baseUrl: "",
    local: { snapshot: create(SnapshotSchema, { syncId: 1n, lists: [list("inbox", { kind: ListKind.INBOX })], userSettings: [settings("s1", "u1")], ...o }) },
  });
  await engine.start();
  const access = new Cell(fakeAccess().current);
  const ctx = fakeContext(engine, { inboxId: () => "inbox", access: { get current() { return access.value; } } });
  const commands = createCommands(ctx, createRegistry(commandDefs), { apple: false });
  session = await startLife({ engine, commands, language: "en", habits: () => ({ hour12: true, firstDay: 1 }), taskMinutes: () => 60, weather: () => null, onproblem: vi.fn() });
  const screen = await render(LifePage, { props: { session, commands, page: "notes", theme: "light", arrived: false, ...props } });
  return { ctx, commands, session, screen, engine, access };
}
const heading = () => page.getByRole("heading", { level: 1 });

afterEach(async () => {
  session?.dispose();
  session = undefined;
  await engine?.stop();
  engine = undefined;
});

describe("LifePage", () => {
  it("is a named landmark, and a start leaves the focus alone", async () => {
    await open();
    await expect.element(page.getByRole("main", { name: "Notes" })).toBeVisible();
    await expect.element(heading()).toBeVisible();
    expect(document.activeElement).toBe(document.body);
  });

  it("another page takes the place of the first, and its heading the focus", async () => {
    const { screen } = await open();
    await expect.element(page.getByRole("main", { name: "Notes" })).toBeVisible();
    await screen.rerender({ page: "journal" });
    await expect.element(page.getByRole("main", { name: "Journal" })).toBeVisible();
    await expect.element(heading()).toHaveFocus();
    expect(heading().elements()).toHaveLength(1);
  });

  it("leaves the focus to a window that opened with the page (a new note from ⌘K)", async () => {
    const { screen } = await open();
    await expect.element(page.getByRole("main", { name: "Notes" })).toBeVisible();
    const editor = document.createElement("div");
    editor.setAttribute("aria-modal", "true");
    document.body.append(editor);
    try {
      await screen.rerender({ page: "journal" });
      await expect.element(page.getByRole("main", { name: "Journal" })).toBeVisible();
      await expect.element(heading()).not.toHaveFocus();
    } finally {
      editor.remove();
    }
  });

  it("a page that came by a click takes the focus, too", async () => {
    await open({}, { arrived: true });
    await expect.element(heading()).toHaveFocus();
  });

  it("the last of several pages asked for in a row is the one shown", async () => {
    const { screen } = await open();
    for (const id of ["money", "journal", "notes", "money"] as const) void screen.rerender({ page: id });
    await expect.element(page.getByRole("main", { name: "Money" })).toBeVisible();
  });

  it("a plain click on a link stays in the app; one for a new tab is the browser's", async () => {
    const { ctx } = await open({}, { page: "today" });
    const books = page.getByRole("link", { name: "Open library" });
    await expect.element(books).toHaveAttribute("href", "/app/library");
    const kept: boolean[] = [];
    // After the page's own listener; a link followed here would leave the test.
    const watch = (event: Event) => (kept.push(event.defaultPrevented), event.preventDefault());
    addEventListener("click", watch);
    try {
      for (const held of [{}, { metaKey: true }]) books.element().dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...held }));
    } finally {
      removeEventListener("click", watch);
    }
    expect(kept).toEqual([true, false]);
    expect(ctx.ui.navigate).toHaveBeenCalledExactlyOnceWith({ name: "page", page: "library" });
  });
});

describe("the session", () => {
  const dated = task("t1", { title: "Call Nora", listId: "inbox", status: TaskStatus.TODO, scheduleKind: ScheduleKind.ALL_DAY, startDate: today(), endDate: today() });

  it("shows todopia's own tasks on Today; a tick there is the task's, and is counted once", async () => {
    const { session: life, engine: e, commands } = await open({ tasks: [dated] }, { page: "today" });
    await page.getByRole("button", { name: "Call Nora", exact: true }).click();
    expect(e.tasks.get("t1")!.status).toBe(TaskStatus.DONE);
    await expect.poll(() => life.planner.s.doneTasks[today()]).toBe(1);
    commands.run("app.undo");
    expect(e.tasks.get("t1")!.status).toBe(TaskStatus.TODO);
    await expect.poll(() => life.planner.s.doneTasks[today()]).toBe(0);
  });

  it("writes what a page changed; ⌘Z takes it back on the page", async () => {
    const { session: life, engine: e, commands } = await open({ lifeRecords: [lifeRecord("r1", "board", "n", { x: 3, y: 30, w: 20, r: 0, words: "Soup", _o: 1 })] }, { page: "vision" });
    await expect.element(page.getByText("Soup", { exact: true })).toBeVisible();
    life.planner.upd("board", "n", { words: "Better soup" });
    life.flush();
    expect(JSON.parse(e.lifeRecords.get("r1")!.data)).toMatchObject({ words: "Better soup" });
    await expect.element(page.getByText("Better soup", { exact: true })).toBeVisible();
    commands.run("app.undo");
    await expect.element(page.getByText("Soup", { exact: true })).toBeVisible();
    expect(JSON.parse(e.lifeRecords.get("r1")!.data)).toMatchObject({ words: "Soup" });
  });

  it("can only be read once the access has ended", async () => {
    const { ctx, session: life, engine: e, access } = await open({ tasks: [dated], lifeRecords: [lifeRecord("r1", "board", "n", { x: 3, y: 30, w: 20, r: 0, words: "Soup", _o: 1 })] }, { page: "vision" });
    const write = page.getByRole("button", { name: "Words", exact: true });
    await expect.element(write).toBeEnabled();
    // What was typed in the moment before is kept, as an editor's text is (billing spec §5.4): the engine holds it.
    life.planner.upd("board", "n", { words: "Just in time" });
    access.value = fakeAccess({ canEdit: false }).current;
    await expect.element(write).toBeDisabled();
    life.flush();
    await expect.element(page.getByText("Just in time", { exact: true })).toBeVisible();
    expect(JSON.parse(e.lifeRecords.get("r1")!.data)).toMatchObject({ words: "Just in time" });
    // Nothing is counted, and nobody is asked to pay for a count.
    const before = e.lifeRecords.size;
    e.mutate([{ ...updateTask(e.tasks.get("t1")!, { status: TaskStatus.DONE }, ["status"]), clientMutId: "0193f5a2-7c1d-7b3e-9f00-000000000001" }]);
    flushSync();
    life.flush();
    expect(e.lifeRecords.size).toBe(before);
    expect(ctx.ui.openPaywall).not.toHaveBeenCalled();
    access.value = fakeAccess().current;
    await expect.element(write).toBeEnabled();
  });

  it("writes what still waits when it ends", async () => {
    const { session: life, engine: e } = await open();
    life.planner.set({ name: "Aria" });
    life.dispose();
    session = undefined;
    expect([...e.lifeRecords.values()].map(({ key, data }) => [key, JSON.parse(data) as unknown])).toContainEqual(["profile", { name: "Aria", welcomed: false }]);
  });

  it("counts a day's tasks when a task changes, and leaves another device's count of it alone", async () => {
    // Its zone puts one more task into today: correcting it would start an endless exchange.
    const id = `tasks:${today()}`;
    const { session: life, engine: e } = await open({ tasks: [dated], lifeRecords: [lifeRecord("r1", "doc", id, { v: 1 })] });
    const count = () => (JSON.parse(e.lifeRecords.get("r1")!.data) as { v: number }).v;
    life.flush();
    const first = count();
    e.mutate([{ ...updateRecord("r1", '{"v":3}'), clientMutId: "0193f5a2-7c1d-7b3e-9f00-000000000001" }]);
    await expect.poll(() => life.planner.s.doneTasks[today()]).toBe(3);
    flushSync();
    life.flush();
    expect([first, count()]).toEqual([0, 3]);
  });

  it("quick add opens over any page and closes behind itself", async () => {
    const { session: life, engine: e } = await open();
    const onjotted = vi.fn();
    await render(LifeOverlays, { props: { session: life, theme: "light", open: "jot", onclose: onjotted, onaccount: () => {} } });
    await page.getByRole("textbox", { name: "What’s on your mind?" }).fill("call the bank, $4 coffee");
    await page.getByRole("button", { name: "Add 2 things" }).click();
    flushSync();
    expect(onjotted).toHaveBeenCalledOnce();
    life.flush();
    expect([...e.tasks.values()].map(({ title }) => title)).toEqual(["Call the bank"]);
    expect([...e.lifeRecords.values()].filter(({ collection }) => collection === "tx")).toHaveLength(1);
  });
});

describe("pageOfClick", () => {
  const ask = (href: string, init: MouseEventInit = {}, before?: (event: Event) => void) => {
    const link = document.body.appendChild(document.createElement("a"));
    link.setAttribute("href", href);
    link.innerHTML = "<b>inside</b>";
    let asked: ReturnType<typeof pageOfClick>;
    if (before) link.addEventListener("click", before);
    document.body.addEventListener("click", (event) => ((asked = pageOfClick(event)), event.preventDefault()), { once: true });
    link.firstElementChild!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...init }));
    link.remove();
    return asked;
  };

  it("reads our own addresses", () => {
    expect(ask("/app/journal")).toEqual({ page: "journal" });
    expect(ask("/app/area/body")).toEqual({ page: "area", area: "body" });
    expect(ask("/app/calendar")).toEqual({ page: "calendar" });
    expect(ask("/app/checkin")).toEqual({ page: "reset" });
  });

  it("leaves every other address and every other click to the browser", () => {
    for (const href of ["https://example.com/app/journal", "/app/nowhere", "/app/reset", "/privacy", "#top", "/app/journal?x=1"]) expect(ask(href), href).toBeUndefined();
    for (const init of [{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }]) expect(ask("/app/journal", init), JSON.stringify(init)).toBeUndefined();
    expect(ask("/app/journal", {}, (event) => event.preventDefault())).toBeUndefined();
  });
});
