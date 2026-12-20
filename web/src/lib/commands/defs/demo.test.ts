import { beforeAll, describe, expect, it } from "vitest";
import { ListKind } from "../../core/pb/todopia/sync/v1/entities_pb";
import { createCommands } from "../runner.svelte";
import { createRegistry } from "../registry";
import { commandDefs } from ".";
import type { CommandId } from "../types";
import { fakeContext, fakeEngine } from "../../../../test/commands-fixtures";
import { list, repeating, task } from "../../../../test/sync-fixtures";
import { loadRareSteps } from "../rare-steps-chunk";

// The live demo (ADR 0042): commands that need the server or the account are off when `ctx.demo` is set.

// `task.deleteRepeat`'s step is in the lazy `rare-steps` chunk: loaded here, it runs synchronously.
beforeAll(() => loadRareSteps());

const SERVER_ONLY: readonly CommandId[] = [
  "list.delete",
  "list.trash",
  "trash.restore",
  "trash.purge",
  "trash.purgeNow",
  "trash.empty",
  "trash.emptyNow",
  "account.changePassword",
  "account.confirmDelete",
  "account.link",
  "account.requestDelete",
  "account.sendDeleteCode",
  "account.signOut",
  "account.signOutAll",
  "account.unlink",
  "nav.settings",
  "nav.settingsSection",
  "import.open",
  "import.undo",
  "billing.open",
  "billing.manage",
  "calendars.connect",
  "calendars.refresh",
  "calendars.disconnect",
  "notifications.enable",
  "notifications.disable",
  "task.pickCover",
  "task.setCover",
  "task.useListCover",
  "list.pickCover",
  "list.setCover",
  "task.attachFile",
  "task.recordVoice",
  "attachment.create",
  "attachment.retry",
  "settings.weather",
  "settings.weatherPlace",
  "settings.temperatureUnit",
  "weather.setPlace",
];

function setup(demo: boolean, narrow = false) {
  const engine = fakeEngine({
    lists: [list("inbox", { kind: ListKind.INBOX, sortKey: "A" }), list("work", { kind: ListKind.CUSTOM, sortKey: "B" })],
    tasks: [
      task("parent", { listId: "work", sortKey: "a" }),
      task("child", { listId: "work", parentTaskId: "parent", sortKey: "b" }),
      task("grandchild", { listId: "work", parentTaskId: "child", sortKey: "a" }),
      task("loose", { listId: "work", sortKey: "c" }),
      repeating("series", "FREQ=WEEKLY;BYDAY=MO", "2026-11-16", { listId: "work", sortKey: "d" }),
      task("step", { listId: "work", parentTaskId: "series", sortKey: "a" }),
    ],
  });
  const ctx = fakeContext(engine, { inboxId: () => "inbox", demo });
  ctx.ui.layout.mockReturnValue({ narrow, pane: "lists" });
  const cmds = createCommands(ctx, createRegistry(commandDefs), { apple: false });
  return Object.assign(cmds, { ctx, engine });
}

describe("commands in the demo", () => {
  it("marks every server-only command", () => {
    for (const id of SERVER_ONLY) expect(commandDefs.find((c) => c.id === id)?.server, id).toBe(true);
  });

  it("keeps a server-only command away in the demo and available outside it", () => {
    expect(setup(false).available("nav.settings")).toBe(true);
    expect(setup(true).available("nav.settings")).toBe(false);
    expect(setup(false).available("list.delete", { id: "work" })).toBe(true);
    expect(setup(true).available("list.delete", { id: "work" })).toBe(false);
  });

  it("offers the server's commands a scene answers for, and no other", () => {
    const { ctx } = setup(true);
    const scene = createCommands({ ...ctx, demoOffers: ["task.pickCover"] }, createRegistry(commandDefs), { apple: false });
    expect(setup(true).available("task.pickCover", { id: "loose" })).toBe(false);
    expect(scene.available("task.pickCover", { id: "loose" })).toBe(true);
    expect(scene.available("nav.settings")).toBe(false);
  });

  // No server cascades a delete to the subtree in the demo: the step trashes the live subtasks itself.
  const live = (d: ReturnType<typeof setup>, id: string) => d.ctx.engine.tasks.get(id)?.deletedAt === undefined;

  it("deletes a task with its subtasks in the demo; undo brings them all back", () => {
    const demo = setup(true);
    expect(demo.available("task.delete", { id: "parent" })).toBe(true);
    expect(demo.run("task.delete", { id: "parent" })).toBe("ran");
    for (const id of ["parent", "child", "grandchild"]) expect(live(demo, id), id).toBe(false);
    expect(live(demo, "loose")).toBe(true);
    demo.undo();
    for (const id of ["parent", "child", "grandchild"]) expect(live(demo, id), id).toBe(true);
  });

  it("deletes a set with a parent and its own subtask in the demo, each task once", () => {
    const demo = setup(true);
    expect(demo.run("task.delete", { items: [{ id: "child" }, { id: "parent" }, { id: "loose" }] })).toBe("ran");
    for (const id of ["parent", "child", "grandchild", "loose"]) expect(live(demo, id), id).toBe(false);
    const ids = demo.engine.calls.at(-1)!.map((m) => m.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("outside the demo a delete sends the topmost task alone: the server cascades to its subtree", () => {
    const app = setup(false);
    expect(app.run("task.delete", { id: "parent" })).toBe("ran");
    expect(app.engine.calls.at(-1)!.map((m) => m.id)).toEqual(["parent"]);
  });

  it("All unfinished recurrences trashes a series with its subtasks in the demo", () => {
    const demo = setup(true);
    expect(demo.available("task.deleteRepeat", { id: "series", scope: "unfinished" })).toBe(true);
    expect(demo.run("task.deleteRepeat", { id: "series", scope: "unfinished" })).toBe("ran");
    expect(live(demo, "series")).toBe(false);
    expect(live(demo, "step")).toBe(false);
  });

  it("leaves local commands alone in the demo", () => {
    const demo = setup(true);
    expect(demo.available("settings.theme", { id: "paper" })).toBe(false); // no settings row in this fixture
    expect(demo.available("calendar.today")).toBe(true);
    expect(demo.available("task.toggleDone", { id: "loose" })).toBe(true);
  });

  it("picks a theme in the Themes window in the demo, never in Settings", () => {
    const wide = setup(true);
    wide.run("theme.pick");
    expect(wide.ctx.ui.navigate).not.toHaveBeenCalled();
    expect(wide.ctx.ui.overlay()).toBe("themes");
    // A narrow demo has no Theme button to hang the window on, and no Settings: the "Theme: …" rows stay in ⌘K.
    expect(setup(true, true).available("theme.pick")).toBe(false);
    expect(setup(false, true).available("theme.pick")).toBe(true);
  });
});
