import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../lib/ui/tokens.css";
import { ListKind, TaskStatus, type Task } from "../lib/core/pb/todopia/sync/v1/entities_pb";
import { commandDefs, createCommands, createRegistry, isApplePlatform } from "../lib/commands";
import { fakeContext, fakeEngine, fakeUi, fakeView } from "../../test/commands-fixtures";
import { list, repeating, task, ts } from "../../test/sync-fixtures";
import type { DragItem } from "../lib/model/drop";
import { createDropZones } from "../lib/widgets";
import type * as TaskEditorModule from "../lib/widgets/task-editor";
import { createEditorPort } from "./editor-port.svelte";
import TaskEditorHost from "./TaskEditorHost.svelte";
import { createHeadingFolds } from "./heading-folds";

// The task editor's host (spec M2c §6.2, §6.5): compact in a `Popover` beside the task's row, full
// in a header-less `Dialog`; the description is flushed before every re-target, mode change, close
// and unmount; the editor closes when its task is gone (Review Focus 2–3). The editor itself is a
// lazy chunk (M5b R1): "Loading…" in the popover or dialog while it is pending, a message when the
// load fails (the next open retries). Most cases use the real chunk; `held` replaces its loader.

const chunk = vi.hoisted(() => ({ held: undefined as { load: () => Promise<unknown> } | undefined }));

vi.mock("./task-editor-chunk", async () => {
  const actual = await vi.importActual<typeof import("./task-editor-chunk")>("./task-editor-chunk");
  return {
    loadTaskEditor: () => (chunk.held ? chunk.held.load() : actual.loadTaskEditor()),
    loadedTaskEditor: () => (chunk.held ? undefined : actual.loadedTaskEditor()),
  };
});

// The cover picker talks to a fake proxy: no test reaches the network.
vi.mock("../lib/sync/photos", () => ({
  createPhotosClient: () => ({
    search: () => Promise.resolve({ ok: true, value: { totalPages: 1, photos: [] } }),
    use: () => Promise.resolve({ ok: true, value: undefined }),
  }),
}));

const mod = isApplePlatform() ? "Meta" : "Control";
const rowsAdded: HTMLElement[] = [];

/** A sidebar row stand-in: the slot carries `data-task-id`, its title button `data-drag-handle`. */
function row(id: string, title: string, top = 100): HTMLElement {
  const slot = document.createElement("div");
  slot.dataset.taskId = id;
  slot.style.cssText = `position: fixed; top: ${top}px; right: 16px; width: 280px; height: 32px;`;
  const button = document.createElement("button");
  button.type = "button";
  button.dataset.dragHandle = "";
  button.textContent = title;
  slot.append(button);
  document.body.append(slot);
  rowsAdded.push(slot);
  return slot;
}

async function setup(o: { tasks?: Task[]; narrow?: boolean } = {}) {
  const engine = fakeEngine({
    reactive: true,
    lists: [list("l1", { kind: ListKind.INBOX, name: "Inbox", sortKey: "a" })],
    tasks: o.tasks ?? [
      task("t1", { title: "Buy a gift", listId: "l1", descriptionMd: "Old text", sortKey: "a" }),
      task("t2", { title: "Call mum", listId: "l1", sortKey: "b" }),
    ],
  });
  const editor = createEditorPort();
  const ctx = fakeContext(engine, { inboxId: () => "l1", view: fakeView({ reactive: true }), ui: { ...fakeUi(), openEditor: vi.fn(editor.port.openEditor), closeEditor: vi.fn(editor.port.closeEditor), editor: vi.fn(editor.port.editor) } });
  const commands = createCommands(ctx, createRegistry(commandDefs));
  const run = vi.spyOn(commands, "run");
  const screen = await render(TaskEditorHost, { props: { engine, commands, notifications: ctx.notifications, attachments: ctx.attachments, notify: ctx.ui.notify, editor, narrow: o.narrow ?? false, userId: "u1", zones: createDropZones<DragItem>(), folds: createHeadingFolds(null), isCollapsed: ctx.view.isCollapsed } });
  return { engine, editor, ctx, commands, run, screen };
}

type Setup = Awaited<ReturnType<typeof setup>>;

const calls = (s: Setup, id: string) => s.run.mock.calls.filter((c) => c[0] === id);
const saves = (s: Setup) => calls(s, "task.setDescription");
const editorDialog = () => document.querySelector<HTMLElement>('[role="dialog"]');

/** The description's TipTap field, once the chunk has loaded. */
async function description(): Promise<HTMLElement> {
  await expect.poll(() => document.querySelector('[role="dialog"] [contenteditable="true"]')).not.toBeNull();
  return document.querySelector<HTMLElement>('[role="dialog"] [contenteditable="true"]')!;
}

/** Puts the caret at the end of the description and types `text`. */
async function typeInDescription(text: string) {
  const el = await description();
  await userEvent.click(el);
  await expect.poll(() => el.contains(document.activeElement)).toBe(true);
  const last = el.lastElementChild ?? el;
  const range = document.createRange();
  range.selectNodeContents(last);
  range.collapse(false);
  document.getSelection()!.removeAllRanges();
  document.getSelection()!.addRange(range);
  await userEvent.keyboard(text);
}

beforeEach(async () => {
  await page.viewport(1280, 800);
});

afterEach(() => {
  chunk.held = undefined;
  vi.restoreAllMocks();
  for (const r of rowsAdded.splice(0)) r.remove();
});

describe("TaskEditorHost", () => {
  it("opens compact in a non-modal popover beside the row, focus left on the row (a titled task); Esc closes", async () => {
    const r = row("t1", "Buy a gift");
    const s = await setup();
    r.querySelector("button")!.focus();
    s.commands.run("task.open", { id: "t1" });

    await expect.poll(editorDialog).not.toBeNull();
    const pop = editorDialog()!;
    expect(pop.hasAttribute("aria-modal")).toBe(false);
    expect(pop.getAttribute("aria-label")).toBe("Buy a gift");
    await expect.element(page.getByRole("textbox", { name: "Task title" })).toHaveValue("Buy a gift");
    expect(document.activeElement).toBe(r.querySelector("button"));
    // Beside the row, on the side away from the sidebar (the row sits at the right edge).
    expect(pop.getBoundingClientRect().right).toBeLessThanOrEqual(r.getBoundingClientRect().left + 1);

    await userEvent.keyboard("{Escape}");
    await expect.poll(editorDialog).toBeNull();
    expect(s.editor.current).toBeNull();
    expect(document.activeElement).toBe(r.querySelector("button"));
  });

  it("opens full in a header-less modal Dialog named by the task's title, focus inside it but not on a titled task's title", async () => {
    row("t1", "Buy a gift");
    const s = await setup();
    s.commands.run("task.open", { id: "t1", mode: "full" });

    await expect.poll(editorDialog).not.toBeNull();
    const dialog = editorDialog()!;
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    await expect.element(page.getByRole("dialog", { name: "Buy a gift" })).toBeVisible();
    expect(dialog.querySelector("h2")).toBeNull(); // the editor's header only: no second heading
    // No × on a wide screen with a mouse (owner 2026-12-22): Esc and a click beside it close it.
    expect(page.getByRole("button", { name: "Close" }).query()).toBeNull();
    await expect.element(page.getByRole("textbox", { name: "Task title" })).toHaveValue("Buy a gift");
    await new Promise((r) => setTimeout(r, 50));
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(document.activeElement?.getAttribute("aria-label")).not.toBe("Task title");

    await userEvent.click(dialog.parentElement!, { position: { x: 4, y: 4 } });
    await expect.poll(editorDialog).toBeNull();
  });
  it("full: after Enter in the title Esc still closes it", async () => {
    row("t1", "Buy a gift");
    const s = await setup();
    s.commands.run("task.open", { id: "t1", mode: "full" });
    const title = page.getByRole("textbox", { name: "Task title" });
    await userEvent.fill(title, "Buy flowers");
    await userEvent.keyboard("{Enter}");
    await expect.element(title).not.toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    expect(s.engine.tasks.get("t1")!.title).toBe("Buy flowers");
  });


  it("falls back to full when the task has no rendered row (another grouping, a collapsed parent, ⌘K)", async () => {
    const s = await setup();
    s.commands.run("task.open", { id: "t2" });
    await expect.poll(editorDialog).not.toBeNull();
    expect(editorDialog()!.getAttribute("aria-modal")).toBe("true");
    await expect.poll(() => s.editor.current?.mode).toBe("full");
    expect(s.commands.available("task.expandEditor")).toBe(false);
  });

  it("falls back to full when the row is there but not displayed (zero size)", async () => {
    const r = row("t1", "Buy a gift");
    r.style.display = "none";
    const s = await setup();
    s.commands.run("task.open", { id: "t1" });
    await expect.poll(() => s.editor.current?.mode).toBe("full");
    expect(editorDialog()!.getAttribute("aria-modal")).toBe("true");
  });

  it("opens full on a narrow screen, and an open compact editor turns full when the screen narrows", async () => {
    row("t1", "Buy a gift");
    const s = await setup();
    s.commands.run("task.open", { id: "t1" });
    await expect.poll(() => s.editor.current?.mode).toBe("compact");
    const session = s.editor.current!.session;
    await s.screen.rerender({ narrow: true });
    await expect.poll(() => s.editor.current?.mode).toBe("full");
    expect(s.editor.current!.session).toBe(session);
    expect(editorDialog()!.getAttribute("aria-modal")).toBe("true");
  });

  it("a narrowing screen saves the unsaved description before the remount to full (same session)", async () => {
    row("t1", "Buy a gift");
    const s = await setup();
    s.commands.run("task.open", { id: "t1" });
    await typeInDescription(" typed");
    const session = s.editor.current!.session;
    await s.screen.rerender({ narrow: true });
    await expect.poll(() => editorDialog()?.getAttribute("aria-modal")).toBe("true");
    expect(s.engine.tasks.get("t1")!.descriptionMd).toBe("Old text typed");
    expect(saves(s).map((c) => (c[1] as { session: string }).session)).toEqual([session]);
    await expect.poll(async () => (await description()).textContent).toBe("Old text typed");
  });

  it("mod+Enter from a title being typed expands and keeps the typed title (one rename)", async () => {
    row("t1", "Buy a gift");
    const s = await setup();
    s.commands.run("task.open", { id: "t1" });
    const title = page.getByRole("textbox", { name: "Task title" });
    await expect.element(title).toHaveValue("Buy a gift");
    const field = title.element() as HTMLTextAreaElement;
    field.focus();
    field.setSelectionRange(field.value.length, field.value.length);
    await userEvent.keyboard(" today");
    await userEvent.keyboard(`{${mod}>}{Enter}{/${mod}}`);
    await expect.poll(() => editorDialog()?.getAttribute("aria-modal")).toBe("true");
    await expect.element(page.getByRole("textbox", { name: "Task title" })).toHaveValue("Buy a gift today");
    expect(calls(s, "task.rename")).toEqual([["task.rename", { id: "t1", title: "Buy a gift today" }]]);
    // Committed by the expand itself, not left to a blur when the compact field is removed.
    const order = s.run.mock.calls.map((c) => c[0]);
    expect(order.indexOf("task.rename")).toBeLessThan(order.indexOf("task.expandEditor"));
  });

  it("compact → full keeps the unsaved description text and the session: one undo step", async () => {
    row("t1", "Buy a gift");
    const s = await setup();
    s.commands.run("task.open", { id: "t1" });
    await typeInDescription(" one");

    await userEvent.click(page.getByRole("button", { name: "Expand" }));
    await expect.poll(() => editorDialog()?.getAttribute("aria-modal")).toBe("true");
    await expect.poll(async () => (await description()).textContent).toBe("Old text one");

    await typeInDescription(" two");
    await userEvent.click(editorDialog()!.parentElement!, { position: { x: 4, y: 4 } });
    await expect.poll(editorDialog).toBeNull();
    expect(s.engine.tasks.get("t1")!.descriptionMd).toBe("Old text one two");
    const keys = new Set(saves(s).map((c) => (c[1] as { session: string }).session));
    expect(keys.size).toBe(1);

    s.commands.undo();
    expect(s.engine.tasks.get("t1")!.descriptionMd).toBe("Old text");
    expect(s.commands.canUndo).toBe(false);
  });

  it("a re-target with focus: false (j / k) leaves focus on the stepped row; a plain one moves it to an untitled task's title", async () => {
    row("t1", "");
    const second = row("t2", "", 140);
    const s = await setup({ tasks: [task("t1", { title: "", listId: "l1", sortKey: "a" }), task("t2", { title: "", listId: "l1", sortKey: "b" })] });
    s.commands.run("task.open", { id: "t1", mode: "compact" });
    await expect.poll(() => document.activeElement?.getAttribute("aria-label")).toBe("Task title");
    const button = second.querySelector("button")!;
    button.focus();
    s.ctx.ui.openEditor({ id: "t2", mode: "compact", focus: false });
    await expect.poll(() => s.editor.current?.id).toBe("t2");
    await new Promise((r) => setTimeout(r, 50));
    expect(document.activeElement).toBe(button);
    // Enter on that row (an open of the shown task) takes focus into the title after all.
    s.commands.run("task.open", { id: "t2", mode: "compact" });
    await expect.poll(() => document.activeElement?.getAttribute("aria-label")).toBe("Task title");
    button.focus();
    s.commands.run("task.open", { id: "t1", mode: "compact" });
    await expect.poll(() => s.editor.current?.id).toBe("t1");
    await expect.poll(() => document.activeElement?.getAttribute("aria-label")).toBe("Task title");
  });

  it("a re-target from a titled task to an untitled one focuses the new title", async () => {
    const first = row("t1", "Buy a gift");
    row("t2", "", 140);
    const s = await setup({ tasks: [task("t1", { title: "Buy a gift", listId: "l1", sortKey: "a" }), task("t2", { title: "", listId: "l1", sortKey: "b" })] });
    first.querySelector("button")!.focus();
    s.commands.run("task.open", { id: "t1", mode: "compact" });
    await expect.element(page.getByRole("textbox", { name: "Task title" })).toHaveValue("Buy a gift");
    expect(document.activeElement).toBe(first.querySelector("button"));
    s.commands.run("task.open", { id: "t2", mode: "compact" });
    await expect.poll(() => document.activeElement?.getAttribute("aria-label")).toBe("Task title");
  });

  it("re-targeting saves the old task's text first (Review Focus 2)", async () => {
    row("t1", "Buy a gift");
    row("t2", "Call mum", 140);
    const s = await setup();
    s.commands.run("task.open", { id: "t1" });
    await typeInDescription(" more");
    s.commands.run("task.open", { id: "t2" });
    await expect.element(page.getByRole("textbox", { name: "Task title" })).toHaveValue("Call mum");
    expect(s.engine.tasks.get("t1")!.descriptionMd).toBe("Old text more");
    expect(saves(s)).toHaveLength(1);
  });

  it("R7: a calendar card's button anchors the popover on the side it asks for; a press anywhere on the card does not close it", async () => {
    // A card stand-in (`features/calendar/Card.svelte`): the root is a task item, its button carries
    // the task id and the placement, the checkbox sits beside the button.
    const card = document.createElement("div");
    card.dataset.taskItem = "";
    card.style.cssText = "position: fixed; top: 200px; left: 200px; width: 140px; height: 60px;";
    const open = document.createElement("button");
    open.type = "button";
    open.dataset.taskId = "t1";
    open.dataset.popoverPlacement = "right-start";
    open.style.cssText = "position: absolute; inset: 0;";
    const check = document.createElement("input");
    check.type = "checkbox";
    check.style.cssText = "position: absolute; top: 4px; left: 4px;";
    card.append(open, check);
    document.body.append(card);
    rowsAdded.push(card);
    const s = await setup();
    open.focus();
    s.commands.run("task.open", { id: "t1" });

    await expect.poll(editorDialog).not.toBeNull();
    const at = open.getBoundingClientRect();
    await expect.poll(() => editorDialog()!.getBoundingClientRect().left).toBeGreaterThanOrEqual(at.right - 1);
    expect(Math.abs(editorDialog()!.getBoundingClientRect().top - at.top)).toBeLessThanOrEqual(1);

    check.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "mouse" }));
    await new Promise((r) => setTimeout(r, 50));
    expect(editorDialog()).not.toBeNull();
    expect(s.run).not.toHaveBeenCalledWith("task.closeEditor");
  });

  it("P19: a schedule change holds the popover on the side its card asked for, with room on both sides", async () => {
    // A card in the middle of the screen: `left-start` (the host's default) would fit too, so a
    // dropped anchor that loses the card's `right-start` moves the popover across the card.
    const card = document.createElement("div");
    card.dataset.taskItem = "";
    card.style.cssText = "position: fixed; top: 200px; left: 600px; width: 140px; height: 60px;";
    const open = document.createElement("button");
    open.type = "button";
    open.dataset.taskId = "t1";
    open.dataset.popoverPlacement = "right-start";
    open.style.cssText = "position: absolute; inset: 0;";
    card.append(open);
    document.body.append(card);
    rowsAdded.push(card);
    const s = await setup();
    s.commands.run("task.open", { id: "t1" });
    await expect.poll(editorDialog).not.toBeNull();
    const right = open.getBoundingClientRect().right;
    await expect.poll(() => editorDialog()!.getBoundingClientRect().left).toBeGreaterThanOrEqual(right - 1);
    const at = editorDialog()!.getBoundingClientRect();

    s.engine.tasks.set("t1", { ...s.engine.tasks.get("t1")!, startDate: "2026-11-19", endDate: "2026-11-19" });
    card.style.top = "400px"; // the card moved with its schedule: a popover still anchored would follow it
    for (let i = 0; i < 3; i++) await new Promise((r) => requestAnimationFrame(r));
    const now = editorDialog()!.getBoundingClientRect();
    expect(Math.abs(now.left - at.left)).toBeLessThanOrEqual(1);
    expect(Math.abs(now.top - at.top)).toBeLessThanOrEqual(1);
    expect(editorDialog()!.hasAttribute("aria-modal")).toBe(false); // held compact, not turned full
  });

  it("P19: a schedule change holds the popover at the card's last rect, on the side the card asked for", async () => {
    const card = document.createElement("div");
    card.dataset.taskItem = "";
    card.style.cssText = "position: fixed; top: 200px; left: 400px; width: 140px; height: 60px;";
    const open = document.createElement("button");
    open.type = "button";
    open.dataset.taskId = "t1";
    open.dataset.popoverPlacement = "right-start";
    open.style.cssText = "position: absolute; inset: 0;";
    card.append(open);
    document.body.append(card);
    rowsAdded.push(card);
    const s = await setup({ tasks: [task("t1", { title: "Buy a gift", listId: "l1", sortKey: "a" })] });
    open.focus();
    s.commands.run("task.open", { id: "t1" });
    await expect.poll(editorDialog).not.toBeNull();
    await expect.poll(() => editorDialog()!.getBoundingClientRect().left).toBeGreaterThanOrEqual(open.getBoundingClientRect().right - 1);
    const at = editorDialog()!.getBoundingClientRect();

    // The card moves to another day (re-rendered there): the old element goes, the popover stays put.
    s.commands.run("task.setSchedule", { id: "t1", schedule: { kind: "allDay", start: "2026-11-20", end: "2026-11-20" }, session: "s1" });
    card.remove();
    await new Promise((r) => setTimeout(r, 100));
    const now = editorDialog()!.getBoundingClientRect();
    expect(Math.abs(now.left - at.left)).toBeLessThanOrEqual(1);
    expect(Math.abs(now.top - at.top)).toBeLessThanOrEqual(1);
  });

  /** A calendar card stand-in of a repeating task's occurrence: its button carries the id and the date (`data-occurrence`). */
  function occurrenceCard(id: string, occurrence: string, top: number): HTMLButtonElement {
    const card = document.createElement("div");
    card.dataset.taskItem = "";
    card.style.cssText = `position: fixed; top: ${top}px; left: 200px; width: 140px; height: 60px;`;
    const open = document.createElement("button");
    open.type = "button";
    open.dataset.taskId = id;
    open.dataset.occurrence = occurrence;
    open.dataset.popoverPlacement = "right-start";
    open.style.cssText = "position: absolute; inset: 0;";
    card.append(open);
    document.body.append(card);
    rowsAdded.push(card);
    return open;
  }

  const SERIES = () => [repeating("r", "FREQ=DAILY", "2026-11-16", { title: "Water the plants", listId: "l1" })];

  it("M5b R14: anchors at the occurrence's card; only an upcoming occurrence reaches the editor; another occurrence re-anchors in the same session", async () => {
    row("r", "Water the plants", 600);
    const current = occurrenceCard("r", "2026-11-16", 100);
    const upcoming = occurrenceCard("r", "2026-11-18", 300);
    const s = await setup({ tasks: SERIES() });

    s.commands.run("task.open", { id: "r", occurrence: "2026-11-18" });
    await expect.poll(editorDialog).not.toBeNull();
    await expect.poll(() => Math.abs(editorDialog()!.getBoundingClientRect().top - upcoming.getBoundingClientRect().top)).toBeLessThanOrEqual(1);
    await expect.element(page.getByText(/^Occurrence on /)).toBeVisible();
    const session = s.editor.current!.session;
    expect(s.editor.current!.occurrence).toBe("2026-11-18");

    // A click on the series' current card: the same editor re-anchored there, the series' own occurrence (no line).
    s.commands.run("task.open", { id: "r", occurrence: "2026-11-16" });
    await expect.poll(() => Math.abs(editorDialog()!.getBoundingClientRect().top - current.getBoundingClientRect().top)).toBeLessThanOrEqual(1);
    await expect.poll(() => document.querySelector(".occurrence")).toBeNull();
    expect(s.editor.current).toMatchObject({ id: "r", session, occurrence: "2026-11-16" });

    // The sidebar row (the series): no occurrence, the same session; the popover stays where it is
    // (as an open of the shown task always has).
    s.commands.run("task.open", { id: "r" });
    await expect.poll(() => s.editor.current?.occurrence).toBeUndefined();
    expect(s.editor.current!.session).toBe(session);
    expect(Math.abs(editorDialog()!.getBoundingClientRect().top - current.getBoundingClientRect().top)).toBeLessThanOrEqual(1);
  });

  it("M5b R14: an occurrence that stops being one (skipped on another device) is dropped; the editor stays open on the series where it was", async () => {
    const upcoming = occurrenceCard("r", "2026-11-18", 300);
    const s = await setup({ tasks: SERIES() });
    s.commands.run("task.open", { id: "r", occurrence: "2026-11-18" });
    await expect.element(page.getByText(/^Occurrence on /)).toBeVisible();
    const session = s.editor.current!.session;
    const top = upcoming.getBoundingClientRect().top;
    await expect.poll(() => Math.abs(editorDialog()!.getBoundingClientRect().top - top)).toBeLessThanOrEqual(1);

    s.engine.tasks.set("r", { ...s.engine.tasks.get("r")!, exdates: ["2026-11-18"] });
    upcoming.parentElement!.remove(); // the calendar drops the card
    await expect.poll(() => s.editor.current?.occurrence).toBeUndefined();
    expect(s.editor.port.editor()).toEqual({ id: "r", mode: "compact" });
    expect(s.editor.current!.session).toBe(session);
    // Not re-anchored elsewhere, not turned full: held where it was.
    expect(editorDialog()).not.toBeNull();
    expect(editorDialog()!.hasAttribute("aria-modal")).toBe(false);
    expect(Math.abs(editorDialog()!.getBoundingClientRect().top - top)).toBeLessThanOrEqual(1);
    await expect.poll(() => document.querySelector(".occurrence")).toBeNull();
  });

  it("an outside press saves and closes; a press on a task row does not close (it re-targets)", async () => {
    const r1 = row("t1", "Buy a gift");
    const s = await setup();
    s.commands.run("task.open", { id: "t1" });
    await typeInDescription(" more");

    await userEvent.click(r1.querySelector("button")!); // a task row: the sidebar re-targets, the host keeps it open
    expect(editorDialog()).not.toBeNull();

    document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "mouse" }));
    await expect.poll(editorDialog).toBeNull();
    expect(s.editor.current).toBeNull();
    expect(s.engine.tasks.get("t1")!.descriptionMd).toBe("Old text more");
    expect(s.run).toHaveBeenCalledWith("task.closeEditor");
  });

  it("closes when the open task is trashed elsewhere, writing nothing and throwing nothing (Review Focus 3)", async () => {
    row("t1", "Buy a gift");
    const s = await setup();
    const errors: unknown[] = [];
    const onError = (e: ErrorEvent) => errors.push(e.error);
    window.addEventListener("error", onError);
    s.commands.run("task.open", { id: "t1" });
    await typeInDescription(" unsaved");

    // A delta trashes it (another device).
    const t = s.engine.tasks.get("t1")!;
    s.engine.tasks.set("t1", { ...t, deletedAt: ts(1), trashBatchId: "b" });
    await expect.poll(editorDialog).toBeNull();
    await expect.poll(() => s.editor.current).toBeNull();
    expect(saves(s)).toHaveLength(0);
    expect(s.engine.calls).toHaveLength(0);
    window.removeEventListener("error", onError);
    expect(errors).toEqual([]);
  });

  it("closes when the open task is deleted here", async () => {
    row("t1", "Buy a gift");
    const s = await setup();
    s.commands.run("task.open", { id: "t1" });
    await expect.poll(editorDialog).not.toBeNull();
    s.commands.run("task.delete", { id: "t1" });
    await expect.poll(editorDialog).toBeNull();
    await expect.poll(() => s.editor.current).toBeNull();
  });

  it("a navigation from inside re-targets the same editor through task.open and keeps the compact anchor", async () => {
    const r = row("p", "Launch");
    const s = await setup({
      tasks: [task("p", { title: "Launch", listId: "l1", sortKey: "a" }), task("c", { title: "Pick one", listId: "l1", parentTaskId: "p", status: TaskStatus.TODO, sortKey: "a" })],
    });
    s.commands.run("task.open", { id: "p" });
    await expect.poll(() => editorDialog()?.getBoundingClientRect().top).toBe(r.getBoundingClientRect().top); // placed at its row
    const top = editorDialog()!.getBoundingClientRect().top;
    await userEvent.click(page.getByRole("button", { name: "Pick one" }));
    expect(s.run).toHaveBeenCalledWith("task.open", { id: "c", mode: "compact" });
    await expect.element(page.getByRole("textbox", { name: "Task title" })).toHaveValue("Pick one");
    expect(editorDialog()!.hasAttribute("aria-modal")).toBe(false); // still the popover at the parent's row
    expect(Math.abs(editorDialog()!.getBoundingClientRect().top - top)).toBeLessThan(2);

    // Navigating back to the parent via the compact breadcrumb keeps the same popover anchor.
    await userEvent.click(page.getByRole("navigation", { name: "Parent tasks" }).getByRole("button", { name: "Launch" }));
    expect(s.run).toHaveBeenCalledWith("task.open", { id: "p", mode: "compact" });
    await expect.element(page.getByRole("textbox", { name: "Task title" })).toHaveValue("Launch");
    expect(editorDialog()!.hasAttribute("aria-modal")).toBe(false);
    expect(Math.abs(editorDialog()!.getBoundingClientRect().top - top)).toBeLessThan(2);
  });

  it("after a navigation inside, the close returns focus to the shown task's own row when it is rendered", async () => {
    row("p", "Launch");
    const child = row("c", "Pick one", 300);
    const s = await setup({
      tasks: [task("p", { title: "Launch", listId: "l1", sortKey: "a" }), task("c", { title: "Pick one", listId: "l1", parentTaskId: "p", status: TaskStatus.TODO, sortKey: "a" })],
    });
    s.commands.run("task.open", { id: "p" });
    await expect.poll(editorDialog).not.toBeNull();
    await userEvent.click(page.getByRole("dialog").getByRole("button", { name: "Pick one" }));
    const title = page.getByRole("textbox", { name: "Task title" });
    await expect.element(title).toHaveValue("Pick one");
    await userEvent.keyboard("{Escape}");
    await expect.poll(editorDialog).toBeNull();
    expect(document.activeElement).toBe(child.querySelector("button"));
  });

  it("a navigation that does not run leaves no stale anchor for a later open", async () => {
    const parent = row("p", "Launch");
    const child = row("c", "Pick one", 300);
    const s = await setup({
      tasks: [task("p", { title: "Launch", listId: "l1", sortKey: "a" }), task("c", { title: "Pick one", listId: "l1", parentTaskId: "p", status: TaskStatus.TODO, sortKey: "a" })],
    });
    s.commands.run("task.open", { id: "p" });
    await expect.poll(() => editorDialog()?.getBoundingClientRect().top).toBe(parent.getBoundingClientRect().top);
    s.run.mockImplementationOnce(() => "unavailable"); // e.g. trashed meanwhile
    await userEvent.click(page.getByRole("dialog").getByRole("button", { name: "Pick one" }));
    expect(s.editor.current?.id).toBe("p");
    s.commands.run("task.open", { id: "c" }); // from its row: the popover moves there
    await expect.element(page.getByRole("textbox", { name: "Task title" })).toHaveValue("Pick one");
    await expect.poll(() => editorDialog()?.getBoundingClientRect().top).toBe(child.getBoundingClientRect().top);
  });

  it("focusTitle(id) focuses the open editor's title (⋯ → Rename) and answers false for another task", async () => {
    row("t1", "Buy a gift");
    const s = await setup();
    s.commands.run("task.open", { id: "t1" });
    const title = page.getByRole("textbox", { name: "Task title" });
    await expect.element(title).toHaveValue("Buy a gift");
    await expect.element(title).not.toHaveFocus();
    expect(s.screen.component.focusTitle("t2")).toBe(false);
    expect(s.screen.component.focusTitle("t1")).toBe(true);
    await expect.element(title).toHaveFocus();
  });

  it("M5d A28: the attachments port ingests for the open editor's task and offers the selected image", async () => {
    const s = await setup();
    const ingest = vi.spyOn(s.ctx.attachments, "ingest");
    s.commands.run("task.open", { id: "t1", mode: "full" });
    await description();
    const paste = () => {
      const dt = new DataTransfer();
      dt.items.add(new File(["x"], "a.pdf", { type: "application/pdf" }));
      document.querySelector('[role="dialog"] textarea')!.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
    };
    paste();
    await expect.poll(() => ingest.mock.calls.at(-1)?.[0].taskId).toBe("t1");
    s.commands.run("task.open", { id: "t2", mode: "full" });
    await expect.element(page.getByRole("textbox", { name: "Task title" })).toHaveValue("Call mum");
    paste();
    await expect.poll(() => ingest.mock.calls.at(-1)?.[0].taskId).toBe("t2");
    expect(s.screen.component.selectedImage()).toBeNull();
    s.commands.run("task.closeEditor");
    await expect.poll(() => editorDialog()).toBeNull();
    expect(s.screen.component.selectedImage()).toBeNull();
  });

  it("M5d A33: attach() starts the picker or the recorder in the open editor; a denied microphone is a notice; nothing is selected at first", async () => {
    const s = await setup();
    const mic = vi.spyOn(navigator.mediaDevices, "getUserMedia").mockRejectedValue(new DOMException("denied", "NotAllowedError"));
    s.screen.component.attach("voice"); // no editor open: nothing happens
    expect(mic).not.toHaveBeenCalled();
    s.commands.run("task.open", { id: "t1", mode: "full" });
    await description();
    expect(s.screen.component.selectedAttachment()).toBeNull();
    s.screen.component.attach("voice");
    await expect.poll(() => s.ctx.ui.notify).toHaveBeenCalledWith({ message: "Microphone access is off for this site", tone: "error" });
    expect(mic).toHaveBeenCalledOnce();
    mic.mockRestore();
  });

  it("M5d final review: a voice note recorded while its task is trashed is a notice, never dropped silently", async () => {
    // The microphone: an oscillator's stream; `MediaRecorder` a fake that hands over bytes on stop.
    class Recorder {
      static isTypeSupported = () => true;
      state = "inactive";
      mimeType = "audio/webm";
      ondataavailable: ((e: { data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;
      onerror: (() => void) | null = null;
      start() {
        this.state = "recording";
      }
      stop() {
        this.state = "inactive";
        this.ondataavailable?.({ data: new Blob([new Uint8Array(400)], { type: this.mimeType }) });
        queueMicrotask(() => this.onstop?.());
      }
    }
    vi.stubGlobal("MediaRecorder", Recorder);
    const audio = new AudioContext();
    const osc = audio.createOscillator();
    const dest = audio.createMediaStreamDestination();
    osc.connect(dest);
    osc.start();
    const mic = vi.spyOn(navigator.mediaDevices, "getUserMedia").mockResolvedValue(dest.stream);
    const s = await setup();
    const id = "01937c1e-8b2a-7f00-9c1d-3e4f5a6b7c8d";
    const ingest = vi.spyOn(s.ctx.attachments, "ingest").mockReturnValue({ ok: true, id, markdown: `[Voice note · 0:01](att:${id})` });
    s.commands.run("task.open", { id: "t1", mode: "full" });
    await description();
    s.screen.component.attach("voice");
    await expect.poll(() => document.querySelector(".att-rec")).not.toBeNull();
    // A delta trashes the task (another device): the editor closes, and the recording ends and is kept.
    const t = s.engine.tasks.get("t1")!;
    s.engine.tasks.set("t1", { ...t, deletedAt: ts(1), trashBatchId: "b" });
    await expect.poll(editorDialog).toBeNull();
    await expect.poll(() => s.ctx.ui.notify).toHaveBeenCalledWith({ message: "The voice note could not be added to its task", tone: "error" });
    expect(ingest).toHaveBeenCalledWith(expect.objectContaining({ taskId: "t1" }));
    expect(saves(s)).toHaveLength(0);
    mic.mockRestore();
    ingest.mockRestore();
    vi.unstubAllGlobals();
    await audio.close();
  });

  it("⋯ → Rename lands in the editor's title when the focus port asks the host first (as Shell's does, in a microtask)", async () => {
    row("t1", "Buy a gift");
    const s = await setup();
    vi.mocked(s.ctx.ui.focus).mockImplementation((t) =>
      queueMicrotask(() => void (t.kind === "taskTitle" && s.screen.component.focusTitle(t.id))),
    );
    s.commands.run("task.open", { id: "t1" });
    const title = page.getByRole("textbox", { name: "Task title" });
    await expect.element(title).toHaveValue("Buy a gift");
    await expect.element(title).not.toHaveFocus();
    await userEvent.click(page.getByRole("button", { name: "More actions" }));
    await userEvent.click(page.getByRole("menuitem", { name: "Rename" }));
    expect(s.run).toHaveBeenCalledWith("task.startRename", { id: "t1" });
    await expect.element(page.getByRole("menu")).not.toBeInTheDocument();
    await expect.element(title).toHaveFocus();
  });

  it("unmounting the host saves the unsaved text", async () => {
    row("t1", "Buy a gift");
    const s = await setup();
    s.commands.run("task.open", { id: "t1" });
    await typeInDescription(" bye");
    await s.screen.unmount();
    expect(s.engine.tasks.get("t1")!.descriptionMd).toBe("Old text bye");
  });

  it("shows Loading… in the popover while the editor's chunk is pending, then the editor", async () => {
    const actual = await vi.importActual<typeof import("./task-editor-chunk")>("./task-editor-chunk");
    let release!: (m: typeof TaskEditorModule) => void;
    chunk.held = { load: () => new Promise((r) => (release = r)) };
    row("t1", "Buy a gift");
    const s = await setup();
    s.commands.run("task.open", { id: "t1" });

    await expect.poll(editorDialog).not.toBeNull();
    expect(editorDialog()!.getAttribute("aria-label")).toBe("Buy a gift");
    await expect.element(page.getByRole("status")).toHaveTextContent("Loading…");
    expect(document.querySelector('[aria-label="Task title"]')).toBeNull();

    release(await actual.loadTaskEditor());
    await expect.element(page.getByRole("textbox", { name: "Task title" })).toHaveValue("Buy a gift");
    expect(document.querySelector('[role="status"]')).toBeNull();
  });

  it("shows Loading… in the full dialog, named, while the chunk is pending", async () => {
    const actual = await vi.importActual<typeof import("./task-editor-chunk")>("./task-editor-chunk");
    let release!: (m: typeof TaskEditorModule) => void;
    chunk.held = { load: () => new Promise((r) => (release = r)) };
    const s = await setup();
    s.commands.run("task.open", { id: "t1", mode: "full" });

    await expect.element(page.getByRole("dialog", { name: "Loading…" })).toBeVisible();
    // The ⋯ → Rename ask finds no title yet.
    expect(s.editor.current?.id).toBe("t1");

    release(await actual.loadTaskEditor());
    await expect.element(page.getByRole("dialog", { name: "Buy a gift" })).toBeVisible();
    await expect.element(page.getByRole("textbox", { name: "Task title" })).toHaveValue("Buy a gift");
  });

  it("a load that fails after the editor was closed leaves no stale message at the next open", async () => {
    let fail!: (e: Error) => void;
    const load = vi.fn<() => Promise<unknown>>(() => new Promise((_, j) => (fail = j)));
    chunk.held = { load };
    row("t1", "Buy a gift");
    const s = await setup();
    s.commands.run("task.open", { id: "t1" });
    await expect.element(page.getByRole("status")).toHaveTextContent("Loading…");

    await userEvent.keyboard("{Escape}");
    await expect.poll(editorDialog).toBeNull();
    fail(new Error("offline"));
    await Promise.resolve();

    s.commands.run("task.open", { id: "t1" });
    await expect.element(page.getByRole("status")).toHaveTextContent("Loading…");
    expect(document.querySelector('[role="alert"]')).toBeNull();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("shows a message when the chunk fails to load, and the next open retries", async () => {
    const actual = await vi.importActual<typeof import("./task-editor-chunk")>("./task-editor-chunk");
    const load = vi.fn<() => Promise<unknown>>().mockRejectedValueOnce(new Error("offline"));
    chunk.held = { load };
    row("t1", "Buy a gift");
    const s = await setup();
    s.commands.run("task.open", { id: "t1" });

    await expect.element(page.getByRole("alert")).toHaveTextContent("The editor could not load.");
    expect(load).toHaveBeenCalledTimes(1);

    await userEvent.keyboard("{Escape}");
    await expect.poll(editorDialog).toBeNull();

    load.mockImplementation(() => actual.loadTaskEditor());
    s.commands.run("task.open", { id: "t1" });
    await expect.element(page.getByRole("textbox", { name: "Task title" })).toHaveValue("Buy a gift");
    expect(load).toHaveBeenCalledTimes(2);
    expect(document.querySelector('[role="alert"]')).toBeNull();
  });

  it("task cover A16: Set cover… reaches the open editor and opens its picker, focused; a remount (⤢) does not reopen it, a second request does", async () => {
    row("t1", "Buy a gift");
    const s = await setup();
    const picker = () => document.querySelector('[role="dialog"][aria-label="Cover photo"]');
    s.commands.run("task.open", { id: "t1" });
    // An open of a titled task moves no focus (owner, 2026-11-18): the editor is there, the picker is not.
    await expect.element(page.getByRole("textbox", { name: "Task title" })).toHaveValue("Buy a gift");
    expect(picker()).toBeNull();

    expect(s.commands.run("task.pickCover", { id: "t1" })).toBe("ran");
    await expect.poll(picker).not.toBeNull();
    await expect.element(page.getByRole("searchbox", { name: "Search photos" })).toHaveFocus();
    expect(s.editor.current?.cover).toBe(1);
    await expect.element(page.getByText("No photos")).toBeVisible();

    await userEvent.keyboard("{Escape}");
    await expect.poll(picker).toBeNull();
    expect(s.editor.current).not.toBeNull(); // the editor stays

    await userEvent.click(page.getByRole("button", { name: "Expand" }));
    await expect.element(page.getByRole("dialog", { name: "Buy a gift" })).toBeVisible();
    await expect.element(page.getByRole("textbox", { name: "Task title" })).toHaveValue("Buy a gift");
    expect(picker()).toBeNull();

    s.commands.run("task.pickCover", { id: "t1" });
    await expect.poll(picker).not.toBeNull();
    expect(s.editor.current).toMatchObject({ mode: "full", cover: 2 });
  });

  it("task cover A16: a request for a closed editor opens it with the picker", async () => {
    row("t1", "Buy a gift");
    const s = await setup();
    s.commands.run("task.pickCover", { id: "t1" });
    await expect.poll(() => document.querySelector('[role="dialog"][aria-label="Cover photo"]')).not.toBeNull();
    await expect.element(page.getByRole("searchbox", { name: "Search photos" })).toHaveFocus();
  });

  describe("Add subtask on a calendar item (task.newSubtask)", () => {
    const addField = () => page.getByRole("textbox", { name: "Add subtask" });
    const title = (id: string) => rowsAdded.find((r) => r.dataset.taskId === id)!.querySelector("button")!;
    /** The command as the card's menu runs it: the item selected in the calendar, focus on its button. */
    function addSubtask(s: Setup, id: string) {
      s.ctx.ui.setSelection({ id, surface: "calendar" });
      title(id).focus();
      expect(s.commands.run("task.newSubtask", { id })).toBe("ran");
    }

    it("opens the popup with the new row focused; Enter adds and keeps it; Esc leaves the row first, then closes", async () => {
      row("t1", "Buy a gift");
      const s = await setup();
      addSubtask(s, "t1");
      await expect.element(addField()).toHaveFocus();
      expect(editorDialog()!.hasAttribute("aria-modal")).toBe(false);

      await userEvent.keyboard("Wrap it{Enter}");
      expect(calls(s, "task.create")).toEqual([["task.create", { title: "Wrap it", parentId: "t1" }]]);
      await expect.element(addField()).toHaveFocus();
      await expect.element(addField()).toHaveValue("");

      await userEvent.keyboard("{Escape}");
      await expect.element(addField()).not.toHaveFocus();
      expect(editorDialog()!.contains(document.activeElement)).toBe(true);
      await userEvent.keyboard("{Escape}");
      await expect.poll(editorDialog).toBeNull();
      expect(document.activeElement).toBe(title("t1"));
    });

    it("reaches a popup already open, on that task or another (an untitled one too); a remount does not ask again", async () => {
      row("t1", "Buy a gift");
      row("t2", "", 140);
      const s = await setup({ tasks: [task("t1", { title: "Buy a gift", listId: "l1", sortKey: "a" }), task("t2", { title: "", listId: "l1", sortKey: "b" })] });
      s.commands.run("task.open", { id: "t1" });
      await expect.element(page.getByRole("textbox", { name: "Task title" })).toHaveValue("Buy a gift");
      for (const id of ["t1", "t1", "t2"]) {
        addSubtask(s, id);
        await expect.element(addField()).toHaveFocus();
        expect(s.editor.current?.id).toBe(id);
      }
      addSubtask(s, "t1");
      await expect.element(addField()).toHaveFocus();
      await userEvent.click(page.getByRole("button", { name: "Expand" }));
      await expect.poll(() => editorDialog()?.getAttribute("aria-modal")).toBe("true");
      await expect.element(addField()).toBeVisible();
      await new Promise((r) => setTimeout(r, 50));
      await expect.element(addField()).not.toHaveFocus();
      addSubtask(s, "t1");
      await expect.element(addField()).toHaveFocus();
      expect(s.editor.current?.mode).toBe("full");
    });

    it("unfolds a folded subtask list and focuses its field", async () => {
      row("t1", "Buy a gift");
      const s = await setup({ tasks: [task("t1", { title: "Buy a gift", listId: "l1", sortKey: "a" }), task("c", { title: "Child", listId: "l1", parentTaskId: "t1", sortKey: "a", status: TaskStatus.TODO })] });
      s.commands.run("task.open", { id: "t1" });
      await userEvent.click(page.getByRole("button", { name: /^Subtasks/ }));
      await expect.poll(() => addField().elements().length).toBe(0);
      addSubtask(s, "t1");
      await expect.element(addField()).toHaveFocus();
      await expect.element(page.getByRole("button", { name: "Child", exact: true })).toBeVisible();
    });

    it("waits for the editor's chunk", async () => {
      const actual = await vi.importActual<typeof import("./task-editor-chunk")>("./task-editor-chunk");
      let arrive!: () => void;
      const gate = new Promise<void>((r) => (arrive = r));
      chunk.held = { load: () => gate.then(() => actual.loadTaskEditor()) };
      row("t1", "Buy a gift");
      const s = await setup();
      addSubtask(s, "t1");
      await expect.element(page.getByRole("status")).toHaveTextContent("Loading…");
      arrive();
      await expect.element(addField()).toHaveFocus();
    });

    it("scrolls the row into view under a long description and many subtasks", async () => {
      row("t1", "Buy a gift");
      const s = await setup({
        tasks: [
          task("t1", { title: "Buy a gift", listId: "l1", sortKey: "a", descriptionMd: Array.from({ length: 60 }, (_, i) => `Line ${i}`).join("\n\n") }),
          ...Array.from({ length: 30 }, (_, i) => task(`c${i}`, { title: `Child ${i}`, listId: "l1", parentTaskId: "t1", sortKey: `a${String(i).padStart(2, "0")}` })),
        ],
      });
      addSubtask(s, "t1");
      await expect.element(addField()).toHaveFocus();
      await description(); // the field has replaced the plain text above the row
      await expect.poll(() => {
        const f = addField().element().getBoundingClientRect();
        const pop = editorDialog()!.getBoundingClientRect();
        return f.top >= pop.top && f.bottom <= pop.bottom;
      }).toBe(true);
    });
  });

  describe("a note left empty (ADR 0102)", () => {
    const empty = () => [task("n", { title: "", listId: "l1", sortKey: "a", status: TaskStatus.NOTE }), task("t1", { title: "Buy a gift", listId: "l1", sortKey: "b" })];

    it("goes away when it is closed, and when the editor moves on", async () => {
      const s = await setup({ tasks: empty() });
      s.commands.run("task.open", { id: "n", mode: "full" });
      await expect.element(page.getByRole("textbox", { name: "Task title" })).toHaveFocus();
      s.commands.run("task.closeEditor");
      await expect.poll(() => s.engine.tasks.has("n")).toBe(false);
      expect(s.commands.canUndo).toBe(false);

      const t = await setup({ tasks: empty() });
      t.commands.run("task.open", { id: "n", mode: "full" });
      await expect.element(page.getByRole("dialog").last()).toBeVisible();
      t.commands.run("task.open", { id: "t1", mode: "full" });
      await expect.poll(() => t.engine.tasks.has("n")).toBe(false);
      expect(t.engine.tasks.has("t1")).toBe(true);
    });

    it("stays with a title, also one that was still being typed", async () => {
      const s = await setup({ tasks: empty() });
      s.commands.run("task.open", { id: "n", mode: "full" });
      await page.getByRole("textbox", { name: "Task title" }).fill("Soup");
      s.commands.run("task.closeEditor");
      await expect.poll(() => s.engine.tasks.get("n")?.title).toBe("Soup");
      await expect.poll(() => editorDialog()).toBeNull();
      expect(s.engine.tasks.get("n")).toMatchObject({ title: "Soup", status: TaskStatus.NOTE });
    });
  });
});
