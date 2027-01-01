import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { clone, create } from "@bufbuild/protobuf";
import { LANGUAGES } from "../../core/i18n";
import { keyBetween } from "../../core/order";
import { resetUuidv7ForTest } from "../../core/id";
import { takeLinkWish } from "../../model/calendar-intent";
import { AttachmentKind, CalendarLoadState, CalendarProvider, CompletionSound, CoverSource, TaskCoverSchema, TaskSchema, EntityKind, ListKind, Op, RepeatMode, ScheduleKind, TaskStatus, TimeFormat, type CalendarAccount, type ExternalCalendar, type ExternalEvent, type Goal, type GoalCheckin, type List, type Tag, type Task, type TaskTag, type UserSettings } from "../../core/pb/todopia/sync/v1/entities_pb";
import type { AuthError, AuthErrorCode, Me, Result } from "../../auth";
import { createCommands, type Commands } from "../runner.svelte";
import { createRegistry, normalizeShortcut } from "../registry";
import { messageFor } from "../messages";
import { loadConvert } from "../convert-chunk";
import { loadDuplicate } from "../duplicate-chunk";
import { loadListSet } from "../list-set-chunk";
import { loadRareSteps } from "../rare-steps-chunk";
import { commandDefs } from ".";
import { setAssignForTest } from "./account";
import type { CommandArgs, CommandContext, CommandId, SelectionItem, VoidCommandId } from "../types";
import {
  fakeCalendar,
  fakeContext,
  fakeEngine,
  fakeView,
  type FakeCalendar,
  type FakeEngine,
  type FakeContext,
  type FakeView,
} from "../../../../test/commands-fixtures";
import { atWallTime, deviceZone, epochDayOfIso, parseIsoDate, wallClock } from "../../core/time";
import { reminderCode, remindersOf } from "../../model/reminders";
import { sameSchedule, scheduleFields, scheduleOf, type Schedule } from "../../model/schedule";
import { seriesOf } from "../../model/repeat";
import { preferences } from "../../model/settings";
import { hiddenInSidebar } from "../../model/sidebar";
import { subtasksKey } from "../../model/sidebar-view";
import { isApplePlatform, type KeyEventLike } from "../keymap";
import { liveTagsOf } from "../../model/tag";
import { END_INDEX } from "../../model/drop";
import { task, list, tag, taskTag, settings, attachment, ts, repeating, reminder, reminders, cover, covered, calendarAccount, externalCalendar, externalEvent, goal, goalCheckin } from "../../../../test/sync-fixtures";

const INBOX = "inbox";
const USER = "u1";

// The rare steps (the trash commands' and `task.deleteRepeat`'s) are a lazy chunk (`rare-steps-chunk.ts`): loaded here, every
// suite below runs them synchronously (the unloaded paths are `rare-steps-chunk.test.ts`).
beforeAll(() => loadRareSteps());
const ok = (): Result<void> => ({ ok: true, value: undefined });
const fail = (code: AuthErrorCode): Result<never> => ({ ok: false, error: { code } as AuthError });

interface Fakes {
  engine: FakeEngine;
  ctx: FakeContext;
  cmds: Commands;
  pending: { n: number };
  signOut: ReturnType<typeof vi.fn>;
  signOutAll: ReturnType<typeof vi.fn>;
  refreshMe: ReturnType<typeof vi.fn>;
  deleteAccount: ReturnType<typeof vi.fn>;
  auth: Record<"changePassword" | "unlink" | "requestDelete" | "oauthStartUrl", ReturnType<typeof vi.fn>>;
}

function setup(
  over: { tasks?: Task[]; lists?: List[]; tags?: Tag[]; taskTags?: TaskTag[]; goals?: Goal[]; goalCheckins?: GoalCheckin[]; settings?: UserSettings[]; calendarAccounts?: CalendarAccount[]; externalCalendars?: ExternalCalendar[]; externalEvents?: ExternalEvent[]; inbox?: boolean; view?: Partial<Pick<FakeView, "groupBy" | "targetListId" | "targetPriority" | "targetTagId">>; calendar?: Partial<Pick<FakeCalendar, "view" | "days" | "pxPerMin" | "headerExpanded">>; now?: Date } = {},
): Fakes {
  const engine = fakeEngine({
    tasks: over.tasks,
    tags: over.tags,
    taskTags: over.taskTags,
    goals: over.goals,
    goalCheckins: over.goalCheckins,
    settings: over.settings,
    calendarAccounts: over.calendarAccounts,
    externalCalendars: over.externalCalendars,
    externalEvents: over.externalEvents,
    lists: [list(INBOX, { kind: ListKind.INBOX, sortKey: "A" }), ...(over.lists ?? [])],
  });
  const pending = { n: 0 };
  const signOut = vi.fn(async () => {});
  const signOutAll = vi.fn(async () => {});
  const refreshMe = vi.fn(async () => ({ ok: true, value: {} as Me }) as Result<Me>);
  const deleteAccount = vi.fn(async () => ok());
  const auth = {
    changePassword: vi.fn(async () => ok()),
    unlink: vi.fn(async () => ok()),
    requestDelete: vi.fn(async () => ok()),
    oauthStartUrl: vi.fn((p: string, i: string) => `/api/auth/${p}/start?intent=${i}`),
  };
  const ctx = fakeContext(engine, {
    inboxId: () => (over.inbox === false ? undefined : INBOX),
    account: {
      account: { userId: USER },
      pendingChanges: () => pending.n,
      signOut,
      signOutAll,
      refreshMe,
      deleteAccount,
    } as unknown as CommandContext["account"],
    auth: auth as unknown as CommandContext["auth"],
    view: fakeView(over.view),
    calendar: fakeCalendar(over.calendar),
    ...(over.now ? { now: () => over.now! } : {}),
  });
  const cmds = createCommands(ctx, createRegistry(commandDefs), { apple: false });
  return { engine, ctx, cmds, pending, signOut, signOutAll, refreshMe, deleteAccount, auth };
}

const done = async (r: ReturnType<Commands["run"]>) => {
  expect(typeof r).toBe("object");
  return await (r as Promise<unknown>);
};

beforeEach(() => resetUuidv7ForTest());
afterEach(() => setAssignForTest(undefined));

/**
 * The cheat sheet's rows of a command's key bindings: the command's title for the binding's
 * arguments when they resolve and are available, else the binding's own. It mirrors the titling in
 * `features/palette/groups.ts` (the layering keeps `commands` tests from importing a feature).
 */
function sheet(c: Commands, id: CommandId) {
  const loose = c as unknown as { title(id: CommandId, a?: unknown): string; available(id: CommandId, a?: unknown): boolean };
  return c.bindings(id).map((k) => {
    const a = k.args();
    return { shortcut: k.shortcut, title: a !== undefined && loose.available(id, a) ? loose.title(id, a) : k.title };
  });
}

describe("registry", () => {
  it("every shortcut is unique and the registry builds", () => {
    expect(() => createRegistry(commandDefs)).not.toThrow();
    const plain = commandDefs.flatMap((c) => (c.shortcut ? [normalizeShortcut(c.shortcut)] : []));
    expect(plain.sort()).toEqual(["?", "ArrowLeft", "ArrowRight", "Escape", "]", "c", "e", "g b", "g c", "g d", "g i", "g s", "g t", "j", "k", "mod+f", "mod+k", "mod+z", "q", "shift+c", "shift+j", "shift+k", "shift+mod+z", "t"]);
    // Key bindings with arguments (ADR 0015), unique together with the plain shortcuts; only a binding of different
    // commands may share a key (ADR 0039: `task.delete` and `list.delete` share Backspace / Delete).
    const bound = commandDefs.flatMap((c) => (c.keys ?? []).map((k) => normalizeShortcut(k.shortcut)));
    expect(bound.sort()).toEqual(
      ["0", "1", "2", "3", "Backspace", "Backspace", "Delete", "Delete", "Enter", "Space", "alt+ArrowDown", "alt+ArrowUp", "b", "d", "h", "l", "m", "mod+Backspace", "mod+Delete", "mod+d", "shift+ArrowDown", "shift+ArrowLeft", "shift+ArrowRight", "shift+ArrowUp", "shift+x", "w", "x"].sort(),
    );
    const every = [...plain, ...new Set(bound)];
    expect(new Set(every).size).toBe(every.length);
  });

  it("defines every command id of spec 2.4", () => {
    expect(commandDefs.map((c) => c.id).sort()).toEqual(
      [
        "app.undo",
        "app.redo",
        "nav.home",
        "nav.page",
        "app.install",
        "life.addAccount",
        "life.change",
        "life.livingSky",
        "life.quickAdd",
        "life.setCurrency",
        "life.setName",
        "life.transfer",
        "settings.language",
        "settings.sideMenu",
        "nav.settings",
        "nav.settingsSection",
        "nav.lists",
        "nav.calendar",
        "nav.inbox",
        "nav.backlog",
        "nav.trash",
        "note.create",
        "note.discard",
        "note.new",
        "note.togglePin",
        "nav.next",
        "nav.prev",
        "nav.extendNext",
        "nav.extendPrev",
        "selection.clear",
        "app.palette",
        "app.shortcuts",
        "app.search",
        "app.reload",
        "list.reveal",
        "task.schedulePreset",
        "task.new",
        "task.newSubtask",
        "task.create",
        "task.startRename",
        "task.rename",
        "task.toggleDone",
        "task.toggleWontDo",
        "task.duplicate",
        "task.copy",
        "task.delete",
        "task.deleteRepeat",
        "task.setRepeat",
        "task.setReminders",
        "task.reveal",
        "task.skipOccurrence",
        "task.detachOccurrence",
        "task.move",
        "task.pickList",
        "task.pickCover",
        "task.setCover",
        "task.removeCover",
        "task.useListCover",
        "task.toggleBacklog",
        "task.toNote",
        "task.toTask",
        "task.setPriority",
        "task.open",
        "task.toggleSubtasks",
        "task.expandEditor",
        "task.closeEditor",
        "task.setDescription",
        "task.setSchedule",
        "task.headerMove",
        "task.unscheduleTo",
        "task.unlinkGoalTo",
        "task.indent",
        "task.outdent",
        "task.moveUp",
        "task.moveDown",
        "task.shift",
        "task.addTag",
        "task.removeTag",
        "task.retag",
        "tag.startRename",
        "tag.rename",
        "tag.setColor",
        "tag.delete",
        "tag.trash",
        "goal.new",
        "goal.create",
        "goal.edit",
        "goal.editDialog",
        "goal.open",
        "goal.close",
        "goal.delete",
        "goal.reorder",
        "goal.startLog",
        "goal.log",
        "goal.editCheckin",
        "goal.deleteCheckin",
        "goal.pin",
        "goal.press",
        "goal.unpin",
        "task.setGoal",
        "task.orderStep",
        "list.new",
        "list.create",
        "list.startRename",
        "list.rename",
        "list.setColor",
        "list.pickCover",
        "list.setCover",
        "list.removeCover",
        "list.setGoal",
        "list.applyGoal",
        "list.move",
        "list.pickParent",
        "list.delete",
        "list.trash",
        "trash.restore",
        "trash.purge",
        "trash.purgeNow",
        "trash.empty",
        "trash.emptyNow",
        "sidebar.groupBy",
        "sidebar.toggleScheduled",
        "sidebar.toggleCompleted",
        "sidebar.toggleNotes",
        "sidebar.toggleCompletedSubtasks",
        "sidebar.toggleCollapsed",
        "sidebar.toggleCollapseAll",
        "sidebar.toggleDone",
        "sidebar.toggleHidden",
        "sidebar.setWidth",
        "calendar.view",
        "calendar.setDays",
        "calendar.today",
        "calendar.goToDate",
        "calendar.newTask",
        "calendar.prev",
        "calendar.next",
        "calendar.zoomIn",
        "calendar.zoomOut",
        "calendar.zoomReset",
        "calendar.toggleHeader",
        "calendar.toggleDayProgress",
        "calendar.toggleFreeScroll",
        "calendar.dayProgressDays",
        "calendar.toggleWeekends",
        "calendar.toggleStrongerGrid",
        "calendar.toggleNight",
        "calendar.nightHours",
        "calendar.toggleNightOpen",
        "calendar.setHeaderLanes",
        "settings.weekStart",
        "settings.timeFormat",
        "settings.defaultDuration",
        "settings.defaultReminders",
        "settings.timeZone",
        "notifications.enable",
        "notifications.disable",
        "import.open",
        "import.connectMicrosoft",
        "import.undo",
        "assistants.open",
        "assistants.disconnect",
        "assistants.undo",
        "calendars.open",
        "calendars.connect",
        "calendars.addLink",
        "calendars.connectICloud",
        "calendars.rename",
        "calendars.toggle",
        "calendars.showOnly",
        "calendars.showAll",
        "calendars.hideAll",
        "calendars.toggleAll",
        "calendars.setColor",
        "calendars.refresh",
        "calendars.disconnect",
        "event.open",
        "settings.titleCase",
        "settings.completionSound",
        "settings.cursorSize",
        "settings.appIcon",
        "settings.assistantsSee",
        "settings.celebrations",
        "settings.deleteKey",
        "settings.tabNavigation",
        "settings.weeklyReport",
        "settings.mascot",
        "settings.mascotSounds",
        "settings.mascotLighting",
        "mascot.play",
        "settings.weather",
        "settings.weatherPlace",
        "settings.temperatureUnit",
        "weather.setPlace",
        "settings.motto",
        "motto.edit",
        "settings.showMotto",
        "settings.theme",
        "settings.themeMatchSystem",
        "settings.themeLight",
        "settings.themeDark",
        "theme.pick",
        "onboarding.open",
        "onboarding.done",
        "billing.open",
        "billing.upgrade",
        "billing.offer",
        "billing.offerShown",
        "data.export",
        "account.signOut",
        "account.signOutAll",
        "account.changePassword",
        "account.link",
        "account.unlink",
        "account.requestDelete",
        "account.sendDeleteCode",
        "account.confirmDelete",
        "attachment.create",
        "attachment.setSize",
        "attachment.open",
        "attachment.download",
        "attachment.retry",
        "task.attachFile",
        "task.recordVoice",
      ].sort(),
    );
  });
});

describe("app and nav", () => {
  it("undo and redo follow the history", () => {
    const f = setup({ tasks: [task("a", { listId: INBOX, title: "A" })] });
    expect(f.cmds.available("app.undo")).toBe(false);
    expect(f.cmds.run("app.undo")).toBe("unavailable");
    f.cmds.run("task.rename", { id: "a", title: "B" });
    expect(f.cmds.available("app.undo")).toBe(true);
    expect(f.cmds.run("app.undo")).toBe("ran");
    expect(f.engine.tasks.get("a")!.title).toBe("A");
    expect(f.cmds.available("app.redo")).toBe(true);
    f.cmds.run("app.redo");
    expect(f.engine.tasks.get("a")!.title).toBe("B");
  });

  it("nav.home is titled Back to planner", () => {
    expect(setup().cmds.title("nav.home")).toBe("Back to planner");
  });

  it("nav commands are available only when the route differs", () => {
    const f = setup();
    expect(f.cmds.available("nav.home")).toBe(false);
    expect(f.cmds.available("nav.settings")).toBe(true);
    f.cmds.run("nav.settings");
    expect(f.ctx.ui.navigate).toHaveBeenCalledWith({ name: "settings" });
    f.ctx.ui.route.mockReturnValue({ name: "settings" });
    expect(f.cmds.available("nav.home")).toBe(true);
    expect(f.cmds.available("nav.settings")).toBe(false);
    f.cmds.run("nav.home");
    // What lies under the settings: the calendar, or the life page they were opened from (ADR 0097).
    expect(f.ctx.ui.back).toHaveBeenCalledTimes(1);
    f.ctx.ui.route.mockReturnValue({ name: "page", page: "today" });
    expect(f.cmds.available("nav.home")).toBe(false);
    expect(f.cmds.available("nav.settings")).toBe(true);
  });

  it("nav.settings is Settings on g s (settings polish 2026-11-21)", () => {
    const f = setup();
    expect(f.cmds.title("nav.settings")).toBe("Settings");
    expect(f.cmds.meta("nav.settings").shortcut).toBe("g s");
  });

  it("nav.settingsSection offers a search-only row per section, Storage only with attachments, found by its words", () => {
    const f = setup();
    expect(f.cmds.variants("nav.settingsSection")).toEqual(["appearance", "pages", "calendar", "calendars", "tasks", "reminders", "weather", "account", "import", "assistants"].map((section) => ({ section })));
    expect(f.cmds.meta("nav.settingsSection").searchOnly).toBe(true);
    expect(f.cmds.title("nav.settingsSection", { section: "account" })).toBe("Settings: Account");
    expect(f.cmds.keywords("nav.settingsSection", { section: "account" })).toContain("password");
    expect(f.cmds.keywords("nav.settingsSection", { section: "calendar" })).toEqual([]);
    (f.ctx.account as unknown as { account: object }).account = { userId: USER, attachments: true };
    expect(f.cmds.variants("nav.settingsSection")?.map((v) => (v as { section: string }).section).slice(-3)).toEqual(["storage", "import", "assistants"]);
    expect(f.cmds.title("nav.settingsSection", { section: "import" })).toBe("Settings: Import");
    expect(f.cmds.keywords("nav.settingsSection", { section: "import" })).toEqual(expect.arrayContaining(["ticktick", "todoist", "microsoft to do", "backup", "csv", "zip"]));
    expect(f.cmds.title("nav.settingsSection", { section: "assistants" })).toBe("Settings: AI assistants");
    expect(f.cmds.keywords("nav.settingsSection", { section: "assistants" })).toEqual(["claude", "chatgpt", "gemini", "ai", "agent", "connect", "mcp"]);
    // Plan only with billing on (billing spec §5.4), last.
    expect(f.cmds.variants("nav.settingsSection")?.some((v) => (v as { section: string }).section === "plan")).toBe(false);
    (f.ctx.access as { current: CommandContext["access"]["current"] }).current = { ...f.ctx.access.current, billing: true };
    expect(f.cmds.variants("nav.settingsSection")?.map((v) => (v as { section: string }).section).at(-1)).toBe("plan");
    expect(f.cmds.keywords("nav.settingsSection", { section: "plan" })).toEqual(expect.arrayContaining(["billing", "export"]));
    // Also over the open settings: it switches the section.
    f.ctx.ui.route.mockReturnValue({ name: "settings", section: "tasks" });
    expect(f.cmds.run("nav.settingsSection", { section: "reminders" })).toBe("ran");
    expect(f.ctx.ui.navigate).toHaveBeenLastCalledWith({ name: "settings", section: "reminders" });
    expect(f.cmds.available("nav.settingsSection", { section: "nope" as never })).toBe(false);
  });
});

describe("import commands (TickTick import spec §10)", () => {
  const withEngine = (f: Fakes) => ((f.ctx.account as unknown as { engine: object }).engine = {});

  it("import.open is 'Import from TickTick or Todoist…' (its title names both apps) and opens Settings → Import", () => {
    const f = setup();
    expect(f.cmds.title("import.open")).toBe("Import from TickTick or Todoist…");
    expect(f.cmds.meta("import.open").searchOnly).toBeFalsy();
    expect(f.cmds.bindings("import.open")).toEqual([]);
    expect(f.cmds.available("import.open")).toBe(false); // no engine yet: the settings sections need one
    withEngine(f);
    expect(f.cmds.available("import.open")).toBe(true);
    expect(f.cmds.run("import.open")).toBe("ran");
    expect(f.ctx.ui.navigate).toHaveBeenLastCalledWith({ name: "settings", section: "import" });
  });

  it("import.connectMicrosoft is not in the palette and leaves for the server's sign-in of the workspace it is given", () => {
    const assign = vi.fn();
    setAssignForTest(assign);
    try {
      const f = setup();
      const a = { ws: "w 1" };
      expect(f.cmds.meta("import.connectMicrosoft").searchOnly).toBe(true);
      expect(f.cmds.available("import.connectMicrosoft", a)).toBe(false);
      withEngine(f);
      expect(f.cmds.available("import.connectMicrosoft", undefined as never)).toBe(false);
      expect(f.cmds.run("import.connectMicrosoft", a)).toBe("ran");
      expect(assign).toHaveBeenCalledWith("/api/import/microsoft-todo/connect?ws=w%201");
    } finally {
      setAssignForTest(undefined);
    }
  });

  it("import.undo is a search-only 'Undo import' that needs the run's arguments and an engine", () => {
    const f = setup();
    const a = { runId: "r1", counts: { tasks: 1, lists: 0, tags: 0 } };
    expect(f.cmds.title("import.undo", a)).toBe("Undo import");
    expect(f.cmds.meta("import.undo").searchOnly).toBe(true);
    expect(f.cmds.available("import.undo", a)).toBe(false);
    withEngine(f);
    expect(f.cmds.available("import.undo", a)).toBe(true);
    expect(f.cmds.available("import.undo", undefined as never)).toBe(false);
  });

  it("import.undo asks, calls the server and is never an undo step", async () => {
    const f = setup();
    withEngine(f);
    (f.ctx.account as unknown as { account: object }).account = { userId: USER, workspaceId: "w1" };
    const fetchStub = vi.fn(async () => new Response(JSON.stringify({ tasks: 3, lists: 1, tags: 0, kept: 0, purged_from_trash: 0 }), { status: 200 }));
    vi.stubGlobal("fetch", fetchStub);
    try {
      const a = { runId: "r1", counts: { tasks: 3, lists: 1, tags: 0 } };
      expect(await done(f.cmds.run("import.undo", a))).toEqual({ ok: true });
      expect(f.ctx.ui.confirm).toHaveBeenCalledOnce();
      expect(fetchStub).toHaveBeenCalledOnce();
      expect(f.ctx.ui.notify).toHaveBeenLastCalledWith({ message: "Import undone: 3 tasks, 1 list and 0 tags deleted for good." });
      expect(f.cmds.canUndo).toBe(false);
      // A cancelled question calls nothing more.
      f.ctx.ui.confirm.mockResolvedValueOnce(false);
      expect(await done(f.cmds.run("import.undo", a))).toEqual({ ok: false, error: "cancelled" });
      expect(fetchStub).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("AI assistants commands (AI assistants spec §1.1, §4, §6)", () => {
  const withEngine = (f: Fakes) => ((f.ctx.account as unknown as { engine: object }).engine = {});
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  const disconnect = { grantId: "g1", name: "Claude" };
  const undo = { actionId: "a1", summary: "Moved 30 tasks to tomorrow" };

  it("assistants.open is 'Connect an AI assistant…' in the palette, found by the assistants' names, and opens Settings → AI assistants", () => {
    const f = setup();
    expect(f.cmds.title("assistants.open")).toBe("Connect an AI assistant…");
    expect(f.cmds.meta("assistants.open").searchOnly).toBeFalsy();
    expect(f.cmds.keywords("assistants.open")).toEqual(expect.arrayContaining(["claude", "chatgpt", "gemini"]));
    expect(f.cmds.bindings("assistants.open")).toEqual([]);
    expect(f.cmds.available("assistants.open")).toBe(false); // no engine yet: the settings sections need one
    withEngine(f);
    expect(f.cmds.available("assistants.open")).toBe(true);
    expect(f.cmds.run("assistants.open")).toBe("ran");
    expect(f.ctx.ui.navigate).toHaveBeenLastCalledWith({ name: "settings", section: "assistants" });
  });

  it("assistants.disconnect and assistants.undo are server calls of the section's rows: they need its arguments and an engine", () => {
    const f = setup();
    expect(f.cmds.title("assistants.disconnect", disconnect)).toBe("Disconnect Claude…");
    expect(f.cmds.meta("assistants.disconnect").danger).toBe(true);
    expect(f.cmds.title("assistants.undo", undo)).toBe("Undo: Moved 30 tasks to tomorrow");
    expect(f.cmds.meta("assistants.undo").danger).toBeFalsy();
    expect(f.cmds.available("assistants.disconnect", disconnect)).toBe(false);
    expect(f.cmds.available("assistants.undo", undo)).toBe(false);
    withEngine(f);
    expect(f.cmds.available("assistants.disconnect", disconnect)).toBe(true);
    expect(f.cmds.available("assistants.undo", undo)).toBe(true);
    expect(f.cmds.available("assistants.disconnect", undefined as never)).toBe(false);
    expect(f.cmds.available("assistants.undo", undefined as never)).toBe(false);
  });

  it("assistants.disconnect asks first, then removes the connection; a connection gone already counts as done", async () => {
    const f = setup();
    withEngine(f);
    const fetchStub = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchStub);
    try {
      f.ctx.ui.confirm.mockResolvedValueOnce(false);
      expect(await done(f.cmds.run("assistants.disconnect", disconnect))).toEqual({ ok: false, error: "cancelled" });
      expect(fetchStub).not.toHaveBeenCalled();
      expect(f.ctx.ui.confirm).toHaveBeenLastCalledWith({ title: "Disconnect Claude?", body: "It will no longer see or change your plan.", confirmLabel: "Disconnect", danger: true });
      expect(await done(f.cmds.run("assistants.disconnect", disconnect))).toEqual({ ok: true });
      expect(fetchStub).toHaveBeenCalledWith("/api/assistants/grants/g1", expect.objectContaining({ method: "DELETE" }));
      fetchStub.mockResolvedValueOnce(json({ error: "not_found" }, 404));
      expect(await done(f.cmds.run("assistants.disconnect", disconnect))).toEqual({ ok: true });
      expect(f.ctx.ui.notify).not.toHaveBeenCalled();
      expect(f.cmds.canUndo).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("a failed disconnect says why", async () => {
    const f = setup();
    withEngine(f);
    vi.stubGlobal("fetch", vi.fn(async () => json({ error: "disconnect_failed" }, 500)));
    try {
      expect(await done(f.cmds.run("assistants.disconnect", disconnect))).toEqual({ ok: false, error: "unavailable" });
      expect(f.ctx.ui.notify).toHaveBeenLastCalledWith({ tone: "error", message: "Something went wrong and nothing was changed — try again." });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("assistants.undo asks nothing, calls the server and says what was undone and what was kept; it is never an undo step", async () => {
    const f = setup();
    withEngine(f);
    const outcome = (undone: number, kept: number, keptKind: string) => json({ undone, kept, keptTitles: [], keptKind });
    const fetchStub = vi.fn(async () => outcome(3, 0, ""));
    vi.stubGlobal("fetch", fetchStub);
    try {
      expect(await done(f.cmds.run("assistants.undo", undo))).toEqual({ ok: true });
      expect(f.ctx.ui.confirm).not.toHaveBeenCalled();
      expect(fetchStub).toHaveBeenCalledWith("/api/assistants/actions/a1/undo", expect.objectContaining({ method: "POST" }));
      expect(f.ctx.ui.notify).toHaveBeenLastCalledWith({ message: "Undone." });
      // The server's wording (spec §4), counted by kind.
      for (const [o, text] of [
        [outcome(5, 2, "task"), "Undone. 2 tasks kept the changes you made afterwards."],
        [outcome(1, 1, "list"), "Undone. 1 list kept the changes you made afterwards."],
        [outcome(2, 3, ""), "Undone. 3 items kept the changes you made afterwards."],
        [outcome(0, 1, "tag"), "Nothing was undone: 1 tag kept the changes you made afterwards."],
      ] as const) {
        fetchStub.mockResolvedValueOnce(o);
        expect(await done(f.cmds.run("assistants.undo", undo))).toEqual({ ok: true });
        expect(f.ctx.ui.notify).toHaveBeenLastCalledWith({ message: text });
      }
      expect(f.cmds.canUndo).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("a change undone already (by the assistant, another tab) counts as done: the row can read Undone", async () => {
    const f = setup();
    withEngine(f);
    vi.stubGlobal("fetch", vi.fn(async () => json({ error: "already_undone" }, 409)));
    try {
      expect(await done(f.cmds.run("assistants.undo", undo))).toEqual({ ok: true });
      expect(f.ctx.ui.notify).toHaveBeenLastCalledWith({ message: "This change was already undone." });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("a failed undo says why, and a refused one lists what blocked it in plain words", async () => {
    const f = setup();
    withEngine(f);
    const fetchStub = vi.fn(async () => json({ error: "too_old" }, 410));
    vi.stubGlobal("fetch", fetchStub);
    try {
      expect(await done(f.cmds.run("assistants.undo", undo))).toEqual({ ok: false, error: "unavailable" });
      expect(f.ctx.ui.notify).toHaveBeenLastCalledWith({ tone: "error", message: "This change is too old to undo." });
      fetchStub.mockResolvedValueOnce(
        json({ error: "refused", reasons: [{ title: "Buy milk", reason: "It was removed since, or what it belongs to was." }, { title: "", reason: "It would sit too deep in its list." }] }, 409),
      );
      expect(await done(f.cmds.run("assistants.undo", undo))).toEqual({ ok: false, error: "unavailable" });
      expect(f.ctx.ui.notify).toHaveBeenLastCalledWith({
        tone: "error",
        message: "Some of it could not be undone, so nothing was changed. Buy milk: It was removed since, or what it belongs to was. Untitled: It would sit too deep in its list.",
      });
      // At most three reasons, then how many more.
      const reasons = ["A", "B", "C", "D", "E"].map((title) => ({ title, reason: "It still holds other items." }));
      fetchStub.mockResolvedValueOnce(json({ error: "refused", reasons }, 409));
      await done(f.cmds.run("assistants.undo", undo));
      expect(f.ctx.ui.notify).toHaveBeenLastCalledWith({
        tone: "error",
        message: "Some of it could not be undone, so nothing was changed. A: It still holds other items. B: It still holds other items. C: It still holds other items. And 2 more.",
      });
      fetchStub.mockRejectedValueOnce(new TypeError("offline"));
      await done(f.cmds.run("assistants.undo", undo));
      expect(f.ctx.ui.notify).toHaveBeenLastCalledWith({ tone: "error", message: "AI assistants need a connection — try again." });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("none of them runs in the live demo (they need the server)", () => {
    const f = setup();
    withEngine(f);
    const demo = createCommands({ ...f.ctx, demo: true }, createRegistry(commandDefs), { apple: false });
    expect(demo.available("assistants.open")).toBe(false);
    expect(demo.available("assistants.disconnect", disconnect)).toBe(false);
    expect(demo.available("assistants.undo", undo)).toBe(false);
  });
});

describe("external calendar commands (spec 2026-11-27 §5.2, ADR 0045)", () => {
  const WS = "w1";
  const accounts = () => [calendarAccount("a1", { email: "work@example.com", createdAt: ts(1000) }), calendarAccount("a2", { email: "me@example.com", createdAt: ts(2000) })];
  const calendars = () => [
    externalCalendar("c1", { accountId: "a1", name: "Meetings", sortKey: "a" }),
    externalCalendar("c2", { accountId: "a1", name: "Holidays", sortKey: "b", hidden: true, loadState: CalendarLoadState.OFF }),
    externalCalendar("c3", { accountId: "a2", name: "Personal", sortKey: "a" }),
  ];
  const withCalendars = () => {
    const f = setup({ calendarAccounts: accounts(), externalCalendars: calendars(), externalEvents: [externalEvent("e1", { calendarId: "c1" })] });
    (f.ctx.account as unknown as { account: object }).account = { userId: USER, workspaceId: WS };
    return f;
  };
  const hidden = (f: Fakes) => Object.fromEntries([...f.engine.externalCalendarRows.values()].map((c) => [c.id, c.hidden]));


  it("calendars.open is 'Calendars…' and opens the window, with or without accounts", () => {
    const f = setup();
    expect(f.cmds.title("calendars.open")).toBe("Calendars…");
    expect(f.cmds.run("calendars.open")).toBe("ran");
    expect(f.ctx.ui.showOverlay).toHaveBeenLastCalledWith("calendars");
  });

  it("calendars.open on a narrow screen shows the calendar pane first (the window hangs off its toolbar)", () => {
    const f = setup();
    f.ctx.ui.layout.mockReturnValue({ narrow: true, pane: "lists" });
    expect(f.cmds.run("calendars.open")).toBe("ran");
    expect(f.ctx.ui.showPane).toHaveBeenCalledWith("calendar");
    expect(f.ctx.ui.showOverlay).toHaveBeenLastCalledWith("calendars");
  });

  it("calendars.connect goes to the server's connect route for the workspace; needs a workspace", () => {
    const f = setup();
    expect(f.cmds.title("calendars.connect")).toBe("Connect Google Calendar…");
    expect(f.cmds.available("calendars.connect")).toBe(false);
    (f.ctx.account as unknown as { account: object }).account = { userId: USER, workspaceId: WS };
    const assign = vi.fn();
    setAssignForTest(assign);
    expect(f.cmds.run("calendars.connect")).toBe("ran");
    expect(assign).toHaveBeenCalledWith("/api/calendars/google/connect?ws=w1");
  });

  it("calendars.connect offers the services the server has; a link's opens the Calendars window on its form (ADR 0084)", () => {
    const f = setup();
    const account = { userId: USER, workspaceId: WS, calendars: ["google", "icloud", "link"] };
    (f.ctx.account as unknown as { account: object }).account = account;
    expect(f.cmds.variants("calendars.connect")!.map((a) => f.cmds.title("calendars.connect", a as never))).toEqual(["Connect Google Calendar…", "Connect Outlook…", "Connect iCloud Calendar…", "Add a calendar link…"]);
    const assign = vi.fn();
    setAssignForTest(assign);
    expect(f.cmds.run("calendars.connect", { provider: "outlook" })).toBe("ran");
    expect(f.ctx.ui.showOverlay).toHaveBeenLastCalledWith("calendars");
    expect(assign).not.toHaveBeenCalled();
    expect(takeLinkWish()).toEqual({ source: "outlook" });
    expect(takeLinkWish()).toBeUndefined();
    // A self-host without a Google client, and an account cached before the services were named.
    account.calendars = ["link"];
    expect(f.cmds.available("calendars.connect")).toBe(false);
    expect(f.cmds.variants("calendars.connect")).toEqual([{ provider: "outlook" }, { provider: "link" }]);
    delete (account as { calendars?: string[] }).calendars;
    expect(f.cmds.variants("calendars.connect")).toEqual([{ provider: "google" }]);
  });

  it("calendars.rename renames a link's calendar, and no other service's", () => {
    const f = setup({
      calendarAccounts: [calendarAccount("a1"), calendarAccount("a2", { provider: CalendarProvider.LINK, email: "", displayName: "outlook.office365.com" })],
      externalCalendars: [externalCalendar("c1", { accountId: "a1", name: "Work" }), externalCalendar("c2", { accountId: "a2", name: "Team" })],
    });
    expect(f.cmds.available("calendars.rename", { id: "c1", name: "Other" })).toBe(false);
    expect(f.cmds.available("calendars.rename", { id: "c2", name: "  " })).toBe(false);
    expect(f.cmds.run("calendars.rename", { id: "c2", name: " Ours " })).toBe("ran");
    expect(f.engine.externalCalendar("c2")?.name).toBe("Ours");
    expect(f.cmds.canUndo).toBe(false);
    expect(f.cmds.title("calendars.disconnect", { account: "a2" })).toBe("Remove Ours…");
  });

  it("calendars.toggle offers one row per calendar, titled by what it does, and flips hidden without an undo step", () => {
    const f = withCalendars();
    const titles = f.cmds.variants("calendars.toggle")!.map((a) => f.cmds.title("calendars.toggle", a as { id: string }));
    expect(titles).toEqual(["Hide calendar: Meetings", "Show calendar: Holidays", "Hide calendar: Personal"]);
    expect(f.cmds.run("calendars.toggle", { id: "c2" })).toBe("ran");
    expect(hidden(f)).toEqual({ c1: false, c2: false, c3: false });
    expect(f.engine.calls.at(-1)!.map((m) => [m.entity, m.mask?.paths])).toEqual([[EntityKind.EXTERNAL_CALENDAR, ["hidden"]]]);
    expect(f.cmds.canUndo).toBe(false);
    expect(f.cmds.available("calendars.toggle", { id: "nope" })).toBe(false);
  });

  it("calendars.showOnly shows one calendar and hides every other of every account", () => {
    const f = withCalendars();
    expect(f.cmds.title("calendars.showOnly", { id: "c2" })).toBe("Show only calendar: Holidays");
    expect(f.cmds.run("calendars.showOnly", { id: "c2" })).toBe("ran");
    expect(hidden(f)).toEqual({ c1: true, c2: false, c3: true });
    expect(f.cmds.canUndo).toBe(false);
  });

  it("calendars.showAll and hideAll set every switch, available while they would change one", () => {
    const f = withCalendars();
    expect(f.cmds.title("calendars.showAll")).toBe("Show all calendars");
    expect(f.cmds.title("calendars.hideAll")).toBe("Hide all calendars");
    expect(f.cmds.run("calendars.hideAll")).toBe("ran");
    expect(hidden(f)).toEqual({ c1: true, c2: true, c3: true });
    expect(f.cmds.available("calendars.hideAll")).toBe(false);
    expect(f.cmds.run("calendars.showAll")).toBe("ran");
    expect(hidden(f)).toEqual({ c1: false, c2: false, c3: false });
    expect(f.cmds.available("calendars.showAll")).toBe(false);
    expect(setup().cmds.available("calendars.hideAll")).toBe(false); // no calendars
  });

  it("calendars.toggleAll (e) hides all, then brings back only the ones that were shown", () => {
    const f = withCalendars();
    expect(f.cmds.meta("calendars.toggleAll").shortcut).toBe("e");
    expect(f.cmds.title("calendars.toggleAll")).toBe("Hide all calendars");
    expect(f.cmds.run("calendars.toggleAll")).toBe("ran");
    expect(hidden(f)).toEqual({ c1: true, c2: true, c3: true });
    expect(f.cmds.title("calendars.toggleAll")).toBe("Show all calendars");
    expect(f.cmds.run("calendars.toggleAll")).toBe("ran");
    expect(hidden(f)).toEqual({ c1: false, c2: true, c3: false });
    // Nothing remembered (another device hid them all): it shows them all.
    f.cmds.run("calendars.hideAll");
    f.ctx.calendar.setCalendarsBeforeHideAll(null);
    f.cmds.run("calendars.toggleAll");
    expect(hidden(f)).toEqual({ c1: false, c2: false, c3: false });
    expect(f.cmds.canUndo).toBe(false);
    expect(setup().cmds.available("calendars.toggleAll")).toBe(false);
  });

  it("calendars.setColor sets a calendar's hue, titled by the hue", () => {
    const f = withCalendars();
    expect(f.cmds.title("calendars.setColor", { id: "c1", hue: "purple" })).toBe("Purple");
    expect(f.cmds.run("calendars.setColor", { id: "c1", hue: "purple" })).toBe("ran");
    expect(f.engine.externalCalendarRows.get("c1")?.color).toBe("purple");
    expect(f.cmds.run("calendars.setColor", { id: "c1", hue: "purple" })).toBe("unavailable"); // the same hue: nothing to send
    expect(f.cmds.available("calendars.setColor", { id: "c1", hue: "teal" as never })).toBe(false);
    expect(f.cmds.canUndo).toBe(false);
  });

  it("calendars.refresh asks the server to fetch every account (or one) now", async () => {
    const f = withCalendars();
    expect(f.cmds.title("calendars.refresh", {})).toBe("Refresh calendars");
    const fetchStub = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchStub);
    try {
      expect(await done(f.cmds.run("calendars.refresh", {}))).toEqual({ ok: true });
      const urls = fetchStub.mock.calls.map((c) => String((c as unknown[])[0]));
      expect(urls).toEqual(["/api/calendars/accounts/a1/refresh?ws=w1", "/api/calendars/accounts/a2/refresh?ws=w1"]);
      expect(fetchStub.mock.calls.every((c) => ((c as unknown[])[1] as RequestInit).method === "POST")).toBe(true);
      fetchStub.mockClear();
      expect(await done(f.cmds.run("calendars.refresh", { account: "a2" }))).toEqual({ ok: true });
      expect(fetchStub).toHaveBeenCalledOnce();
      // Within a minute: the server says so; the person reads that it is already fresh.
      fetchStub.mockResolvedValueOnce(new Response(JSON.stringify({ error: "rate_limited" }), { status: 429 }));
      expect(await done(f.cmds.run("calendars.refresh", { account: "a2" }))).toEqual({ ok: true });
      expect(f.ctx.ui.notify).toHaveBeenLastCalledWith({ message: "Calendars were refreshed less than a minute ago." });
    } finally {
      vi.unstubAllGlobals();
    }
    expect(setup().cmds.available("calendars.refresh", {})).toBe(false);
  });

  it("calendars.disconnect offers one row per account, asks first, then deletes the connection", async () => {
    const f = withCalendars();
    expect(f.cmds.variants("calendars.disconnect")!.map((a) => f.cmds.title("calendars.disconnect", a as { account: string }))).toEqual([
      "Disconnect work@example.com…",
      "Disconnect me@example.com…",
    ]);
    const fetchStub = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchStub);
    try {
      f.ctx.ui.confirm.mockResolvedValueOnce(false);
      expect(await done(f.cmds.run("calendars.disconnect", { account: "a1" }))).toEqual({ ok: false, error: "cancelled" });
      expect(fetchStub).not.toHaveBeenCalled();
      expect(await done(f.cmds.run("calendars.disconnect", { account: "a1" }))).toEqual({ ok: true });
      expect(f.ctx.ui.confirm).toHaveBeenLastCalledWith(
        expect.objectContaining({ title: "Disconnect work@example.com?", body: "Its calendars and meetings leave todopia on every device. You can connect it again later.", danger: true }),
      );
      expect(fetchStub).toHaveBeenCalledWith("/api/calendars/accounts/a1?ws=w1", expect.objectContaining({ method: "DELETE" }));
      fetchStub.mockResolvedValueOnce(new Response(JSON.stringify({ error: "disconnect_failed" }), { status: 500 }));
      expect(await done(f.cmds.run("calendars.disconnect", { account: "a1" }))).toEqual({ ok: false, error: "unavailable" });
      expect(f.ctx.ui.notify).toHaveBeenLastCalledWith(expect.objectContaining({ tone: "error" }));
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("event.open opens a known event's popover; it is never in menus or the palette", () => {
    const f = withCalendars();
    expect(f.cmds.meta("event.open").internal).toBe(true);
    expect(f.cmds.available("event.open", { id: "nope" })).toBe(false);
    expect(f.cmds.run("event.open", { id: "e1" })).toBe("ran");
    expect(f.ctx.ui.openEvent).toHaveBeenCalledWith("e1");
  });
});

describe("calendar commands", () => {
  const VOID_IDS = [
    "calendar.today",
    "calendar.prev",
    "calendar.next",
    "calendar.zoomIn",
    "calendar.zoomOut",
    "calendar.zoomReset",
    "calendar.toggleHeader",
  ] as const;
  const available = (f: Fakes) =>
    [
      ...VOID_IDS.map((id) => f.cmds.available(id)),
      ...(["day", "week", "days"] as const).map((view) => f.cmds.available("calendar.view", { view })),
      f.cmds.available("calendar.setDays", { n: 4 }),
    ].every(Boolean);
  const unavailable = (f: Fakes) =>
    [
      ...VOID_IDS.map((id) => f.cmds.available(id)),
      ...(["day", "week", "days"] as const).map((view) => f.cmds.available("calendar.view", { view })),
      f.cmds.available("calendar.setDays", { n: 4 }),
    ].every((x) => !x);

  it("bind t and the arrows; calendar.view binds d, w, m with its view (ADR 0015)", () => {
    const by = Object.fromEntries(commandDefs.filter((c) => c.shortcut).map((c) => [c.shortcut, c.id]));
    expect(by.t).toBe("calendar.today");
    expect(by.ArrowLeft).toBe("calendar.prev");
    expect(by.ArrowRight).toBe("calendar.next");
    const view = commandDefs.find((c) => c.id === "calendar.view")!;
    const f = setup();
    expect(view.keys!.map((k) => [k.shortcut, k.title, k.args(f.ctx as unknown as CommandContext)])).toEqual([
      ["d", "Day view", { view: "day" }],
      ["w", "Week view", { view: "week" }],
      ["m", "Several days view", { view: "days" }],
    ]);
  });

  it("calendar.view sets its view, and d / w / m run it through handleKey (P17 folded back)", () => {
    const f = setup();
    const key = (k: string) => f.cmds.handleKey({ key: k, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, target: null, preventDefault() {} });
    expect(key("d")).toBe(true);
    expect(f.ctx.calendar.view).toBe("day");
    expect(key("m")).toBe(true);
    expect(f.ctx.calendar.view).toBe("days");
    expect(key("w")).toBe(true);
    expect(f.ctx.calendar.view).toBe("week");
    expect(f.cmds.run("calendar.view", { view: "day" })).toBe("ran");
    expect(f.ctx.calendar.view).toBe("day");
    f.cmds.run("calendar.view", { view: "days" });
    expect(f.ctx.calendar.view).toBe("days");
    f.cmds.run("calendar.view", { view: "week" });
    expect(f.ctx.calendar.view).toBe("week");
    expect(f.engine.calls).toHaveLength(0);
  });

  it("calendar.view refuses no arguments and an unknown view", () => {
    const f = setup();
    const loose = f.cmds as unknown as { available(id: CommandId, a?: unknown): boolean };
    expect(loose.available("calendar.view")).toBe(false);
    expect(loose.available("calendar.view", { view: "month" })).toBe(false);
    for (const view of ["day", "week", "days"] as const) expect(f.cmds.available("calendar.view", { view })).toBe(true);
  });

  it("calendar.view's variants are the three views; keyFor and keys give d / w / m", () => {
    const f = setup({ calendar: { days: 5 } });
    expect(f.cmds.variants("calendar.view")).toEqual([{ view: "day" }, { view: "week" }, { view: "days" }]);
    expect(f.cmds.keyFor("calendar.view", { view: "day" })).toBe("d");
    expect(f.cmds.keyFor("calendar.view", { view: "week" })).toBe("w");
    expect(f.cmds.keyFor("calendar.view", { view: "days" })).toBe("m");
    expect(sheet(f.cmds, "calendar.view")).toEqual([
      { shortcut: "d", title: "Day view" },
      { shortcut: "w", title: "Week view" },
      { shortcut: "m", title: "5 days view" },
    ]);
    // Off the calendar the bindings keep their static titles (the cheat sheet lists them anyway).
    f.ctx.ui.route.mockReturnValue({ name: "settings" });
    expect(sheet(f.cmds, "calendar.view").map((k) => k.title)).toEqual(["Day view", "Week view", "Several days view"]);
  });

  it("calendar keys are left to a focused input and to a dialog (the compact editor popover)", () => {
    const f = setup();
    const press = (key: string, target: unknown) =>
      f.cmds.handleKey({ key, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, target, preventDefault() {} });
    const input = { tagName: "INPUT", type: "text" };
    const inDialog = { tagName: "BUTTON", closest: (sel: string) => (sel.includes("[role=dialog]") ? {} : null) };
    for (const target of [input, inDialog]) {
      expect(press("d", target)).toBe(false);
      expect(press("ArrowLeft", target)).toBe(false);
    }
    expect(f.ctx.calendar.view).toBe("week");
    expect(f.ctx.calendar.scrolls).toEqual([]);
    expect(press("d", { tagName: "DIV" })).toBe(true);
    expect(f.ctx.calendar.view).toBe("day");
  });

  it("the view shortcuts do nothing off the calendar (R6)", () => {
    const f = setup();
    f.ctx.ui.layout.mockReturnValue({ narrow: true, pane: "lists" });
    const e = { key: "d", metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, target: null, preventDefault() {} };
    expect(f.cmds.handleKey(e)).toBe(false);
    expect(f.ctx.calendar.view).toBe("week");
  });

  it("titles follow the view", () => {
    const f = setup({ calendar: { days: 5 } });
    expect(f.cmds.title("calendar.view", { view: "day" })).toBe("Day view");
    expect(f.cmds.title("calendar.view", { view: "week" })).toBe("Week view");
    expect(f.cmds.title("calendar.view", { view: "days" })).toBe("5 days view");
    expect(f.cmds.title("calendar.setDays", { n: 9 })).toBe("9 days view");
    expect(f.cmds.title("calendar.toggleHeader")).toBe("Expand all-day lane");
    f.ctx.calendar.headerExpanded = true;
    expect(f.cmds.title("calendar.toggleHeader")).toBe("Collapse all-day lane");
  });

  it("calendar.toggleFreeScroll switches between resting on whole days and free, titled by what it does next", () => {
    const f = setup();
    expect(f.cmds.title("calendar.toggleFreeScroll")).toBe("Scroll calendar freely");
    expect(f.cmds.run("calendar.toggleFreeScroll")).toBe("ran");
    expect(f.ctx.calendar.freeScroll).toBe(true);
    expect(f.cmds.title("calendar.toggleFreeScroll")).toBe("Stop calendar scroll on whole days");
    expect(f.cmds.canUndo).toBe(false); // a view choice, no undo step
  });

  it("calendar.toggleDayProgress hides and shows the day progress rings, titled by what it does next", () => {
    const f = setup();
    expect(f.cmds.title("calendar.toggleDayProgress")).toBe("Hide day progress");
    expect(f.cmds.run("calendar.toggleDayProgress")).toBe("ran");
    expect(f.ctx.calendar.dayProgress).toBe(false);
    expect(f.cmds.title("calendar.toggleDayProgress")).toBe("Show day progress");
    expect(f.cmds.canUndo).toBe(false); // a view choice, no undo step
  });

  it("calendar.setDays sets N and switches to the days view, 2-14 only", () => {
    const f = setup();
    expect(f.cmds.run("calendar.setDays", { n: 6 })).toBe("ran");
    expect(f.ctx.calendar.days).toBe(6);
    expect(f.ctx.calendar.view).toBe("days");
    for (const n of [1, 0, 15, 2.5, Number.NaN]) {
      expect(f.cmds.available("calendar.setDays", { n })).toBe(false);
      expect(f.cmds.run("calendar.setDays", { n })).toBe("unavailable");
    }
    expect(f.ctx.calendar.days).toBe(6);
    for (const n of [2, 14]) expect(f.cmds.available("calendar.setDays", { n })).toBe(true);
  });

  it("calendar.today, prev and next forward to the attached calendar and leave the view alone", () => {
    const f = setup();
    const got: unknown[] = [];
    f.ctx.calendar.attach({ scrollTo: (t) => void got.push(t) });
    const before = { ...f.ctx.calendar, scrolls: undefined };
    f.cmds.run("calendar.prev");
    f.cmds.run("calendar.prev");
    f.cmds.run("calendar.prev");
    f.cmds.run("calendar.next");
    f.cmds.run("calendar.today");
    expect(got).toEqual([{ by: -1 }, { by: -1 }, { by: -1 }, { by: 1 }, { today: true }]);
    expect({ ...f.ctx.calendar, scrolls: undefined }).toEqual(before);
  });

  it("with no calendar attached the period commands do nothing, and a detached one gets nothing", () => {
    const f = setup();
    expect(f.cmds.run("calendar.next")).toBe("ran");
    const got: unknown[] = [];
    const off = f.ctx.calendar.attach({ scrollTo: (t) => void got.push(t) });
    off();
    f.cmds.run("calendar.next");
    expect(got).toEqual([]);
  });

  it("zoom steps by 1.25, clamps to 0.25-4 and resets to 1", () => {
    const f = setup();
    f.cmds.run("calendar.zoomIn");
    expect(f.ctx.calendar.pxPerMin).toBeCloseTo(1.25);
    f.cmds.run("calendar.zoomOut");
    f.cmds.run("calendar.zoomOut");
    expect(f.ctx.calendar.pxPerMin).toBeCloseTo(0.8);
    for (let i = 0; i < 20; i++) f.cmds.run("calendar.zoomIn");
    expect(f.ctx.calendar.pxPerMin).toBe(4);
    for (let i = 0; i < 30; i++) f.cmds.run("calendar.zoomOut");
    expect(f.ctx.calendar.pxPerMin).toBe(0.25);
    f.cmds.run("calendar.zoomReset");
    expect(f.ctx.calendar.pxPerMin).toBe(1);
  });

  it("calendar.toggleHeader flips the all-day lane", () => {
    const f = setup();
    f.cmds.run("calendar.toggleHeader");
    expect(f.ctx.calendar.headerExpanded).toBe(true);
    f.cmds.run("calendar.toggleHeader");
    expect(f.ctx.calendar.headerExpanded).toBe(false);
  });

  it("calendar.setHeaderLanes sets the collapsed lane count, clamped to 1-8, as no undo step", () => {
    const f = setup({ tasks: [task("a", { listId: INBOX, title: "A" })] });
    f.cmds.run("task.rename", { id: "a", title: "B" });
    f.cmds.run("app.undo");
    expect(f.cmds.canRedo).toBe(true);
    expect(f.cmds.title("calendar.setHeaderLanes", { n: 5 })).toBe("Set all-day lane height");
    expect(f.cmds.run("calendar.setHeaderLanes", { n: 5 })).toBe("ran");
    expect(f.ctx.calendar.headerLanes).toBe(5);
    expect(f.cmds.canRedo).toBe(true);
    expect(f.cmds.canUndo).toBe(false);
    f.cmds.run("calendar.setHeaderLanes", { n: 0 });
    expect(f.ctx.calendar.headerLanes).toBe(1);
    f.cmds.run("calendar.setHeaderLanes", { n: 99 });
    expect(f.ctx.calendar.headerLanes).toBe(8);
  });

  it("calendar.setHeaderLanes follows the calendar-shown rule", () => {
    const f = setup();
    f.ctx.ui.route.mockReturnValue({ name: "settings" });
    expect(f.cmds.available("calendar.setHeaderLanes", { n: 3 })).toBe(false);
    expect(setup().cmds.available("calendar.setHeaderLanes", { n: 3 })).toBe(true);
  });

  it("are available on home while the calendar is shown (R6)", () => {
    expect(available(setup())).toBe(true);
    const narrowCalendar = setup();
    narrowCalendar.ctx.ui.layout.mockReturnValue({ narrow: true, pane: "calendar" });
    expect(available(narrowCalendar)).toBe(true);
    const compact = setup();
    compact.ctx.ui.openEditor({ id: "a", mode: "compact" });
    expect(available(compact)).toBe(true);
  });

  it("are unavailable off the home route, on the narrow lists pane and in the full editor (R6)", () => {
    const settings = setup();
    settings.ctx.ui.route.mockReturnValue({ name: "settings" });
    expect(unavailable(settings)).toBe(true);
    const lists = setup();
    lists.ctx.ui.layout.mockReturnValue({ narrow: true, pane: "lists" });
    expect(unavailable(lists)).toBe(true);
    const full = setup();
    full.ctx.ui.openEditor({ id: "a", mode: "full" });
    expect(unavailable(full)).toBe(true);
    expect(full.cmds.run("calendar.today")).toBe("unavailable");
  });

  it("never touch the undo stack or the engine", () => {
    const f = setup({ tasks: [task("a", { listId: INBOX, title: "A" })] });
    f.cmds.run("task.rename", { id: "a", title: "B" });
    expect(f.cmds.canUndo).toBe(true);
    const calls = f.engine.calls.length;
    f.cmds.run("calendar.setDays", { n: 5 });
    for (const id of VOID_IDS) f.cmds.run(id);
    for (const view of ["day", "days", "week"] as const) f.cmds.run("calendar.view", { view });
    expect(f.engine.calls).toHaveLength(calls);
    expect(f.cmds.canUndo).toBe(true);
    expect(f.cmds.canRedo).toBe(false);
    f.cmds.run("app.undo");
    expect(f.engine.tasks.get("a")!.title).toBe("A");
    expect(f.cmds.canUndo).toBe(false);
    expect(f.cmds.canRedo).toBe(true);
    f.cmds.run("calendar.next");
    expect(f.cmds.canRedo).toBe(true);
  });
});

describe("task commands", () => {
  it("task.new focuses the target group's draft on home with an Inbox only", () => {
    const f = setup();
    expect(f.cmds.run("task.new")).toBe("ran");
    expect(f.ctx.ui.focus).toHaveBeenCalledWith({ kind: "newTask", group: { by: "list", listId: INBOX } });
    f.ctx.ui.route.mockReturnValue({ name: "settings" });
    expect(f.cmds.available("task.new")).toBe(false);
    expect(setup({ inbox: false }).cmds.available("task.new")).toBe(false);
  });

  it("task.create with a blank title is unavailable", () => {
    const f = setup();
    expect(f.cmds.available("task.create", { title: "  " })).toBe(false);
    expect(f.cmds.run("task.create", { title: "  " })).toBe("unavailable");
    expect(f.engine.calls).toHaveLength(0);
    expect(setup({ inbox: false }).cmds.available("task.create", { title: "x" })).toBe(false);
  });

  it("task.create adds one cleaned task at the end of the Inbox", () => {
    const first = keyBetween(null, null);
    const f = setup({ tasks: [task("a", { listId: INBOX, title: "A", status: TaskStatus.TODO, sortKey: first })] });
    expect(f.cmds.run("task.create", { title: "  Buy milk\u0000 " })).toBe("ran");
    expect(f.engine.calls).toHaveLength(1);
    const [m] = f.engine.calls[0]!;
    expect(m).toMatchObject({ op: Op.CREATE, entity: EntityKind.TASK });
    const created = f.engine.tasks.get(m!.id)!;
    expect(created).toMatchObject({ listId: INBOX, title: "Buy milk", status: TaskStatus.TODO });
    expect(created.sortKey > first).toBe(true);
  });

  describe("task.create with a schedule", () => {
    const timed: Schedule = {
      kind: "timed",
      startAt: atWallTime(parseIsoDate("2026-11-16"), 600, "Europe/Berlin"),
      endAt: atWallTime(parseIsoDate("2026-11-16"), 660, "Europe/Berlin"),
      tz: "Europe/Berlin",
    };

    it("is one undo step that writes the schedule on a todo task; undo hard-deletes it", () => {
      const f = setup();
      expect(f.cmds.run("task.create", { title: "Call", schedule: timed })).toBe("ran");
      expect(f.engine.calls).toHaveLength(1);
      const id = f.engine.calls[0]![0]!.id;
      expect(f.engine.tasks.get(id)).toMatchObject({ title: "Call", status: TaskStatus.TODO, scheduleKind: ScheduleKind.TIMED, tz: "Europe/Berlin" });
      f.cmds.undo();
      expect(f.engine.tasks.has(id)).toBe(false);
      expect(f.cmds.canUndo).toBe(false);
    });

    it("takes an all-day schedule", () => {
      const f = setup();
      f.cmds.run("task.create", { title: "Trip", schedule: { kind: "allDay", start: "2026-11-16", end: "2026-11-18" } });
      expect(f.engine.tasks.get(f.engine.calls[0]![0]!.id)).toMatchObject({ scheduleKind: ScheduleKind.ALL_DAY, startDate: "2026-11-16", endDate: "2026-11-18" });
    });

    it("is unavailable for an invalid schedule or an empty title", () => {
      const f = setup();
      const backwards: Schedule = { ...(timed as Extract<Schedule, { kind: "timed" }>), endAt: (timed as Extract<Schedule, { kind: "timed" }>).startAt };
      expect(f.cmds.available("task.create", { title: "x", schedule: backwards })).toBe(false);
      expect(f.cmds.available("task.create", { title: "x", schedule: { kind: "allDay", start: "2026-11-18", end: "2026-11-16" } })).toBe(false);
      expect(f.cmds.available("task.create", { title: " ", schedule: timed })).toBe(false);
      expect(f.cmds.run("task.create", { title: "x", schedule: backwards })).toBe("unavailable");
      expect(f.engine.calls).toHaveLength(0);
    });
  });

  it("task.create never reuses the key of a completed or trashed task", () => {
    for (const hide of ["task.toggleDone", "task.delete"] as const) {
      const f = setup();
      const ids: string[] = [];
      const add = (title: string) => {
        f.cmds.run("task.create", { title });
        ids.push(f.engine.calls.at(-1)![0]!.id);
      };
      add("A");
      add("B");
      f.cmds.run(hide, { id: ids[1]! }); // B leaves the open tasks but stays in the list index
      add("C");
      const keys = ids.map((id) => f.engine.tasks.get(id)!.sortKey);
      expect(new Set(keys).size, `${hide}: ${keys.join(",")}`).toBe(3);
      expect(keys[0]! < keys[1]! && keys[1]! < keys[2]!, `${hide}: ${keys.join(",")}`).toBe(true);
    }
  });

  it("task.startRename focuses the title of a live task", () => {
    const f = setup({ tasks: [task("a", { listId: INBOX, title: "A" })] });
    expect(f.cmds.available("task.startRename", { id: "missing" })).toBe(false);
    f.cmds.run("task.startRename", { id: "a" });
    expect(f.ctx.ui.focus).toHaveBeenCalledWith({ kind: "taskTitle", id: "a" });
  });

  it("task.rename needs a live task and a cleaned, different title", () => {
    const f = setup({ tasks: [task("a", { listId: INBOX, title: "A" })] });
    expect(f.cmds.available("task.rename", { id: "a", title: "A" })).toBe(false);
    expect(f.cmds.available("task.rename", { id: "a", title: "  A " })).toBe(false);
    expect(f.cmds.available("task.rename", { id: "a", title: " " })).toBe(false);
    expect(f.cmds.available("task.rename", { id: "zzz", title: "B" })).toBe(false);
    expect(f.cmds.run("task.rename", { id: "a", title: " B " })).toBe("ran");
    expect(f.engine.tasks.get("a")!.title).toBe("B");
  });

  it("task.toggleDone flips the status and its title follows", () => {
    const f = setup({ tasks: [task("a", { listId: INBOX, title: "A" })] });
    expect(f.cmds.title("task.toggleDone", { id: "a" })).toBe("Complete");
    f.cmds.run("task.toggleDone", { id: "a" });
    expect(f.engine.tasks.get("a")!.status).toBe(TaskStatus.DONE);
    expect(f.cmds.title("task.toggleDone", { id: "a" })).toBe("Mark as not done");
    f.cmds.run("task.toggleDone", { id: "a" });
    expect(f.engine.tasks.get("a")!.status).toBe(TaskStatus.TODO);
  });

  describe("task.toggleDone tells the app the user completed (UiPorts.completed)", () => {
    it("calls it once with the task, even with three open subtasks", () => {
      const f = setup({ tasks: [top("p", "a"), sub("c1", "p", "a"), sub("c2", "p", "b"), sub("c3", "p", "c")] });
      f.cmds.run("task.toggleDone", { id: "p" });
      expect(f.ctx.ui.completed).toHaveBeenCalledTimes(1);
      expect(f.ctx.ui.completed).toHaveBeenCalledWith({ ids: ["p"] });
    });

    it("runs before the store changes, so the app can mark the task before it renders", () => {
      const f = setup({ tasks: [top("a", "a")] });
      let status: unknown;
      vi.mocked(f.ctx.ui.completed).mockImplementation(() => void (status = f.engine.tasks.get("a")!.status));
      f.cmds.run("task.toggleDone", { id: "a" });
      expect(status).toBe(T);
    });

    it("is not called when a done task reopens", () => {
      const f = setup({ tasks: [top("a", "a", { status: DONE })] });
      f.cmds.run("task.toggleDone", { id: "a" });
      expect(f.ctx.ui.completed).not.toHaveBeenCalled();
    });

    it("is not called again by undo and redo", () => {
      const f = setup({ tasks: [top("a", "a")] });
      f.cmds.run("task.toggleDone", { id: "a" });
      f.cmds.undo();
      f.cmds.redo();
      expect(f.engine.tasks.get("a")!.status).toBe(DONE);
      expect(f.ctx.ui.completed).toHaveBeenCalledTimes(1);
    });

    it("is not called when the command does nothing", () => {
      const f = setup({ tasks: [top("a", "a")] });
      expect(f.cmds.run("task.toggleDone", { id: "zzz" })).not.toBe("ran");
      expect(f.ctx.ui.completed).not.toHaveBeenCalled();
    });
  });

  it("task.delete is one DELETE plus an Undo notice", () => {
    const f = setup({ tasks: [task("a", { listId: INBOX, title: "A" })] });
    expect(f.cmds.run("task.delete", { id: "a" })).toBe("ran");
    expect(f.engine.calls).toHaveLength(1);
    expect(f.engine.calls[0]).toHaveLength(1);
    expect(f.engine.calls[0]![0]).toMatchObject({ op: Op.DELETE, id: "a" });
    expect(f.ctx.ui.notify).toHaveBeenCalledWith({
      message: "Task deleted",
      action: { label: "Undo", command: "app.undo" },
    });
    expect(commandDefs.find((c) => c.id === "task.delete")!.danger).toBe(true);
  });

  it("task.delete of a missing task does nothing", () => {
    const f = setup();
    expect(f.cmds.run("task.delete", { id: "nope" })).toBe("unavailable");
    expect(f.ctx.ui.notify).not.toHaveBeenCalled();
  });
});

const T = TaskStatus.TODO;
const DONE = TaskStatus.DONE;
/** A custom list under `parent` ("" = top level) with an explicit key. */
const cl = (id: string, sortKey: string, over: Partial<List> = {}) =>
  list(id, { kind: ListKind.CUSTOM, sortKey, parentId: "", color: "blue", createdAt: ts(1), ...over });
const ids = (xs: { id: string }[]) => xs.map((x) => x.id);
const liveIds = (f: Fakes, parent: string) => ids(f.engine.listsIn(parent || null).filter((l) => !l.deletedAt && l.kind !== ListKind.INBOX));
const taskIds = (f: Fakes, listId: string) => ids(f.engine.tasksIn(listId).filter((t) => !t.deletedAt));

/** A chain d1 > d2 > ... > dN of nested lists. */
function chain(n: number): List[] {
  return Array.from({ length: n }, (_, i) => cl(`d${i + 1}`, "a", { parentId: i === 0 ? "" : `d${i}` }));
}

describe("nav panes and sidebar view commands", () => {
  it("nav.lists is available only when narrow and on the other pane; nav.calendar everywhere", () => {
    const f = setup();
    expect(f.cmds.available("nav.lists")).toBe(false);
    expect(f.cmds.available("nav.calendar")).toBe(true);
    f.ctx.ui.layout.mockReturnValue({ narrow: true, pane: "lists" });
    expect(f.cmds.available("nav.lists")).toBe(false);
    expect(f.cmds.available("nav.calendar")).toBe(true);
    expect(f.cmds.title("nav.calendar")).toBe("Go to calendar");
    expect(f.cmds.run("nav.calendar")).toBe("ran");
    expect(f.ctx.ui.showPane).toHaveBeenCalledWith("calendar");
    expect(f.ctx.ui.focus).toHaveBeenCalledWith({ kind: "calendar" });
    f.ctx.ui.layout.mockReturnValue({ narrow: true, pane: "calendar" });
    expect(f.cmds.available("nav.lists")).toBe(true);
    expect(f.cmds.available("nav.calendar")).toBe(true);
    expect(f.cmds.title("nav.lists")).toBe("Show lists");
    f.cmds.run("nav.lists");
    expect(f.ctx.ui.showPane).toHaveBeenLastCalledWith("lists");
    expect(f.engine.calls).toHaveLength(0);
  });

  it("sidebar.groupBy sets the grouping and is unavailable when already that mode", () => {
    const f = setup();
    expect(f.cmds.title("sidebar.groupBy", { by: "list" })).toBe("Group by list");
    expect(f.cmds.title("sidebar.groupBy", { by: "priority" })).toBe("Group by priority");
    expect(f.cmds.available("sidebar.groupBy", { by: "list" })).toBe(false);
    expect(f.cmds.run("sidebar.groupBy", { by: "priority" })).toBe("ran");
    expect(f.ctx.view.groupBy).toBe("priority");
    expect(f.cmds.available("sidebar.groupBy", { by: "priority" })).toBe(false);
    expect(f.cmds.available("sidebar.groupBy", { by: "list" })).toBe(true);
    expect(f.engine.calls).toHaveLength(0);
    expect(f.cmds.canUndo).toBe(false);
  });

  it("sidebar.toggleCollapsed flips the key and its title follows", () => {
    const f = setup();
    expect(f.cmds.title("sidebar.toggleCollapsed", { key: "x" })).toBe("Collapse");
    f.cmds.run("sidebar.toggleCollapsed", { key: "x" });
    expect(f.ctx.view.isCollapsed("x")).toBe(true);
    expect(f.cmds.title("sidebar.toggleCollapsed", { key: "x" })).toBe("Expand");
    f.cmds.run("sidebar.toggleCollapsed", { key: "x" });
    expect(f.ctx.view.isCollapsed("x")).toBe(false);
  });

  it("sidebar.toggleCollapseAll folds every parent and group, flips its title, and opens them all", () => {
    const f = setup({
      lists: [list("w", { sortKey: "b" })],
      tasks: [
        task("p", { listId: "w", sortKey: "a" }),
        task("c", { listId: "w", sortKey: "a", parentTaskId: "p" }),
      ],
      tags: [tag("g1", { name: "Home" })],
    });
    expect(f.cmds.available("sidebar.toggleCollapseAll")).toBe(true);
    expect(f.cmds.title("sidebar.toggleCollapseAll")).toBe("Collapse all");
    expect(f.cmds.run("sidebar.toggleCollapseAll")).toBe("ran");
    expect([...f.ctx.view.collapsed]).toEqual(["p", "inbox", "w"]);
    expect(f.cmds.title("sidebar.toggleCollapseAll")).toBe("Expand all");
    expect(f.engine.calls).toHaveLength(0);
    expect(f.cmds.canUndo).toBe(false);

    // Opening one list switches back to Collapse all.
    f.ctx.view.toggleCollapsed("w");
    expect(f.cmds.title("sidebar.toggleCollapseAll")).toBe("Collapse all");
    f.cmds.run("sidebar.toggleCollapseAll");
    expect(f.cmds.title("sidebar.toggleCollapseAll")).toBe("Expand all");
    f.cmds.run("sidebar.toggleCollapseAll");
    expect([...f.ctx.view.collapsed]).toEqual([]);
    expect(f.cmds.title("sidebar.toggleCollapseAll")).toBe("Collapse all");

    // Priority and Tag modes fold their own groups plus parent tasks.
    f.ctx.view.setGroupBy("priority");
    f.cmds.run("sidebar.toggleCollapseAll");
    expect([...f.ctx.view.collapsed]).toEqual(["p", "p0", "p1", "p2", "p3"]);
    f.ctx.view.setGroupBy("tag");
    f.cmds.run("sidebar.toggleCollapseAll");
    expect([...f.ctx.view.collapsed]).toEqual(["p0", "p1", "p2", "p3", "p", "t:g1", "t:none"]);

    // Unavailable in the backlog panel and before any list has arrived.
    f.ctx.ui.showPanel("backlog");
    expect(f.cmds.available("sidebar.toggleCollapseAll")).toBe(false);
    expect(f.cmds.run("sidebar.toggleCollapseAll")).toBe("unavailable");

    const unloaded = setup({ inbox: false });
    expect(unloaded.cmds.available("sidebar.toggleCollapseAll")).toBe(false);
    unloaded.ctx.view.setGroupBy("priority");
    expect(unloaded.cmds.available("sidebar.toggleCollapseAll")).toBe(true);
  });
});

describe("sidebar.toggleScheduled", () => {
  it("flips the per-device filter, its title follows, nothing is written or undoable", () => {
    const f = setup();
    expect(f.ctx.view.hideScheduled).toBe(true);
    expect(f.cmds.title("sidebar.toggleScheduled")).toBe("Show scheduled tasks");
    expect(f.cmds.run("sidebar.toggleScheduled")).toBe("ran");
    expect(f.ctx.view.hideScheduled).toBe(false);
    expect(f.cmds.title("sidebar.toggleScheduled")).toBe("Hide scheduled tasks");
    f.cmds.run("sidebar.toggleScheduled");
    expect(f.ctx.view.hideScheduled).toBe(true);
    expect(f.engine.calls).toHaveLength(0);
    expect(f.cmds.canUndo).toBe(false);
  });

  it("is available in the lists panel only: the backlog has no dates", () => {
    const f = setup();
    expect(f.cmds.available("sidebar.toggleScheduled")).toBe(true);
    f.ctx.ui.showPanel("backlog");
    expect(f.cmds.available("sidebar.toggleScheduled")).toBe(false);
    expect(f.cmds.run("sidebar.toggleScheduled")).toBe("unavailable");
  });
});

describe("calendar.toggleWeekends", () => {
  const row = (over: Partial<UserSettings> = {}) => settings("s1", USER, { weekStart: 0, ...over });

  it("flips the synced highlight_weekends, its title follows, one masked UPDATE, not undoable", () => {
    const f = setup({ settings: [row()] });
    expect(f.cmds.title("calendar.toggleWeekends")).toBe("Highlight weekends");
    expect(f.cmds.run("calendar.toggleWeekends")).toBe("ran");
    expect(f.engine.settings.get("s1")?.highlightWeekends).toBe(true);
    expect(f.engine.calls[0]![0]).toMatchObject({ op: Op.UPDATE, entity: EntityKind.USER_SETTINGS, id: "s1" });
    expect(f.engine.calls[0]![0]!.mask?.paths).toEqual(["highlight_weekends"]);
    expect(f.cmds.title("calendar.toggleWeekends")).toBe("Stop highlighting weekends");
    expect(f.cmds.canUndo).toBe(false);
    expect(f.cmds.run("calendar.toggleWeekends")).toBe("ran");
    expect(f.engine.settings.get("s1")?.highlightWeekends).toBe(false);
    expect(f.engine.calls).toHaveLength(2);
  });

  it("is unavailable without a settings row", () => {
    const none = setup();
    expect(none.cmds.available("calendar.toggleWeekends")).toBe(false);
    expect(none.cmds.run("calendar.toggleWeekends")).toBe("unavailable");
  });
});

describe("calendar.toggleStrongerGrid", () => {
  const row = (over: Partial<UserSettings> = {}) => settings("s1", USER, { weekStart: 0, ...over });

  it("flips the synced stronger_grid, its title follows, one masked UPDATE, not undoable", () => {
    const f = setup({ settings: [row()] });
    expect(f.cmds.title("calendar.toggleStrongerGrid")).toBe("Show grid lines more clearly");
    expect(f.cmds.run("calendar.toggleStrongerGrid")).toBe("ran");
    expect(f.engine.settings.get("s1")?.strongerGrid).toBe(true);
    expect(f.engine.calls[0]![0]).toMatchObject({ op: Op.UPDATE, entity: EntityKind.USER_SETTINGS, id: "s1" });
    expect(f.engine.calls[0]![0]!.mask?.paths).toEqual(["stronger_grid"]);
    expect(f.cmds.title("calendar.toggleStrongerGrid")).toBe("Show grid lines quietly");
    expect(f.cmds.canUndo).toBe(false);
    expect(f.cmds.run("calendar.toggleStrongerGrid")).toBe("ran");
    expect(f.engine.settings.get("s1")?.strongerGrid).toBe(false);
    expect(f.engine.calls).toHaveLength(2);
  });

  it("is unavailable without a settings row", () => {
    const none = setup();
    expect(none.cmds.available("calendar.toggleStrongerGrid")).toBe(false);
    expect(none.cmds.run("calendar.toggleStrongerGrid")).toBe("unavailable");
  });
});

describe("night hours commands", () => {
  const row = (over: Partial<UserSettings> = {}) => settings("s1", USER, { weekStart: 0, nightStartMin: 1380, nightEndMin: 420, ...over });

  it("calendar.toggleNight flips night_hidden, its title follows, one masked UPDATE, not undoable", () => {
    const f = setup({ settings: [row()] });
    expect(f.cmds.title("calendar.toggleNight")).toBe("Hide night hours");
    expect(f.cmds.run("calendar.toggleNight")).toBe("ran");
    expect(f.engine.settings.get("s1")?.nightHidden).toBe(true);
    expect(f.engine.calls[0]![0]).toMatchObject({ op: Op.UPDATE, entity: EntityKind.USER_SETTINGS, id: "s1" });
    expect(f.engine.calls[0]![0]!.mask?.paths).toEqual(["night_hidden"]);
    expect(f.cmds.canUndo).toBe(false);
    expect(f.cmds.title("calendar.toggleNight")).toBe("Show night hours");
    expect(f.cmds.run("calendar.toggleNight")).toBe("ran");
    expect(f.engine.settings.get("s1")?.nightHidden).toBe(false);
  });

  it("is unavailable without a settings row", () => {
    const none = setup();
    expect(none.cmds.available("calendar.toggleNight")).toBe(false);
    expect(none.cmds.available("calendar.nightHours", { start: 60, end: 420 })).toBe(false);
  });

  it("calendar.nightHours {start, end} writes both fields in one masked UPDATE, not undoable", () => {
    const f = setup({ settings: [row()] });
    expect(f.cmds.run("calendar.nightHours", { start: 60, end: 420 })).toBe("ran");
    const s = f.engine.settings.get("s1")!;
    expect([s.nightStartMin, s.nightEndMin]).toEqual([60, 420]);
    expect(f.engine.calls).toHaveLength(1);
    expect([...f.engine.calls[0]![0]!.mask!.paths].sort()).toEqual(["night_end_min", "night_start_min"]);
    expect(f.cmds.canUndo).toBe(false);
    // Unchanged range: nothing.
    expect(f.cmds.run("calendar.nightHours", { start: 60, end: 420 })).toBe("unavailable");
  });

  it("calendar.nightHours repairs an invalid stored range even with the shown default values", () => {
    const f = setup({ settings: [row({ nightStartMin: 0, nightEndMin: 0 })] });
    expect(f.cmds.run("calendar.nightHours", { start: 1380, end: 420 })).toBe("ran");
    const s = f.engine.settings.get("s1")!;
    expect([s.nightStartMin, s.nightEndMin]).toEqual([1380, 420]);
  });

  it("calendar.nightHours with an invalid range runs nothing", () => {
    const f = setup({ settings: [row()] });
    for (const a of [{ start: 60, end: 60 }, { start: 60, end: 90 }, { start: 61, end: 420 }, { start: 0, end: 1100 }, { start: 1500, end: 420 }]) {
      expect(f.cmds.run("calendar.nightHours", a)).not.toBe("ran");
    }
    expect(f.engine.calls).toHaveLength(0);
  });

  it("calendar.nightHours without arguments opens Settings → Calendar", () => {
    const f = setup({ settings: [row()] });
    expect(f.cmds.title("calendar.nightHours")).toBe("Set night hours…");
    expect(f.cmds.run("calendar.nightHours")).toBe("ran");
    expect(f.ctx.ui.navigate).toHaveBeenCalledWith({ name: "settings", section: "calendar" });
    expect(f.engine.calls).toHaveLength(0);
  });

  it("calendar.toggleNightOpen is available only while the night is hidden and flips the view's open flag", () => {
    const off = setup({ settings: [row({ nightHidden: false })] });
    expect(off.cmds.available("calendar.toggleNightOpen")).toBe(false);
    expect(off.cmds.run("calendar.toggleNightOpen")).toBe("unavailable");
    const on = setup({ settings: [row({ nightHidden: true })] });
    expect(on.cmds.title("calendar.toggleNightOpen")).toBe("Expand night");
    expect(on.cmds.run("calendar.toggleNightOpen")).toBe("ran");
    expect(on.ctx.calendar.nightOpen).toBe(true);
    expect(on.cmds.title("calendar.toggleNightOpen")).toBe("Collapse night");
    expect(on.cmds.run("calendar.toggleNightOpen")).toBe("ran");
    expect(on.ctx.calendar.nightOpen).toBe(false);
    expect(on.engine.calls).toHaveLength(0);
    expect(on.cmds.canUndo).toBe(false);
  });
});

describe("calendar.dayProgressDays", () => {
  const row = (over: Partial<UserSettings> = {}) => settings("s1", USER, { weekStart: 0, ...over });

  it("offers every day / today only, stores day_progress_today_only, one masked UPDATE, not undoable", () => {
    const f = setup({ settings: [row()] });
    expect(f.cmds.title("calendar.dayProgressDays", { todayOnly: false })).toBe("Day progress: every day");
    expect(f.cmds.title("calendar.dayProgressDays", { todayOnly: true })).toBe("Day progress: today only");
    // Every day by default: choosing it changes nothing.
    expect(f.cmds.run("calendar.dayProgressDays", { todayOnly: false })).toBe("unavailable");
    expect(f.cmds.run("calendar.dayProgressDays", { todayOnly: true })).toBe("ran");
    expect(f.engine.settings.get("s1")?.dayProgressTodayOnly).toBe(true);
    expect(f.engine.calls[0]![0]).toMatchObject({ op: Op.UPDATE, entity: EntityKind.USER_SETTINGS, id: "s1" });
    expect(f.engine.calls[0]![0]!.mask?.paths).toEqual(["day_progress_today_only"]);
    expect(f.cmds.canUndo).toBe(false);
    expect(f.cmds.run("calendar.dayProgressDays", { todayOnly: false })).toBe("ran");
    expect(f.engine.settings.get("s1")?.dayProgressTodayOnly).toBe(false);
  });

  it("is unavailable without a settings row or while the rings are hidden", () => {
    expect(setup().cmds.available("calendar.dayProgressDays", { todayOnly: true })).toBe(false);
    const f = setup({ settings: [row()] });
    f.ctx.calendar.toggleDayProgress();
    expect(f.cmds.available("calendar.dayProgressDays", { todayOnly: true })).toBe(false);
  });
});

describe("sidebar.toggleCompleted", () => {
  const row = (over: Partial<UserSettings> = {}) => settings("s1", USER, { weekStart: 0, ...over });

  it("flips the synced preference, its title follows, one masked UPDATE, not undoable", () => {
    const f = setup({ settings: [row()] });
    expect(f.cmds.title("sidebar.toggleCompleted")).toBe("Hide completed tasks");
    expect(f.cmds.run("sidebar.toggleCompleted")).toBe("ran");
    expect(f.engine.settings.get("s1")?.hideCompleted).toBe(true);
    expect(f.engine.calls[0]![0]).toMatchObject({ op: Op.UPDATE, entity: EntityKind.USER_SETTINGS, id: "s1" });
    expect(f.engine.calls[0]![0]!.mask?.paths).toEqual(["hide_completed"]);
    expect(f.cmds.title("sidebar.toggleCompleted")).toBe("Show completed tasks");
    expect(f.cmds.canUndo).toBe(false);
    expect(f.cmds.run("sidebar.toggleCompleted")).toBe("ran");
    expect(f.engine.settings.get("s1")?.hideCompleted).toBe(false);
    expect(f.engine.calls).toHaveLength(2);
  });

  it("is unavailable without a settings row and outside the lists panel", () => {
    const none = setup();
    expect(none.cmds.available("sidebar.toggleCompleted")).toBe(false);
    expect(none.cmds.run("sidebar.toggleCompleted")).toBe("unavailable");
    const f = setup({ settings: [row()] });
    expect(f.cmds.available("sidebar.toggleCompleted")).toBe(true);
    f.ctx.ui.showPanel("backlog");
    expect(f.cmds.available("sidebar.toggleCompleted")).toBe(false);
  });
});

describe("sidebar.toggleCompletedSubtasks and placing among closed subtasks (owner 2026-11-24)", () => {
  const row = (over: Partial<UserSettings> = {}) => settings("s1", USER, { weekStart: 0, ...over });
  const done = { status: TaskStatus.DONE };

  it("flips the synced preference, its title follows, one masked UPDATE, not undoable", () => {
    const f = setup({ settings: [row()] });
    expect(f.cmds.title("sidebar.toggleCompletedSubtasks")).toBe("Hide completed subtasks");
    expect(f.cmds.run("sidebar.toggleCompletedSubtasks")).toBe("ran");
    expect(f.engine.settings.get("s1")?.hideCompletedSubtasks).toBe(true);
    expect(f.engine.calls[0]![0]!.mask?.paths).toEqual(["hide_completed_subtasks"]);
    expect(f.cmds.title("sidebar.toggleCompletedSubtasks")).toBe("Show completed subtasks");
    expect(f.cmds.canUndo).toBe(false);
    expect(setup().cmds.available("sidebar.toggleCompletedSubtasks")).toBe(false);
  });

  // p > o1, d1 (done), o2: the sidebar shows all three, so a position counts the closed one.
  const tree = (over: Partial<UserSettings> = {}) =>
    setup({ settings: [row(over)], tasks: [top("p", "a"), sub("o1", "p", "a"), sub("d1", "p", "b", done), sub("o2", "p", "c"), top("x", "b")] });

  it("task.move's index under a parent counts the closed subtasks shown: before or after one", () => {
    const f = tree();
    expect(f.cmds.run("task.move", { id: "x", listId: INBOX, parentId: "p", index: 1 })).toBe("ran");
    expect(childIds(f, "p")).toEqual(["o1", "x", "d1", "o2"]);
    const g = tree();
    expect(g.cmds.run("task.move", { id: "x", listId: INBOX, parentId: "p", index: 2 })).toBe("ran");
    expect(childIds(g, "p")).toEqual(["o1", "d1", "x", "o2"]);
  });

  it("a closed subtask moves among its siblings like an open one", () => {
    const f = tree();
    expect(f.cmds.run("task.move", { id: "d1", listId: INBOX, parentId: "p", index: 0 })).toBe("ran");
    expect(childIds(f, "p")).toEqual(["d1", "o1", "o2"]);
    expect(f.engine.tasks.get("d1")!.status).toBe(TaskStatus.DONE);
  });

  it("Move up / down step over a closed subtask that is shown, not over a hidden one", () => {
    const f = tree();
    expect(f.cmds.run("task.moveUp", { id: "o2" })).toBe("ran");
    expect(childIds(f, "p")).toEqual(["o1", "o2", "d1"]);
    const g = tree({ hideCompletedSubtasks: true });
    expect(g.cmds.run("task.moveUp", { id: "o2" })).toBe("ran");
    expect(childIds(g, "p")).toEqual(["o2", "o1", "d1"]);
  });

  it("the list's top level still counts open tasks only", () => {
    const f = setup({ settings: [row()], tasks: [top("a", "a"), top("d", "b", done), top("b", "c"), top("x", "d")] });
    expect(f.cmds.run("task.move", { id: "x", listId: INBOX, parentId: null, index: 1 })).toBe("ran");
    expect(taskIds(f, INBOX)).toEqual(["a", "d", "x", "b"]);
  });

  // The task editor's subtask list (owner 2026-11-24): its rows are every live child, so it places by `before`.
  it("task.move {before} lands right before that sibling, index not read; null is the end", () => {
    const f = tree();
    expect(f.cmds.run("task.move", { id: "o2", listId: INBOX, parentId: "p", index: 99, before: "d1" })).toBe("ran");
    expect(childIds(f, "p")).toEqual(["o1", "o2", "d1"]);
    expect(f.cmds.run("task.move", { id: "o1", listId: INBOX, parentId: "p", index: 0, before: null })).toBe("ran");
    expect(childIds(f, "p")).toEqual(["o2", "d1", "o1"]);
    expect(f.cmds.run("task.move", { id: "d1", listId: INBOX, parentId: "p", index: 0, before: "o2" })).toBe("ran");
    expect(childIds(f, "p")).toEqual(["d1", "o2", "o1"]);
    expect(f.engine.tasks.get("d1")!.status).toBe(TaskStatus.DONE);
  });

  it("task.move {before} does not depend on what the sidebar hides: closed subtasks hidden, a scheduled one hidden", () => {
    const f = setup({
      settings: [row({ hideCompletedSubtasks: true })],
      tasks: [top("p", "a"), sub("o1", "p", "a"), sub("d1", "p", "b", done), sub("s", "p", "c", scheduleFields({ kind: "allDay", start: "2026-11-20", end: "2026-11-20" })), sub("o2", "p", "d")],
    });
    expect(f.ctx.view.hideScheduled).toBe(true);
    expect(f.cmds.run("task.move", { id: "o2", listId: INBOX, parentId: "p", index: 0, before: "s" })).toBe("ran");
    expect(childIds(f, "p")).toEqual(["o1", "d1", "o2", "s"]);
    expect(f.cmds.run("task.move", { id: "o1", listId: INBOX, parentId: "p", index: 0, before: "s" })).toBe("ran");
    expect(childIds(f, "p")).toEqual(["d1", "o2", "o1", "s"]);
  });

  it("task.move {before} already in place writes nothing; a before that is no live sibling there, or the moved task, is unavailable", () => {
    const f = tree();
    expect(f.cmds.run("task.move", { id: "o1", listId: INBOX, parentId: "p", index: 0, before: "d1" })).toBe("unavailable");
    expect(f.cmds.available("task.move", { id: "o1", listId: INBOX, parentId: "p", index: 0, before: "o1" })).toBe(false);
    expect(f.cmds.available("task.move", { id: "o1", listId: INBOX, parentId: "p", index: 0, before: "x" })).toBe(false); // top level, not under p
    expect(f.cmds.available("task.move", { id: "o1", listId: INBOX, parentId: "p", index: 0, before: "nope" })).toBe(false);
    expect(f.cmds.available("task.move", { id: "o1", listId: INBOX, parentId: "p", index: -1, before: "o2" })).toBe(true); // the index is not read
    expect(f.engine.calls).toHaveLength(0);
  });

  it("task.duplicate's task-move index counts the closed subtasks shown, as task.move's; hidden, it does not", async () => {
    await loadDuplicate();
    const ran = async (r: ReturnType<Fakes["cmds"]["run"]>) => (typeof r === "string" ? r : (await r).ok ? "ran" : "unavailable");
    const named = (f: Fakes) => childIds(f, "p").map((id) => (["o1", "d1", "o2"].includes(id) ? id : "copy"));
    const to = (index: number) => ({ kind: "task-move", listId: INBOX, parentTaskId: "p", index }) as const;
    // Shown: index 2 is after o1 and d1, before o2 — where a move to index 2 lands.
    const f = tree();
    expect(await ran(f.cmds.run("task.duplicate", { items: [{ id: "x" }], to: to(2) }))).toBe("ran");
    expect(named(f)).toEqual(["o1", "d1", "copy", "o2"]);
    const m = tree();
    expect(m.cmds.run("task.move", { id: "x", listId: INBOX, parentId: "p", index: 2 })).toBe("ran");
    expect(childIds(m, "p").map((id) => (id === "x" ? "copy" : id))).toEqual(named(f));
    // Hidden ("hide completed subtasks"): d1 has no row, so index 1 is before o2.
    const g = tree({ hideCompletedSubtasks: true });
    expect(await ran(g.cmds.run("task.duplicate", { items: [{ id: "x" }], to: to(1) }))).toBe("ran");
    expect(named(g)).toEqual(["o1", "d1", "copy", "o2"]);
  });

  it("task.duplicate to a task-move {before} puts the copy right before it, the original counted (it may be the before)", async () => {
    await loadDuplicate();
    const ran = async (r: ReturnType<Fakes["cmds"]["run"]>) => (typeof r === "string" ? r : (await r).ok ? "ran" : "unavailable");
    const f = tree();
    expect(await ran(f.cmds.run("task.duplicate", { items: [{ id: "o2" }], to: { kind: "task-move", listId: INBOX, parentTaskId: "p", index: 99, before: "d1" } }))).toBe("ran");
    expect(childIds(f, "p").map((id) => (["o1", "d1", "o2"].includes(id) ? id : "copy"))).toEqual(["o1", "copy", "d1", "o2"]);
    const g = tree();
    expect(await ran(g.cmds.run("task.duplicate", { items: [{ id: "o2" }], to: { kind: "task-move", listId: INBOX, parentTaskId: "p", index: 0, before: "o2" } }))).toBe("ran");
    expect(childIds(g, "p").map((id) => (["o1", "d1", "o2"].includes(id) ? id : "copy"))).toEqual(["o1", "d1", "copy", "o2"]);
    expect(g.cmds.available("task.duplicate", { items: [{ id: "o2" }], to: { kind: "task-move", listId: INBOX, parentTaskId: "p", index: 0, before: "x" } })).toBe(false);
  });
});

describe("sidebar.toggleNotes (notes 2026-11-21)", () => {
  const row = (over: Partial<UserSettings> = {}) => settings("s1", USER, { weekStart: 0, ...over });

  it("flips the synced preference in either panel, its title follows, one masked UPDATE, not undoable", () => {
    const f = setup({ settings: [row()] });
    expect(f.cmds.title("sidebar.toggleNotes")).toBe("Hide notes");
    expect(f.cmds.run("sidebar.toggleNotes")).toBe("ran");
    expect(f.engine.settings.get("s1")?.hideNotes).toBe(true);
    expect(f.engine.calls[0]![0]!.mask?.paths).toEqual(["hide_notes"]);
    expect(f.cmds.title("sidebar.toggleNotes")).toBe("Show notes");
    expect(f.cmds.canUndo).toBe(false);
    f.ctx.ui.showPanel("backlog");
    expect(f.cmds.run("sidebar.toggleNotes")).toBe("ran");
    expect(f.engine.settings.get("s1")?.hideNotes).toBe(false);
    expect(setup().cmds.available("sidebar.toggleNotes")).toBe(false);
  });

  it("task.move's index counts no hidden note: a drop between two shown rows lands before the lower one", () => {
    const note = { status: TaskStatus.NOTE };
    // a, N (a note, hidden), b, c in that order.
    const f = setup({ settings: [row({ hideNotes: true })], tasks: [top("a", "a"), top("n", "b", note), top("b", "c"), top("c", "d")] });
    expect(f.cmds.run("task.move", { id: "c", listId: INBOX, parentId: null, index: 1 })).toBe("ran");
    expect(taskIds(f, INBOX)).toEqual(["a", "n", "c", "b"]);
    const g = setup({ settings: [row()], tasks: [top("a", "a"), top("n", "b", note), top("b", "c"), top("c", "d")] });
    g.cmds.run("task.move", { id: "c", listId: INBOX, parentId: null, index: 1 });
    expect(taskIds(g, INBOX)).toEqual(["a", "c", "n", "b"]);
  });
});

describe("the sidebar's hidden scheduled tasks and the order commands", () => {
  const dated = { scheduleKind: ScheduleKind.ALL_DAY, startDate: "2026-11-16", endDate: "2026-11-16" };
  // a, H (scheduled, hidden), b, c in that order.
  const withHidden = () => setup({ tasks: [top("a", "a"), top("h", "b", dated), top("b", "c"), top("c", "d")] });

  it("task.move's index counts the siblings the sidebar shows: a drop between two shown rows lands before the lower one", () => {
    const f = withHidden();
    // Shown rows without c: a, b. Index 1 = before b (after the hidden H), not before H.
    expect(f.cmds.run("task.move", { id: "c", listId: INBOX, parentId: null, index: 1 })).toBe("ran");
    expect(taskIds(f, INBOX)).toEqual(["a", "h", "c", "b"]);
    // Index 0 = before a; the end = after everything.
    f.cmds.run("task.move", { id: "b", listId: INBOX, parentId: null, index: 0 });
    expect(taskIds(f, INBOX)).toEqual(["b", "a", "h", "c"]);
    f.cmds.run("task.move", { id: "b", listId: INBOX, parentId: null, index: 2 });
    expect(taskIds(f, INBOX)).toEqual(["a", "h", "c", "b"]);
  });

  it("with the filter off the index counts every open sibling again", () => {
    const f = withHidden();
    f.ctx.view.setHideScheduled(false);
    f.cmds.run("task.move", { id: "c", listId: INBOX, parentId: null, index: 1 });
    expect(taskIds(f, INBOX)).toEqual(["a", "c", "h", "b"]);
  });

  it("Move up / down step over a hidden sibling to the neighbour the user sees", () => {
    const f = withHidden();
    expect(f.cmds.run("task.moveUp", { id: "b" })).toBe("ran");
    expect(taskIds(f, INBOX)).toEqual(["b", "a", "h", "c"]); // one shown step: before a (H stays where it is)
    const g = withHidden();
    expect(g.cmds.run("task.moveDown", { id: "a" })).toBe("ran");
    expect(taskIds(g, INBOX)).toEqual(["h", "b", "a", "c"]); // after b, the next shown one
  });

  it("a scheduled task kept by an unscheduled subtask is a shown sibling; a hidden task acted on from the calendar still moves", () => {
    const f = setup({ tasks: [top("a", "a"), top("p", "b", dated), sub("s", "p", "a"), top("c", "c")] });
    f.cmds.run("task.moveUp", { id: "c" });
    expect(liveTopLevelIds(f)).toEqual(["a", "c", "p"]); // p is shown (its subtask s is not), c passes it
    const g = withHidden();
    // H itself (selected on the calendar) moves relative to the shown rows: down past b.
    expect(g.cmds.run("task.moveDown", { id: "h" })).toBe("ran");
    expect(taskIds(g, INBOX)).toEqual(["a", "b", "h", "c"]);
  });

  it("task.indent keeps nesting under the previous open sibling, shown or not: the editor's subtask list shows every sibling, and the nested task then keeps the parent visible", () => {
    const f = setup({ tasks: [top("a", "a"), top("h", "b", dated), top("b", "c")] });
    expect(f.cmds.run("task.indent", { id: "b" })).toBe("ran");
    expect(f.engine.tasks.get("b")!.parentTaskId).toBe("h");
    expect(hiddenInSidebar(f.engine, f.engine.tasks.get("h")!)).toBe(false); // the parent is shown now, with b under it
  });

  it("task.startRename on a task the sidebar hides opens the compact editor with its title focused instead of a sidebar row", () => {
    const f = setup({ tasks: [top("a", "a"), top("h", "b", dated)] });
    expect(f.cmds.run("task.startRename", { id: "h" })).toBe("ran");
    // `focus: "title"`: an open of a titled task moves no focus otherwise (2026-11-18); the calendar's task menu, 2026-11-22.
    expect(f.ctx.ui.openEditor).toHaveBeenCalledWith({ id: "h", mode: "compact", focus: "title" });
    expect(f.ctx.ui.focus).not.toHaveBeenCalled();
    expect(f.cmds.run("task.startRename", { id: "a" })).toBe("ran");
    expect(f.ctx.ui.focus).toHaveBeenCalledWith({ kind: "taskTitle", id: "a" });
  });

  it("task.indent on a task selected in the sidebar nests it under the previous shown sibling, skipping a hidden one", () => {
    const f = setup({ tasks: [top("a", "a"), top("h", "b", dated), top("b", "c")] });
    f.ctx.ui.setSelection({ id: "b", surface: "sidebar", key: "t:b" });
    expect(f.cmds.run("task.indent", { id: "b" })).toBe("ran");
    expect(f.engine.tasks.get("b")!.parentTaskId).toBe("a");
  });
});

describe("sidebar.toggleDone", () => {
  it("opens and closes the Completed section, its title follows, nothing is written or undoable", () => {
    const f = setup();
    expect(f.cmds.title("sidebar.toggleDone", { listId: "x" })).toBe("Show completed");
    expect(f.cmds.run("sidebar.toggleDone", { listId: "x" })).toBe("ran");
    expect(f.ctx.view.isDoneOpen("x")).toBe(true);
    expect(f.cmds.title("sidebar.toggleDone", { listId: "x" })).toBe("Hide completed");
    f.cmds.run("sidebar.toggleDone", { listId: "x" });
    expect(f.ctx.view.isDoneOpen("x")).toBe(false);
    expect(f.engine.calls).toHaveLength(0);
    expect(f.cmds.canUndo).toBe(false);
  });
});

describe("sidebar.toggleHidden / sidebar.setWidth", () => {
  const key = (f: Fakes, k: string, over: Partial<KeyEventLike> = {}) => {
    const preventDefault = vi.fn();
    const handled = f.cmds.handleKey({ key: k, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, target: null, preventDefault, ...over });
    return { handled, prevented: preventDefault.mock.calls.length > 0 };
  };

  it("toggleHidden flips the panel, its title follows, nothing is written or undoable", () => {
    const f = setup();
    expect(f.cmds.title("sidebar.toggleHidden")).toBe("Hide sidebar");
    expect(f.cmds.run("sidebar.toggleHidden")).toBe("ran");
    expect(f.ctx.view.hidden).toBe(true);
    expect(f.cmds.title("sidebar.toggleHidden")).toBe("Show sidebar");
    expect(f.cmds.run("sidebar.toggleHidden")).toBe("ran");
    expect(f.ctx.view.hidden).toBe(false);
    expect(f.engine.calls).toHaveLength(0);
    expect(f.cmds.canUndo).toBe(false);
  });

  it("toggleHidden is on `]`, and only on the home route; on a phone it opens and closes the lists under the calendar, and is off over the whole lists", () => {
    const f = setup();
    expect(f.cmds.meta("sidebar.toggleHidden").shortcut).toBe("]");
    expect(key(f, "]").handled).toBe(true);
    expect(f.ctx.view.hidden).toBe(true);
    expect(key(f, "]").handled).toBe(true);
    expect(f.ctx.view.hidden).toBe(false);
    f.ctx.ui.layout.mockReturnValue({ narrow: true, pane: "lists" });
    expect(f.cmds.available("sidebar.toggleHidden")).toBe(false);
    expect(key(f, "]").handled).toBe(false);
    f.ctx.ui.layout.mockReturnValue({ narrow: true, pane: "calendar", sheet: false });
    expect(f.cmds.title("sidebar.toggleHidden")).toBe("Open the lists under the calendar");
    expect(key(f, "]").handled).toBe(true);
    expect(f.ctx.ui.showSheet).toHaveBeenLastCalledWith(true);
    f.ctx.ui.layout.mockReturnValue({ narrow: true, pane: "calendar", sheet: true });
    expect(f.cmds.title("sidebar.toggleHidden")).toBe("Close the lists");
    expect(f.cmds.run("sidebar.toggleHidden")).toBe("ran");
    expect(f.ctx.ui.showSheet).toHaveBeenLastCalledWith(false);
    expect(f.ctx.view.hidden).toBe(false); // the wide panel's flag is its own
    f.ctx.ui.layout.mockReturnValue({ narrow: false, pane: "lists" });
    f.ctx.ui.route.mockReturnValue({ name: "settings" });
    expect(f.cmds.available("sidebar.toggleHidden")).toBe(false);
    // A text field keeps the key.
    f.ctx.ui.route.mockReturnValue({ name: "home" });
    expect(key(f, "]", { target: { tagName: "INPUT", type: "text" } }).handled).toBe(false);
    expect(f.ctx.view.hidden).toBe(false);
  });

  const rows = (f: Fakes, id: CommandId) => {
    const c = f.cmds as unknown as { available(id: CommandId, a: unknown): boolean; title(id: CommandId, a: unknown): string };
    return (f.cmds.variants(id) ?? []).filter((a) => c.available(id, a)).map((a) => c.title(id, a));
  };

  it("setWidth sets the width clamped to 240-560 and is no undo step", () => {
    const f = setup();
    expect(f.cmds.run("sidebar.setWidth", { px: 400 })).toBe("ran");
    expect(f.ctx.view.width).toBe(400);
    f.cmds.run("sidebar.setWidth", { px: 9999 });
    expect(f.ctx.view.width).toBe(560);
    f.cmds.run("sidebar.setWidth", { px: 5 });
    expect(f.ctx.view.width).toBe(240);
    expect(f.engine.calls).toHaveLength(0);
    expect(f.cmds.canUndo).toBe(false);
  });

  it("setWidth refuses the width the panel has, a hidden panel, a narrow screen and no arguments", () => {
    const f = setup();
    expect(f.cmds.available("sidebar.setWidth", { px: 320 })).toBe(false);
    expect(f.cmds.run("sidebar.setWidth", { px: 320 })).toBe("unavailable");
    expect(f.cmds.available("sidebar.setWidth", { px: 321 })).toBe(true);
    f.ctx.view.hidden = true;
    expect(f.cmds.available("sidebar.setWidth", { px: 400 })).toBe(false);
    f.ctx.view.hidden = false;
    f.ctx.ui.layout.mockReturnValue({ narrow: true, pane: "lists" });
    expect(f.cmds.available("sidebar.setWidth", { px: 400 })).toBe(false);
    const loose = f.cmds as unknown as { available(id: CommandId, a?: unknown): boolean };
    expect(loose.available("sidebar.setWidth")).toBe(false);
  });

  it("the palette offers one row, the reset, only while the width differs from the default", () => {
    const f = setup();
    expect(f.cmds.variants("sidebar.setWidth")).toEqual([{ px: 320 }]);
    expect(f.cmds.title("sidebar.setWidth", { px: 320 })).toBe("Reset sidebar width");
    expect(f.cmds.title("sidebar.setWidth", { px: 400 })).toBe("Set sidebar width");
    expect(rows(f, "sidebar.setWidth")).toEqual([]);
    f.ctx.view.setWidth(450);
    expect(rows(f, "sidebar.setWidth")).toEqual(["Reset sidebar width"]);
    f.cmds.run("sidebar.setWidth", { px: 320 });
    expect(f.ctx.view.width).toBe(320);
  });

  it("g b / g t over a hidden sidebar open the panel instead of closing the one 'in view' (the app shows the sidebar when it focuses)", () => {
    const f = setup();
    f.ctx.ui.shown = "backlog";
    f.ctx.view.hidden = true;
    expect(f.cmds.title("nav.backlog")).toBe("Go to backlog");
    f.cmds.run("nav.backlog");
    expect(f.ctx.ui.showPanel).toHaveBeenLastCalledWith("backlog");
    expect(f.ctx.ui.focus).toHaveBeenLastCalledWith({ kind: "panel" });
    f.ctx.view.hidden = false;
    expect(f.cmds.title("nav.backlog")).toBe("Close backlog");
    // A narrow screen ignores the flag: its Lists pane is the panel in view.
    f.ctx.view.hidden = true;
    f.ctx.ui.layout.mockReturnValue({ narrow: true, pane: "lists" });
    expect(f.cmds.title("nav.backlog")).toBe("Close backlog");
  });
});

describe("list commands", () => {
  it("list.new expands the parent and focuses the inline input", () => {
    const f = setup({ lists: [cl("w", "a")] });
    f.ctx.view.toggleCollapsed("w");
    expect(f.cmds.title("list.new", {})).toBe("New list");
    expect(f.cmds.title("list.new", { parentId: "w" })).toBe("New sublist");
    expect(f.cmds.run("list.new", { parentId: "w" })).toBe("ran");
    expect(f.ctx.view.isCollapsed("w")).toBe(false);
    expect(f.ctx.ui.focus).toHaveBeenLastCalledWith({ kind: "newList", parentId: "w" });
    f.cmds.run("list.new", {});
    expect(f.ctx.ui.focus).toHaveBeenLastCalledWith({ kind: "newList", parentId: null });
    expect(f.engine.calls).toHaveLength(0);
  });

  it("list.new is unavailable under the Inbox, a missing, trashed or depth-10 list, and off home", () => {
    const f = setup({ lists: [...chain(10), cl("gone", "b", { deletedAt: ts(5) })] });
    expect(f.cmds.available("list.new", { parentId: INBOX })).toBe(false);
    expect(f.cmds.available("list.new", { parentId: "nope" })).toBe(false);
    expect(f.cmds.available("list.new", { parentId: "gone" })).toBe(false);
    expect(f.cmds.available("list.new", { parentId: "d10" })).toBe(false);
    expect(f.cmds.available("list.new", { parentId: "d9" })).toBe(true);
    f.ctx.ui.route.mockReturnValue({ name: "settings" });
    expect(f.cmds.available("list.new", {})).toBe(false);
  });

  it("list.create appends after the parent's whole index and takes the next hue", () => {
    const f = setup({
      lists: [cl("w", "a", { color: "blue", createdAt: ts(1) }), cl("trashed", "b", { color: "red", createdAt: ts(0), deletedAt: ts(9) })],
    });
    expect(f.cmds.run("list.create", { name: "  Home\u0000 " })).toBe("ran");
    const [m] = f.engine.calls[0]!;
    expect(m).toMatchObject({ op: Op.CREATE, entity: EntityKind.LIST });
    expect(m!.mask?.paths).toEqual(["name", "parent_id", "color", "emoji", "sort_key", "kind"]);
    const created = f.engine.lists.get(m!.id)!;
    expect(created).toMatchObject({ name: "Home", parentId: "", kind: ListKind.CUSTOM, color: "green" });
    expect(created.sortKey > "b").toBe(true); // after the trashed last row too
    expect(f.engine.calls).toHaveLength(1);
  });

  it("list.create under a parent appends to that parent's lists", () => {
    const f = setup({ lists: [cl("w", "a"), cl("c1", "m", { parentId: "w" })] });
    f.cmds.run("list.create", { name: "Sub", parentId: "w" });
    const created = f.engine.lists.get(f.engine.calls[0]![0]!.id)!;
    expect(created.parentId).toBe("w");
    expect(created.sortKey > "m").toBe(true);
  });

  it("list.create is unavailable for an empty or over-long name and a depth-10 or Inbox parent", () => {
    const f = setup({ lists: chain(10) });
    expect(f.cmds.available("list.create", { name: " \u0000 " })).toBe(false);
    expect(f.cmds.available("list.create", { name: "x".repeat(201) })).toBe(false);
    expect(f.cmds.available("list.create", { name: "x".repeat(200) })).toBe(true);
    expect(f.cmds.available("list.create", { name: "😀".repeat(200) })).toBe(true);
    expect(f.cmds.available("list.create", { name: "x", parentId: "d10" })).toBe(false);
    expect(f.cmds.available("list.create", { name: "x", parentId: "d9" })).toBe(true);
    expect(f.cmds.available("list.create", { name: "x", parentId: INBOX })).toBe(false);
    expect(f.cmds.run("list.create", { name: "", parentId: "d1" })).toBe("unavailable");
    expect(f.engine.calls).toHaveLength(0);
  });

  it("list.startRename focuses the name; the Inbox cannot be renamed", () => {
    const f = setup({ lists: [cl("w", "a")] });
    expect(f.cmds.title("list.startRename", { id: "w" })).toBe("Rename");
    expect(f.cmds.available("list.startRename", { id: INBOX })).toBe(false);
    expect(f.cmds.available("list.startRename", { id: "nope" })).toBe(false);
    f.cmds.run("list.startRename", { id: "w" });
    expect(f.ctx.ui.focus).toHaveBeenCalledWith({ kind: "listName", id: "w" });
  });

  it("list.rename writes the cleaned name; blank, same, over-long and Inbox are unavailable", () => {
    const f = setup({ lists: [cl("w", "a", { name: "Work" })] });
    expect(f.cmds.available("list.rename", { id: "w", name: "Work" })).toBe(false);
    expect(f.cmds.available("list.rename", { id: "w", name: " " })).toBe(false);
    expect(f.cmds.available("list.rename", { id: "w", name: "x".repeat(201) })).toBe(false);
    expect(f.cmds.available("list.rename", { id: INBOX, name: "Mine" })).toBe(false);
    expect(f.cmds.run("list.rename", { id: "w", name: " Job " })).toBe("ran");
    expect(f.engine.calls[0]![0]!.mask?.paths).toEqual(["name"]);
    expect(f.engine.lists.get("w")!.name).toBe("Job");
    f.cmds.undo();
    expect(f.engine.lists.get("w")!.name).toBe("Work");
  });

  it("list.setColor is titled by the hue and is allowed on the Inbox", () => {
    const f = setup({ lists: [cl("w", "a", { color: "blue" })] });
    expect(f.cmds.title("list.setColor", { id: "w", color: "purple" })).toBe("Purple");
    // R1: the current hue stays available (the Colour menu shows all eight); running it does nothing.
    expect(f.cmds.available("list.setColor", { id: "w", color: "blue" })).toBe(true);
    expect(f.cmds.run("list.setColor", { id: "w", color: "blue" })).toBe("unavailable");
    expect(f.engine.calls).toHaveLength(0);
    expect(f.cmds.available("list.setColor", { id: "nope", color: "red" })).toBe(false);
    expect(f.cmds.run("list.setColor", { id: "w", color: "purple" })).toBe("ran");
    expect(f.engine.calls[0]![0]!.mask?.paths).toEqual(["color"]);
    expect(f.engine.lists.get("w")!.color).toBe("purple");
    expect(f.cmds.run("list.setColor", { id: INBOX, color: "red" })).toBe("ran");
    expect(f.engine.lists.get(INBOX)!.color).toBe("red");
  });

  it("list.move reorders at the top level: index 0 is the first custom list", () => {
    const f = setup({ lists: [cl("a", "a"), cl("b", "b"), cl("c", "c")] });
    expect(f.cmds.run("list.move", { id: "c", parentId: null, index: 0 })).toBe("ran");
    expect(f.engine.calls[0]).toHaveLength(1);
    expect(f.engine.calls[0]![0]!.mask?.paths).toEqual(["sort_key"]);
    expect(liveIds(f, "")).toEqual(["c", "a", "b"]);
    // Never before the Inbox (key "A"): index 0 is the first custom list, not the first row.
    expect(f.engine.lists.get("c")!.sortKey > "A").toBe(true);
    f.cmds.run("list.move", { id: "c", parentId: null, index: 1 }); // between a and b
    expect(liveIds(f, "")).toEqual(["a", "c", "b"]);
    f.cmds.undo();
    expect(liveIds(f, "")).toEqual(["c", "a", "b"]);
  });

  it("list.move to where the list already is writes nothing", () => {
    const f = setup({ lists: [cl("a", "a"), cl("b", "b"), cl("c", "c"), cl("k1", "a", { parentId: "a" })] });
    expect(f.cmds.run("list.move", { id: "b", parentId: null, index: 1 })).toBe("unavailable"); // between a and c
    expect(f.cmds.run("list.move", { id: "c", parentId: null, index: Number.MAX_SAFE_INTEGER })).toBe("unavailable");
    expect(f.cmds.run("list.move", { id: "a", parentId: null, index: 0 })).toBe("unavailable");
    expect(f.cmds.run("list.move", { id: "k1", parentId: "a", index: 0 })).toBe("unavailable");
    expect(f.engine.calls).toHaveLength(0);
    expect(f.cmds.canUndo).toBe(false);
    expect(f.cmds.run("list.move", { id: "a", parentId: null, index: 1 })).toBe("ran");
  });

  it("list.move re-parents and accepts any index at or past the end (END_INDEX appends)", () => {
    const f = setup({ lists: [cl("a", "a"), cl("b", "b"), cl("k1", "a", { parentId: "a" })] });
    expect(f.cmds.run("list.move", { id: "b", parentId: "a", index: Number.MAX_SAFE_INTEGER })).toBe("ran");
    expect(f.engine.calls[0]![0]!.mask?.paths).toEqual(["parent_id", "sort_key"]);
    expect(f.engine.lists.get("b")!.parentId).toBe("a");
    expect(liveIds(f, "a")).toEqual(["k1", "b"]);
    f.cmds.run("list.move", { id: "b", parentId: "a", index: 99 });
    expect(liveIds(f, "a")).toEqual(["k1", "b"]);
    f.cmds.undo();
    f.cmds.undo();
    expect(f.engine.lists.get("b")!.parentId).toBe("");
  });

  it("list.move is unavailable for the Inbox, a cycle, a depth overflow, a negative index or a trashed list", () => {
    const f = setup({ lists: [cl("a", "a"), cl("b", "b", { parentId: "a" }), cl("gone", "z", { deletedAt: ts(5) })] });
    expect(f.cmds.available("list.move", { id: INBOX, parentId: null, index: 0 })).toBe(false);
    expect(f.cmds.available("list.move", { id: "a", parentId: "b", index: 0 })).toBe(false);
    expect(f.cmds.available("list.move", { id: "a", parentId: "a", index: 0 })).toBe(false);
    expect(f.cmds.available("list.move", { id: "b", parentId: INBOX, index: 0 })).toBe(false);
    expect(f.cmds.available("list.move", { id: "b", parentId: null, index: -1 })).toBe(false);
    expect(f.cmds.available("list.move", { id: "gone", parentId: null, index: 0 })).toBe(false);
    const deep = setup({ lists: [...chain(10), cl("x", "x")] });
    expect(deep.cmds.available("list.move", { id: "x", parentId: "d10", index: 0 })).toBe(false);
    expect(deep.cmds.available("list.move", { id: "x", parentId: "d9", index: 0 })).toBe(true);
  });

  it("list.move that rebalances writes the item and the changed siblings in one step; one undo restores every key", () => {
    // Equal keys (two devices appended concurrently): no key fits between them.
    const f = setup({ lists: [cl("x", "a"), cl("y", "a"), cl("z", "b")] });
    const before = new Map([...f.engine.lists].map(([id, l]) => [id, l.sortKey]));
    expect(f.cmds.run("list.move", { id: "z", parentId: null, index: 1 })).toBe("ran");
    expect(f.engine.calls).toHaveLength(1);
    const step = f.engine.calls[0]!;
    expect(step.length).toBeGreaterThan(1);
    for (const m of step) expect(m.mask?.paths).toEqual(["sort_key"]);
    expect(new Set(step.map((m) => m.id)).size).toBe(step.length);
    expect(step.map((m) => m.id)).not.toContain(INBOX);
    expect(liveIds(f, "")).toEqual(["x", "z", "y"]);
    expect(f.cmds.canUndo).toBe(true);
    f.cmds.undo();
    expect(f.engine.calls).toHaveLength(2);
    for (const id of ["x", "y", "z"]) expect(f.engine.lists.get(id)!.sortKey).toBe(before.get(id));
    expect(f.cmds.canUndo).toBe(false);
  });

  it("list.pickParent: the picker's disabled targets mirror canMoveList; the choice moves to the end", async () => {
    const f = setup({ lists: [cl("a", "a"), cl("b", "b"), cl("k", "a", { parentId: "a" })] });
    f.ctx.ui.pickList.mockResolvedValue("b");
    expect(f.cmds.title("list.pickParent", { id: "a" })).toBe("Move list to…");
    expect(f.cmds.available("list.pickParent", { id: INBOX })).toBe(false);
    expect(await done(f.cmds.run("list.pickParent", { id: "a" }))).toEqual({ ok: true });
    const opts = f.ctx.ui.pickList.mock.calls[0]![0];
    expect(opts).toMatchObject({ title: "Move list to…", allowTop: true, current: null }); // a is top-level
    expect(opts.disabled!("a")).toBe(true);
    expect(opts.disabled!("k")).toBe(true); // its own descendant
    expect(opts.disabled!(INBOX)).toBe(true);
    expect(opts.disabled!("b")).toBe(false);
    expect(f.engine.lists.get("a")!.parentId).toBe("b");
    expect(f.engine.calls).toHaveLength(1);
    f.cmds.undo();
    expect(f.engine.lists.get("a")!.parentId).toBe("");
  });

  it("list.pickParent: null moves to the top level, cancel writes nothing", async () => {
    const f = setup({ lists: [cl("a", "a"), cl("k", "a", { parentId: "a" })] });
    f.ctx.ui.pickList.mockResolvedValueOnce(undefined);
    expect(await done(f.cmds.run("list.pickParent", { id: "k" }))).toEqual({ ok: false, error: "cancelled" });
    expect(f.ctx.ui.pickList.mock.calls[0]![0].current).toBe("a"); // its parent is marked
    expect(f.engine.calls).toHaveLength(0);
    f.ctx.ui.pickList.mockResolvedValueOnce(null);
    expect(await done(f.cmds.run("list.pickParent", { id: "k" }))).toEqual({ ok: true });
    expect(f.engine.lists.get("k")!.parentId).toBe("");
    expect(liveIds(f, "")).toEqual(["a", "k"]);
  });

  it("list.pickParent: a target trashed before the picker resolves is unavailable and writes nothing", async () => {
    const f = setup({ lists: [cl("a", "a"), cl("b", "b")] });
    let pick!: (id: string) => void;
    f.ctx.ui.pickList.mockReturnValue(new Promise<string>((r) => (pick = r)));
    const r = f.cmds.run("list.pickParent", { id: "a" });
    f.engine.lists.set("b", cl("b", "b", { deletedAt: ts(5) }));
    pick("b");
    expect(await done(r)).toEqual({ ok: false, error: "cancelled" });
    expect(f.engine.calls).toHaveLength(0);
    expect(f.cmds.canUndo).toBe(false);
  });

  it("list.delete with content confirms with the counts; cancel writes nothing", async () => {
    const f = setup({
      lists: [cl("w", "a", { name: "Work" }), cl("s1", "a", { parentId: "w" }), cl("s2", "b", { parentId: "w" })],
      tasks: [
        task("t1", { listId: "w", status: T }),
        task("t2", { listId: "s1", status: DONE }),
        task("t3", { listId: "s2", status: T, deletedAt: ts(3) }), // trashed: not counted
      ],
    });
    f.ctx.ui.confirm.mockResolvedValueOnce(false);
    expect(await done(f.cmds.run("list.delete", { id: "w" }))).toEqual({ ok: false, error: "cancelled" });
    expect(f.ctx.ui.confirm).toHaveBeenCalledWith({
      title: 'Delete "Work"?',
      body: "Its 2 sublists and 2 tasks go to the trash.",
      confirmLabel: "Delete",
      danger: true,
    });
    expect(f.engine.calls).toHaveLength(0);
    expect(f.ctx.ui.notify).not.toHaveBeenCalled();
  });

  it("list.delete confirmed is one DELETE through list.trash; undo is one RESTORE of that batch", async () => {
    const f = setup({
      lists: [cl("w", "a", { name: "Work" })],
      tasks: [task("t1", { listId: "w", status: T })],
    });
    expect(await done(f.cmds.run("list.delete", { id: "w" }))).toEqual({ ok: true });
    expect(f.ctx.ui.confirm.mock.calls[0]![0].body).toBe("Its 1 task goes to the trash.");
    expect(f.engine.calls).toHaveLength(1);
    expect(f.engine.calls[0]).toHaveLength(1);
    const del = f.engine.calls[0]![0]!;
    expect(del).toMatchObject({ op: Op.DELETE, entity: EntityKind.LIST, id: "w" });
    expect(del.trashBatchId).not.toBe("");
    expect(f.ctx.ui.notify).toHaveBeenCalledWith({ message: "List deleted", action: { label: "Undo", command: "app.undo" } });
    f.cmds.undo();
    expect(f.engine.calls).toHaveLength(2);
    expect(f.engine.calls[1]).toHaveLength(1);
    expect(f.engine.calls[1]![0]).toMatchObject({ op: Op.RESTORE, id: "w", trashBatchId: del.trashBatchId });
  });

  it("list.delete of an empty list deletes at once, without a confirm", () => {
    const f = setup({ lists: [cl("w", "a"), cl("e", "b", { parentId: "w", deletedAt: ts(2) })] });
    // A trashed sublist and no tasks: nothing to lose.
    const f2 = setup({ lists: [cl("w", "a")], tasks: [task("t", { listId: "w", deletedAt: ts(2) })] });
    for (const g of [f, f2]) {
      expect(g.cmds.run("list.delete", { id: "w" })).toBe("ran");
      expect(g.ctx.ui.confirm).not.toHaveBeenCalled();
      expect(g.engine.calls).toHaveLength(1);
      expect(g.engine.calls[0]![0]).toMatchObject({ op: Op.DELETE, id: "w" });
      expect(g.ctx.ui.notify).toHaveBeenCalledWith({ message: "List deleted", action: { label: "Undo", command: "app.undo" } });
    }
  });

  it("the Inbox cannot be deleted; list.trash is internal and also refuses it", () => {
    const f = setup({ lists: [cl("w", "a")] });
    expect(f.cmds.available("list.delete", { id: INBOX })).toBe(false);
    expect(f.cmds.available("list.trash", { id: INBOX })).toBe(false);
    expect(f.cmds.run("list.delete", { id: INBOX })).toBe("unavailable");
    expect(f.cmds.meta("list.trash").internal).toBe(true);
    expect(f.cmds.meta("list.delete")).toMatchObject({ danger: true });
    expect(f.cmds.meta("list.delete").internal).toBeUndefined();
    expect(f.cmds.title("list.delete", { id: "w" })).toBe("Delete list");
    expect(f.engine.calls).toHaveLength(0);
  });

  it("list.delete: the list trashed while the confirm is open is unavailable", async () => {
    const f = setup({ lists: [cl("w", "a")], tasks: [task("t1", { listId: "w", status: T })] });
    let answer!: (yes: boolean) => void;
    f.ctx.ui.confirm.mockReturnValue(new Promise<boolean>((r) => (answer = r)));
    const r = f.cmds.run("list.delete", { id: "w" });
    f.engine.lists.set("w", cl("w", "a", { deletedAt: ts(5) }));
    answer(true);
    expect(await done(r)).toEqual({ ok: false, error: "cancelled" });
    expect(f.engine.calls).toHaveLength(0);
  });

  describe("set forms (list multi-selection, ADR 0039)", () => {
    // The set forms' step is a lazy chunk (`list-set-chunk.ts`): loaded, a set drop or delete is the synchronous step.
    beforeAll(() => loadListSet());
    const press = (f: Fakes, k: string) => {
      const preventDefault = vi.fn();
      const handled = f.cmds.handleKey({ key: k, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, target: null, preventDefault });
      return { handled, prevented: preventDefault.mock.calls.length > 0 };
    };
    const keysOf = (f: Fakes) => new Map([...f.engine.lists].map(([id, l]) => [id, `${l.parentId}/${l.sortKey}`]));

    it("list.move {ids} puts the topmost lists consecutively under the parent in tree order: one undo step restores every parent and key", () => {
      const f = setup({
        lists: [cl("w", "a"), cl("k", "m", { parentId: "w" }), cl("x", "b"), cl("xc", "a", { parentId: "x" }), cl("y", "c"), cl("z", "d"), cl("zc", "a", { parentId: "z" })],
      });
      const before = keysOf(f);
      // zc travels inside z; ids in any order, the tree order decides: xc, y, z.
      expect(f.cmds.title("list.move", { ids: ["z", "zc", "xc", "y"], parentId: "w", index: 0 })).toBe("Move 4 lists"); // the selected lists, a descendant included
      expect(f.cmds.run("list.move", { ids: ["z", "zc", "xc", "y"], parentId: "w", index: 0 })).toBe("ran");
      expect(f.engine.calls).toHaveLength(1);
      expect(f.engine.calls[0]).toHaveLength(3);
      expect(liveIds(f, "w")).toEqual(["xc", "y", "z", "k"]);
      expect(liveIds(f, "z")).toEqual(["zc"]);
      expect(liveIds(f, "")).toEqual(["w", "x"]);
      expect(f.ctx.ui.notify).not.toHaveBeenCalled();
      f.cmds.undo();
      expect(f.engine.calls).toHaveLength(2);
      expect(keysOf(f)).toEqual(before);
      expect(f.cmds.canUndo).toBe(false);
    });

    it("list.move {ids} at the top level and past the end", () => {
      const f = setup({ lists: [cl("a", "a"), cl("b", "b"), cl("c", "c"), cl("d", "d")] });
      expect(f.cmds.run("list.move", { ids: ["d", "b"], parentId: null, index: 0 })).toBe("ran");
      expect(liveIds(f, "")).toEqual(["b", "d", "a", "c"]);
      expect(f.cmds.run("list.move", { ids: ["b", "d"], parentId: null, index: END_INDEX })).toBe("ran");
      expect(liveIds(f, "")).toEqual(["a", "c", "b", "d"]);
    });

    it("list.move {ids} where they already sit is null: nothing written, nothing to undo", () => {
      const f = setup({ lists: [cl("a", "a"), cl("b", "b"), cl("c", "c"), cl("d", "d"), cl("k1", "a", { parentId: "a" }), cl("k2", "b", { parentId: "a" })] });
      expect(f.cmds.run("list.move", { ids: ["b", "c"], parentId: null, index: 1 })).toBe("unavailable");
      expect(f.cmds.run("list.move", { ids: ["c", "b"], parentId: null, index: 1 })).toBe("unavailable");
      expect(f.cmds.run("list.move", { ids: ["a", "b"], parentId: null, index: 0 })).toBe("unavailable");
      expect(f.cmds.run("list.move", { ids: ["c", "d"], parentId: null, index: END_INDEX })).toBe("unavailable");
      // Members with no sidebar row (a collapsed parent) count the same: decided from the store.
      expect(f.cmds.run("list.move", { ids: ["k1", "k2"], parentId: "a", index: 0 })).toBe("unavailable");
      expect(f.engine.calls).toHaveLength(0);
      expect(f.cmds.canUndo).toBe(false);
      // Consecutive but at another index, or not consecutive: it moves.
      expect(f.cmds.run("list.move", { ids: ["b", "c"], parentId: null, index: 0 })).toBe("ran");
      expect(liveIds(f, "")).toEqual(["b", "c", "a", "d"]);
      expect(f.cmds.run("list.move", { ids: ["a", "d"], parentId: null, index: 1 })).toBe("ran");
      expect(liveIds(f, "")).toEqual(["b", "a", "d", "c"]);
    });

    it("list.move {ids} is refused when canMoveList refuses any topmost (depth > 10, into a member), and for a negative index", () => {
      const f = setup({ lists: [...chain(10), cl("x", "x"), cl("y", "y"), cl("c", "c", { parentId: "y" })] });
      expect(f.cmds.available("list.move", { ids: ["x", "y"], parentId: "d8", index: 0 })).toBe(true);
      expect(f.cmds.available("list.move", { ids: ["x", "y"], parentId: "d10", index: 0 })).toBe(false);
      // y has a child: x alone fits under d9, y's subtree does not, so the set is refused.
      expect(f.cmds.available("list.move", { ids: ["x"], parentId: "d9", index: 0 })).toBe(true);
      expect(f.cmds.available("list.move", { ids: ["x", "y"], parentId: "d9", index: 0 })).toBe(false);
      expect(f.cmds.available("list.move", { ids: ["x", "y"], parentId: "y", index: 0 })).toBe(false); // a member
      expect(f.cmds.available("list.move", { ids: ["x", "y"], parentId: "c", index: 0 })).toBe(false); // inside a member
      expect(f.cmds.available("list.move", { ids: ["x", "y"], parentId: INBOX, index: 0 })).toBe(false);
      expect(f.cmds.available("list.move", { ids: ["x", "y"], parentId: null, index: -1 })).toBe(false);
      expect(f.cmds.run("list.move", { ids: ["x", "y"], parentId: "d10", index: 0 })).toBe("unavailable");
      expect(f.engine.calls).toHaveLength(0);
    });

    it("list.move {ids} rebalances the target siblings when the gap runs out; one undo restores every key", () => {
      // Equal keys: no key fits between x and y.
      const f = setup({ lists: [cl("x", "a"), cl("y", "a"), cl("z", "b"), cl("w", "c")] });
      const before = keysOf(f);
      expect(f.cmds.run("list.move", { ids: ["z", "w"], parentId: null, index: 1 })).toBe("ran");
      expect(f.engine.calls).toHaveLength(1);
      const step = f.engine.calls[0]!;
      expect(step.length).toBeGreaterThan(2);
      for (const m of step) expect(m.mask?.paths).toEqual(["sort_key"]);
      expect(new Set(step.map((m) => m.id)).size).toBe(step.length);
      expect(step.map((m) => m.id)).not.toContain(INBOX);
      expect(liveIds(f, "")).toEqual(["x", "z", "w", "y"]);
      f.cmds.undo();
      expect(keysOf(f)).toEqual(before);
      expect(f.cmds.canUndo).toBe(false);
    });

    it("set forms skip gone and Inbox ids; none left is unavailable, and a form with one id acts like the single move", () => {
      const f = setup({ lists: [cl("a", "a"), cl("b", "b"), cl("gone", "c", { deletedAt: ts(5) })] });
      for (const id of ["list.pickParent", "list.delete", "list.trash"] as const) {
        expect(f.cmds.available(id, { ids: [INBOX, "gone", "nope"] }), id).toBe(false);
        expect(f.cmds.available(id, { ids: [] }), id).toBe(false);
        expect(f.cmds.available(id, { ids: [INBOX, "gone", "a"] }), id).toBe(true);
      }
      expect(f.cmds.available("list.move", { ids: [INBOX, "gone"], parentId: null, index: 0 })).toBe(false);
      expect(f.cmds.run("list.trash", { ids: [INBOX, "gone", "nope"] })).toBe("unavailable");
      expect(f.cmds.title("list.delete", { ids: [INBOX, "a"] })).toBe("Delete 1 list");
      expect(f.cmds.run("list.move", { ids: [INBOX, "a"], parentId: null, index: END_INDEX })).toBe("ran");
      expect(liveIds(f, "")).toEqual(["b", "a"]);
    });

    it("list.delete {ids} of empty lists trashes at once: notice 2 lists deleted; one undo restores both", () => {
      const f = setup({ lists: [cl("a", "a"), cl("b", "b"), cl("c", "c")], tasks: [task("t", { listId: "c", deletedAt: ts(2) })] });
      expect(f.cmds.title("list.delete", { ids: ["a", "b"] })).toBe("Delete 2 lists");
      expect(f.cmds.run("list.delete", { ids: ["a", "b"] })).toBe("ran");
      expect(f.ctx.ui.confirm).not.toHaveBeenCalled();
      expect(f.engine.calls).toHaveLength(1);
      const step = f.engine.calls[0]!;
      expect(step.map((m) => [m.op, m.id])).toEqual([[Op.DELETE, "a"], [Op.DELETE, "b"]]);
      expect(f.ctx.ui.notify).toHaveBeenCalledWith({ message: "2 lists deleted", action: { label: "Undo", command: "app.undo" } });
      expect(liveIds(f, "")).toEqual(["c"]);
      f.cmds.undo();
      expect(f.engine.calls).toHaveLength(2);
      expect(f.engine.calls[1]!.map((m) => [m.op, m.id]).sort()).toEqual([[Op.RESTORE, "a"], [Op.RESTORE, "b"]]);
      expect(liveIds(f, "")).toEqual(["a", "b", "c"]);
      expect(f.cmds.canUndo).toBe(false);
    });

    const withContent = () =>
      setup({
        lists: [
          cl("w", "a", { name: "Work" }),
          cl("s1", "a", { parentId: "w" }),
          cl("s2", "b", { parentId: "w" }),
          cl("s3", "c", { parentId: "w" }),
          cl("v", "b"),
          cl("e", "c"),
        ],
        tasks: [
          task("t1", { listId: "w", status: T }),
          task("t2", { listId: "s1", status: DONE }),
          task("t3", { listId: "s2", status: T }),
          task("t4", { listId: "v", status: T }),
          task("t5", { listId: "v", status: T, deletedAt: ts(3) }), // trashed: not counted
        ],
      });

    it("list.delete {ids} with content asks once: title Delete 3 lists?, the sublists not selected and the tasks; Cancel writes nothing", async () => {
      const f = withContent();
      f.ctx.ui.confirm.mockResolvedValueOnce(false);
      // s1 is selected too: a selected child counts as selected, not as a sublist that goes along.
      expect(await done(f.cmds.run("list.delete", { ids: ["w", "s1", "v"] }))).toEqual({ ok: false, error: "cancelled" });
      expect(f.ctx.ui.confirm).toHaveBeenCalledTimes(1);
      expect(f.ctx.ui.confirm).toHaveBeenCalledWith({
        title: "Delete 3 lists?",
        body: "Their 2 sublists and 4 tasks go to the trash.",
        confirmLabel: "Delete",
        danger: true,
      });
      expect(f.engine.calls).toHaveLength(0);
      expect(f.ctx.ui.notify).not.toHaveBeenCalled();
    });

    it("list.delete {ids} confirmed trashes the topmost lists in one step, each in its own batch; one undo restores them all", async () => {
      const f = withContent();
      expect(await done(f.cmds.run("list.delete", { ids: ["w", "s1", "v", "e"] }))).toEqual({ ok: true });
      expect(f.engine.calls).toHaveLength(1);
      const step = f.engine.calls[0]!;
      expect(step.map((m) => [m.op, m.id])).toEqual([[Op.DELETE, "w"], [Op.DELETE, "v"], [Op.DELETE, "e"]]);
      expect(step.every((m) => m.trashBatchId !== "")).toBe(true);
      expect(new Set(step.map((m) => m.trashBatchId)).size).toBe(3);
      expect(f.ctx.ui.notify).toHaveBeenCalledWith({ message: "4 lists deleted", action: { label: "Undo", command: "app.undo" } });
      f.cmds.undo();
      expect(f.engine.calls).toHaveLength(2);
      const restored = f.engine.calls[1]!.map((m) => [m.op, m.id, m.trashBatchId]).sort();
      expect(restored).toEqual(step.map((m) => [Op.RESTORE, m.id, m.trashBatchId]).sort());
      expect(f.cmds.canUndo).toBe(false);
    });

    it("list.trash {ids} trashes the topmost only, each DELETE with its own trash batch", () => {
      const f = withContent();
      expect(f.cmds.meta("list.trash").internal).toBe(true);
      expect(f.cmds.run("list.trash", { ids: ["s2", "w", "s1", "v"] })).toBe("ran");
      const step = f.engine.calls[0]!;
      expect(step.map((m) => [m.op, m.id])).toEqual([[Op.DELETE, "w"], [Op.DELETE, "v"]]);
      expect(step[0]!.trashBatchId).not.toBe("");
      expect(step[0]!.trashBatchId).not.toBe(step[1]!.trashBatchId);
      expect(f.ctx.ui.notify).toHaveBeenCalledWith({ message: "4 lists deleted", action: { label: "Undo", command: "app.undo" } });
    });

    it("list.delete {ids}: lists trashed while the question is open and none left is unavailable", async () => {
      const f = withContent();
      let answer!: (yes: boolean) => void;
      f.ctx.ui.confirm.mockReturnValue(new Promise<boolean>((r) => (answer = r)));
      const r = f.cmds.run("list.delete", { ids: ["w", "v"] });
      f.engine.lists.set("w", cl("w", "a", { deletedAt: ts(5) }));
      f.engine.lists.set("v", cl("v", "b", { deletedAt: ts(5) }));
      answer(true);
      expect(await done(r)).toEqual({ ok: false, error: "cancelled" });
      expect(f.engine.calls).toHaveLength(0);
    });

    it("list.pickParent {ids}: the picker title, a target any topmost cannot take is disabled, the pick moves them to its end", async () => {
      const f = setup({ lists: [cl("a", "a"), cl("b", "b"), cl("c", "c"), cl("k", "a", { parentId: "a" }), cl("m", "z", { parentId: "b" })] });
      f.ctx.ui.pickList.mockResolvedValue("b");
      expect(f.cmds.title("list.pickParent", { ids: ["c", "a", "k"] })).toBe("Move 3 lists to…");
      expect(await done(f.cmds.run("list.pickParent", { ids: ["c", "a", "k"] }))).toEqual({ ok: true });
      const opts = f.ctx.ui.pickList.mock.calls[0]![0];
      expect(opts).toMatchObject({ title: "Move 3 lists to…", allowTop: true, current: null }); // the topmost c and a are top-level
      expect(opts.disabled!("a")).toBe(true); // a member
      expect(opts.disabled!("k")).toBe(true); // inside a member
      expect(opts.disabled!("c")).toBe(true); // a member
      expect(opts.disabled!(INBOX)).toBe(true);
      expect(opts.disabled!("b")).toBe(false);
      expect(opts.disabled!("m")).toBe(false);
      // a, c to the end of b, in tree order; k travels with a.
      expect(liveIds(f, "b")).toEqual(["m", "a", "c"]);
      expect(liveIds(f, "a")).toEqual(["k"]);
      expect(f.engine.calls).toHaveLength(1);
      f.cmds.undo();
      expect(liveIds(f, "b")).toEqual(["m"]);
      expect(liveIds(f, "")).toEqual(["a", "b", "c"]);
    });

    it("list.pickParent {ids}: null moves to the top level, cancel writes nothing", async () => {
      const f = setup({ lists: [cl("a", "a"), cl("k1", "a", { parentId: "a" }), cl("k2", "b", { parentId: "a" })] });
      f.ctx.ui.pickList.mockResolvedValueOnce(undefined);
      expect(await done(f.cmds.run("list.pickParent", { ids: ["k1", "k2"] }))).toEqual({ ok: false, error: "cancelled" });
      expect(f.ctx.ui.pickList.mock.calls[0]![0].current).toBe("a"); // their shared parent
      expect(f.engine.calls).toHaveLength(0);
      f.ctx.ui.pickList.mockResolvedValueOnce(null);
      expect(await done(f.cmds.run("list.pickParent", { ids: ["k1", "k2"] }))).toEqual({ ok: true });
      expect(liveIds(f, "")).toEqual(["a", "k1", "k2"]);
    });

    it("Backspace and Delete delete the list set; with a task set the same keys are still task.delete", () => {
      const f = setup({ lists: [cl("a", "a"), cl("b", "b")], tasks: [top("t1", "a"), top("t2", "b")] });
      expect(press(f, "Backspace")).toEqual({ handled: false, prevented: false });
      f.ctx.ui.selectLists(["a", "b"]);
      expect(press(f, "Backspace")).toEqual({ handled: true, prevented: true });
      expect(f.engine.calls).toHaveLength(1);
      expect(f.engine.calls[0]!.map((m) => [m.entity, m.op, m.id])).toEqual([[EntityKind.LIST, Op.DELETE, "a"], [EntityKind.LIST, Op.DELETE, "b"]]);
      expect(f.ctx.ui.notify).toHaveBeenLastCalledWith({ message: "2 lists deleted", action: { label: "Undo", command: "app.undo" } });
      f.cmds.undo();
      f.ctx.ui.selectLists(["a"]);
      expect(press(f, "Delete").handled).toBe(true);
      // One selected list is the single list's path and wording.
      expect(f.ctx.ui.notify).toHaveBeenLastCalledWith({ message: "List deleted", action: { label: "Undo", command: "app.undo" } });
      // A task set: the list set is null, so task.delete answers.
      f.cmds.undo();
      f.ctx.ui.selectLists(null);
      const sb = (id: string): SelectionItem => ({ id, surface: "sidebar", key: `t:${id}` });
      f.ctx.ui.setSelection({ ...sb("t1"), items: [sb("t1"), sb("t2")] });
      expect(press(f, "Backspace").handled).toBe(true);
      const last = f.engine.calls.at(-1)!;
      expect(last.map((m) => [m.entity, m.op, m.id])).toEqual([[EntityKind.TASK, Op.DELETE, "t1"], [EntityKind.TASK, Op.DELETE, "t2"]]);
      expect(sheet(f.cmds, "list.delete").map((r) => r.title)).toEqual(["Delete lists", "Delete lists"]);
    });

    it("one selected list is the single form: Backspace asks Delete \"<name>\"? when it has content, variants answer {id}", async () => {
      const f = setup({ lists: [cl("w", "a", { name: "Work" }), cl("s", "a", { parentId: "w" })] });
      f.ctx.ui.selectLists(["w"]);
      expect(f.cmds.variants("list.delete")).toEqual([{ id: "w" }]);
      expect(f.cmds.variants("list.pickParent")).toEqual([{ id: "w" }]);
      const r = press(f, "Backspace");
      expect(r.handled).toBe(true);
      await Promise.resolve();
      await vi.waitFor(() => expect(f.ctx.ui.confirm).toHaveBeenCalled());
      expect(f.ctx.ui.confirm.mock.calls[0]![0]).toMatchObject({ title: 'Delete "Work"?', body: "Its 1 sublist goes to the trash." });
      await vi.waitFor(() => expect(f.engine.calls).toHaveLength(1));
      expect(f.engine.calls[0]!.map((m) => [m.op, m.id])).toEqual([[Op.DELETE, "w"]]);
      expect(f.ctx.ui.notify).toHaveBeenLastCalledWith({ message: "List deleted", action: { label: "Undo", command: "app.undo" } });
    });

    it("variants of Move to… and Delete answer the list set only while it exists", () => {
      const f = setup({ lists: [cl("a", "a"), cl("b", "b")] });
      expect(f.cmds.variants("list.pickParent")).toEqual([]);
      expect(f.cmds.variants("list.delete")).toEqual([]);
      f.ctx.ui.selectLists(["a", "b"]);
      expect(f.cmds.variants("list.pickParent")).toEqual([{ ids: ["a", "b"] }]);
      expect(f.cmds.variants("list.delete")).toEqual([{ ids: ["a", "b"] }]);
      expect(f.cmds.variants("list.move")).toBeUndefined(); // a drop names its target
      f.ctx.ui.clearSelection();
      expect(f.cmds.variants("list.delete")).toEqual([]);
    });
  });
});

describe("task commands for lists, priority and moves", () => {
  it("task.create goes to an explicit live list; a trashed or missing one is unavailable", () => {
    const f = setup({ lists: [cl("w", "a"), cl("gone", "b", { deletedAt: ts(5) })] });
    expect(f.cmds.run("task.create", { title: "X", listId: "w" })).toBe("ran");
    expect(f.engine.tasks.get(f.engine.calls[0]![0]!.id)).toMatchObject({ listId: "w", priority: 0 });
    expect(f.cmds.available("task.create", { title: "X", listId: "gone" })).toBe(false);
    expect(f.cmds.available("task.create", { title: "X", listId: "nope" })).toBe(false);
  });

  it("task.create uses the target list while it is live, else the Inbox", () => {
    const f = setup({ lists: [cl("w", "a")], view: { targetListId: "w" } });
    f.cmds.run("task.create", { title: "A" });
    expect(f.engine.tasks.get(f.engine.calls[0]![0]!.id)!.listId).toBe("w");
    // Review Focus 1: the target list was trashed meanwhile.
    f.engine.lists.set("w", cl("w", "a", { deletedAt: ts(5) }));
    f.cmds.run("task.create", { title: "B" });
    expect(f.engine.tasks.get(f.engine.calls[1]![0]!.id)!.listId).toBe(INBOX);
    f.ctx.view.targetListId = "missing";
    f.cmds.run("task.create", { title: "C" });
    expect(f.engine.tasks.get(f.engine.calls[2]![0]!.id)!.listId).toBe(INBOX);
  });

  it("task.create in Priority mode goes to the Inbox with the target priority", () => {
    const f = setup({ lists: [cl("w", "a")], view: { groupBy: "priority", targetPriority: 3, targetListId: "w" } });
    f.cmds.run("task.create", { title: "A" });
    expect(f.engine.tasks.get(f.engine.calls[0]![0]!.id)).toMatchObject({ listId: INBOX, priority: 3 });
    expect(setup({ inbox: false, view: { groupBy: "priority" } }).cmds.available("task.create", { title: "x" })).toBe(false);
  });

  it("task.create with an explicit listId in Priority mode uses that list and ignores the target priority", () => {
    const f = setup({ lists: [cl("w", "a")], view: { groupBy: "priority", targetPriority: 3 } });
    expect(f.cmds.run("task.create", { title: "X", listId: "w" })).toBe("ran");
    expect(f.engine.tasks.get(f.engine.calls[0]![0]!.id)).toMatchObject({ listId: "w", priority: 0 });
  });

  it("task.move reorders by open index; done rows are neighbours but not counted", () => {
    const mk = (id: string, sortKey: string, status = T) => task(id, { listId: INBOX, sortKey, status });
    const f = setup({ tasks: [mk("t1", "a"), mk("d1", "b", DONE), mk("t2", "c"), mk("m", "d")] });
    expect(f.cmds.run("task.move", { id: "m", listId: INBOX, parentId: null, index: 1 })).toBe("ran"); // between t1 and t2
    expect(f.engine.calls[0]).toHaveLength(1);
    expect(f.engine.calls[0]![0]!.mask?.paths).toEqual(["sort_key"]);
    expect(taskIds(f, INBOX)).toEqual(["t1", "d1", "m", "t2"]);
    f.cmds.run("task.move", { id: "m", listId: INBOX, parentId: null, index: 0 });
    expect(taskIds(f, INBOX)).toEqual(["m", "t1", "d1", "t2"]);
    f.cmds.run("task.move", { id: "m", listId: INBOX, parentId: null, index: Number.MAX_SAFE_INTEGER });
    expect(taskIds(f, INBOX)).toEqual(["t1", "d1", "t2", "m"]);
    f.cmds.undo();
    expect(taskIds(f, INBOX)).toEqual(["m", "t1", "d1", "t2"]);
  });

  it("task.move to where the task already is writes nothing (own slot, the end for the last item)", () => {
    const mk = (id: string, sortKey: string, status = T) => task(id, { listId: INBOX, sortKey, status });
    const f = setup({ tasks: [mk("t1", "a"), mk("d1", "b", DONE), mk("m", "c"), mk("t2", "d")] });
    expect(f.cmds.run("task.move", { id: "m", listId: INBOX, parentId: null, index: 1 })).toBe("unavailable"); // between t1 and t2, already there
    expect(f.cmds.run("task.move", { id: "t2", listId: INBOX, parentId: null, index: Number.MAX_SAFE_INTEGER })).toBe("unavailable"); // last, picking its own list
    expect(f.engine.calls).toHaveLength(0);
    expect(f.cmds.canUndo).toBe(false);
    expect(f.cmds.run("task.move", { id: "t1", listId: INBOX, parentId: null, index: 1 })).toBe("ran"); // a real move still works
  });

  it("task.move to another list changes list_id and sort_key", () => {
    const f = setup({
      lists: [cl("w", "a")],
      tasks: [task("m", { listId: INBOX, sortKey: "a", status: T }), task("x", { listId: "w", sortKey: "a", status: T })],
    });
    expect(f.cmds.run("task.move", { id: "m", listId: "w", parentId: null, index: 1 })).toBe("ran");
    expect(f.engine.calls[0]![0]!.mask?.paths).toEqual(["list_id", "sort_key"]);
    expect(taskIds(f, "w")).toEqual(["x", "m"]);
    f.cmds.undo();
    expect(f.engine.tasks.get("m")!.listId).toBe(INBOX);
  });

  it("task.move that rebalances writes the task and the changed live rows in one step", () => {
    const mk = (id: string, sortKey: string, over: Partial<Task> = {}) => task(id, { listId: INBOX, sortKey, status: T, ...over });
    const f = setup({ tasks: [mk("x", "a"), mk("y", "a"), mk("trashed", "a", { deletedAt: ts(3) }), mk("m", "b")] });
    const before = new Map([...f.engine.tasks].map(([id, t]) => [id, t.sortKey]));
    expect(f.cmds.run("task.move", { id: "m", listId: INBOX, parentId: null, index: 1 })).toBe("ran");
    expect(f.engine.calls).toHaveLength(1);
    const step = f.engine.calls[0]!;
    expect(step.length).toBeGreaterThan(1);
    expect(step.map((m) => m.id)).not.toContain("trashed");
    expect(taskIds(f, INBOX)).toEqual(["x", "m", "y"]);
    f.cmds.undo();
    for (const [id, key] of before) expect(f.engine.tasks.get(id)!.sortKey).toBe(key);
  });

  it("task.move is unavailable for a missing or trashed task, a trashed target list or a negative index", () => {
    const f = setup({
      lists: [cl("gone", "a", { deletedAt: ts(5) })],
      tasks: [task("t", { listId: INBOX, status: T }), task("dead", { listId: INBOX, deletedAt: ts(2) })],
    });
    expect(f.cmds.available("task.move", { id: "t", listId: INBOX, parentId: null, index: 0 })).toBe(true);
    expect(f.cmds.available("task.move", { id: "nope", listId: INBOX, parentId: null, index: 0 })).toBe(false);
    expect(f.cmds.available("task.move", { id: "dead", listId: INBOX, parentId: null, index: 0 })).toBe(false);
    expect(f.cmds.available("task.move", { id: "t", listId: "gone", parentId: null, index: 0 })).toBe(false);
    expect(f.cmds.available("task.move", { id: "t", listId: "nope", parentId: null, index: 0 })).toBe(false);
    expect(f.cmds.available("task.move", { id: "t", listId: INBOX, parentId: null, index: -1 })).toBe(false);
  });

  it("task.pickList moves to the end of the chosen list; cancel writes nothing", async () => {
    const f = setup({
      lists: [cl("w", "a")],
      tasks: [task("m", { listId: INBOX, sortKey: "a", status: T }), task("x", { listId: "w", sortKey: "a", status: T })],
    });
    expect(f.cmds.title("task.pickList", { id: "m" })).toBe("Move to list…");
    expect(await done(f.cmds.run("task.pickList", { id: "m" }))).toEqual({ ok: false, error: "cancelled" });
    expect(f.ctx.ui.pickList.mock.calls[0]![0]).toEqual({ title: "Move to list…", current: INBOX });
    expect(f.engine.calls).toHaveLength(0);
    f.ctx.ui.pickList.mockResolvedValueOnce("w");
    expect(await done(f.cmds.run("task.pickList", { id: "m" }))).toEqual({ ok: true });
    expect(taskIds(f, "w")).toEqual(["x", "m"]);
    expect(f.engine.calls).toHaveLength(1);
  });

  it("task.pickList marks no current list for a subtask (picking its parent's list un-nests it)", async () => {
    const f = setup({ tasks: [task("p", { listId: INBOX, sortKey: "a", status: T }), task("c", { listId: INBOX, parentTaskId: "p", sortKey: "a", status: T })] });
    await done(f.cmds.run("task.pickList", { id: "c" }));
    expect(f.ctx.ui.pickList.mock.calls[0]![0]).toEqual({ title: "Move to list…", current: undefined });
  });

  it("task.pickList: a list trashed before the picker resolves is unavailable and writes nothing", async () => {
    const f = setup({ lists: [cl("w", "a")], tasks: [task("m", { listId: INBOX, status: T })] });
    let pick!: (id: string) => void;
    f.ctx.ui.pickList.mockReturnValue(new Promise<string>((r) => (pick = r)));
    const r = f.cmds.run("task.pickList", { id: "m" });
    f.engine.lists.set("w", cl("w", "a", { deletedAt: ts(5) }));
    pick("w");
    expect(await done(r)).toEqual({ ok: false, error: "cancelled" });
    expect(f.engine.calls).toHaveLength(0);
    expect(f.cmds.canUndo).toBe(false);
  });

  it("task.setPriority is titled by the level, writes priority only and is a no-op for the current one", () => {
    const f = setup({ tasks: [task("a", { listId: INBOX, status: T, priority: 1 })] });
    expect(f.cmds.title("task.setPriority", { id: "a", priority: 3 })).toBe("Priority: High");
    expect(f.cmds.title("task.setPriority", { id: "a", priority: 2 })).toBe("Priority: Medium");
    expect(f.cmds.title("task.setPriority", { id: "a", priority: 1 })).toBe("Priority: Low");
    expect(f.cmds.title("task.setPriority", { id: "a", priority: 0 })).toBe("Priority: None");
    // R2: available for every live task, the current priority included; running it does nothing.
    expect(f.cmds.available("task.setPriority", { id: "a", priority: 1 })).toBe(true);
    expect(f.cmds.run("task.setPriority", { id: "a", priority: 1 })).toBe("unavailable");
    expect(f.engine.calls).toHaveLength(0);
    expect(f.cmds.run("task.setPriority", { id: "a", priority: 3 })).toBe("ran");
    expect(f.engine.calls[0]![0]!.mask?.paths).toEqual(["priority"]);
    expect(f.engine.tasks.get("a")!.priority).toBe(3);
    f.cmds.undo();
    expect(f.engine.tasks.get("a")!.priority).toBe(1);
    expect(f.cmds.available("task.setPriority", { id: "nope", priority: 2 })).toBe(false);
  });
});

describe("cover commands (task cover A15, A16)", () => {
  const A = cover({ ref: "/fixtures/a.jpg?ixid=a", photoId: "pa" });
  const B = cover({ ref: "/fixtures/b.jpg?ixid=b", photoId: "pb" });
  const open = (f: Fakes, id = "a", mode: "compact" | "full" = "compact") => f.ctx.ui.openEditor({ id, mode });
  const covers = (...ids: string[]) => ids.map((id) => covered(id, { listId: INBOX, sortKey: id, status: T }, { photoId: `p${id}` }));

  it("task.pickCover: available for a live task only, titled by its cover", () => {
    const f = setup({ tasks: [top("a", "a"), ...covers("c"), top("x", "x", { deletedAt: ts(5) })] });
    expect(f.cmds.available("task.pickCover", { id: "a" })).toBe(true);
    expect(f.cmds.available("task.pickCover", { id: "x" })).toBe(false);
    expect(f.cmds.available("task.pickCover", { id: "nope" })).toBe(false);
    expect(f.cmds.title("task.pickCover", { id: "a" })).toBe("Set cover…");
    expect(f.cmds.title("task.pickCover", { id: "c" })).toBe("Change cover…");
  });

  it("task.pickCover opens the editor with the picker: compact when none is open, the open one's size otherwise, the sheet when narrow", () => {
    const f = setup({ tasks: [top("a", "a"), top("b", "b")] });
    expect(f.cmds.run("task.pickCover", { id: "a" })).toBe("ran");
    expect(f.ctx.ui.openEditor).toHaveBeenLastCalledWith({ id: "a", mode: "compact", cover: true });
    open(f, "a", "full");
    f.cmds.run("task.pickCover", { id: "a" });
    expect(f.ctx.ui.openEditor).toHaveBeenLastCalledWith({ id: "a", mode: "full", cover: true });
    // Another task than the open one: the editor moves to it, keeping the size.
    f.cmds.run("task.pickCover", { id: "b" });
    expect(f.ctx.ui.openEditor).toHaveBeenLastCalledWith({ id: "b", mode: "full", cover: true });
    vi.mocked(f.ctx.ui.layout).mockReturnValue({ narrow: true, pane: "lists" });
    f.ctx.ui.closeEditor();
    f.cmds.run("task.pickCover", { id: "a" });
    expect(f.ctx.ui.openEditor).toHaveBeenLastCalledWith({ id: "a", mode: "full", cover: true });
    // No data change, no undo step.
    expect(f.engine.calls).toHaveLength(0);
    expect(f.cmds.canUndo).toBe(false);
  });

  it("task.pickCover keeps the open editor's occurrence of the same task", () => {
    const f = setup({ tasks: [repeating("r", "FREQ=DAILY", "2026-11-16")] });
    f.ctx.ui.openEditor({ id: "r", mode: "compact", occurrence: "2026-11-18" });
    f.cmds.run("task.pickCover", { id: "r" });
    expect(f.ctx.ui.openEditor).toHaveBeenLastCalledWith({ id: "r", occurrence: "2026-11-18", mode: "compact", cover: true });
  });

  it("task.setCover writes the cover alone; undo restores the previous one, and none", () => {
    const f = setup({ tasks: [top("a", "a"), ...covers("c")] });
    expect(f.cmds.run("task.setCover", { id: "a", cover: A })).toBe("ran");
    expect(f.engine.calls[0]![0]!.mask?.paths).toEqual(["cover"]);
    expect(f.engine.tasks.get("a")!.cover).toMatchObject({ ref: A.ref, photoId: "pa" });
    f.cmds.undo();
    expect(f.engine.tasks.get("a")!.cover).toBeUndefined();
    f.cmds.redo();
    expect(f.engine.tasks.get("a")!.cover?.photoId).toBe("pa");
    // A change restores the previous photo.
    expect(f.cmds.run("task.setCover", { id: "c", cover: B })).toBe("ran");
    expect(f.engine.tasks.get("c")!.cover?.photoId).toBe("pb");
    f.cmds.undo();
    expect(f.engine.tasks.get("c")!.cover?.photoId).toBe("pc");
  });

  it("task.setCover never shares the argument and is a no-op for an equal cover or a task that is gone", () => {
    const f = setup({ tasks: [...covers("c"), top("x", "x", { deletedAt: ts(5) })] });
    expect(f.cmds.run("task.setCover", { id: "c", cover: { ...f.engine.tasks.get("c")!.cover! } })).toBe("unavailable");
    expect(f.cmds.run("task.setCover", { id: "x", cover: B })).toBe("unavailable");
    expect(f.cmds.run("task.setCover", { id: "nope", cover: B })).toBe("unavailable");
    expect(f.engine.calls).toHaveLength(0);
    f.cmds.run("task.setCover", { id: "c", cover: A });
    const sent = (f.engine.calls[0]![0]!.patch.value as Task).cover;
    expect(sent).toEqual(A);
    expect(sent).not.toBe(A);
  });

  it("a session's runs coalesce into one undo step (a reposition, cover:<id>:<session>)", () => {
    const f = setup({ tasks: [covered("c", { listId: INBOX, sortKey: "c", status: T }, { focusX: 50, focusY: 50 })] });
    const at = (x: number) => ({ ...f.engine.tasks.get("c")!.cover!, focusX: x });
    f.cmds.run("task.setCover", { id: "c", cover: at(60), session: "s1" });
    f.cmds.run("task.setCover", { id: "c", cover: at(70), session: "s1" });
    expect(f.engine.tasks.get("c")!.cover?.focusX).toBe(70);
    f.cmds.undo();
    expect(f.engine.tasks.get("c")!.cover?.focusX).toBe(50);
    expect(f.cmds.canUndo).toBe(false);
    // Without a session every run is its own step.
    f.cmds.run("task.setCover", { id: "c", cover: at(60) });
    f.cmds.run("task.setCover", { id: "c", cover: at(70) });
    f.cmds.undo();
    expect(f.engine.tasks.get("c")!.cover?.focusX).toBe(60);
  });

  it("task.removeCover: available with a cover only; clears it and undo brings it back", () => {
    const f = setup({ tasks: [top("a", "a"), ...covers("c")] });
    expect(f.cmds.available("task.removeCover", { id: "a" })).toBe(false);
    expect(f.cmds.run("task.removeCover", { id: "a" })).toBe("unavailable");
    expect(f.cmds.available("task.removeCover", { id: "c" })).toBe(true);
    expect(f.cmds.title("task.removeCover", { id: "c" })).toBe("Remove cover");
    expect(f.cmds.run("task.removeCover", { id: "c" })).toBe("ran");
    expect(f.engine.calls[0]![0]!.mask?.paths).toEqual(["cover"]);
    expect(f.engine.tasks.get("c")!.cover).toBeUndefined();
    f.cmds.undo();
    expect(f.engine.tasks.get("c")!.cover?.photoId).toBe("pc");
  });

  it("⌘K: Set / Change cover… and Remove cover for the subject; Set cover is internal and has no variants", () => {
    const f = setup({ tasks: [...covers("c")] });
    open(f, "c");
    expect(f.cmds.variants("task.pickCover")).toEqual([{ id: "c" }]);
    expect(f.cmds.variants("task.removeCover")).toEqual([{ id: "c" }]);
    expect(f.cmds.variants("task.setCover")).toBeUndefined();
    expect(f.cmds.meta("task.pickCover").internal).toBeUndefined();
    expect(f.cmds.meta("task.removeCover").internal).toBeUndefined();
    expect(f.cmds.meta("task.setCover").internal).toBe(true);
    f.ctx.ui.closeEditor();
    expect(f.cmds.variants("task.pickCover")).toEqual([]);
  });
});

// M2c Task 10: editor, subtask and tag commands (spec §6.1).
const sub = (id: string, parent: string, sortKey: string, over: Partial<Task> = {}) =>
  task(id, { listId: INBOX, parentTaskId: parent, sortKey, status: T, ...over });
const top = (id: string, sortKey: string, over: Partial<Task> = {}) => task(id, { listId: INBOX, sortKey, status: T, ...over });
const childIds = (f: Fakes, parent: string) => ids(f.engine.childrenOf(parent).filter((t) => !t.deletedAt));
const tg = (id: string, name: string, over: Partial<Tag> = {}) => tag(id, { name, color: "blue", createdAt: ts(1), ...over });
const tagIdsOf = (f: Fakes, taskId: string) => f.engine.tagsOf(taskId).map((l) => l.tagId).sort();

describe("list cover commands (list covers spec §4.4, §4.5)", () => {
  const LC = cover({ ref: "/fixtures/l.jpg?ixid=l", photoId: "pl" });
  const withList = (tasks: Task[]) => setup({ lists: [cl("w", "a", { cover: LC }), cl("n", "b")], tasks });
  const inW = (id: string, c?: Task["cover"]) => task(id, { listId: "w", sortKey: id, status: T, ...(c ? { cover: c } : {}) });
  const none = () => create(TaskCoverSchema, { source: CoverSource.NONE });

  it("task.removeCover under a list cover writes NONE, else clears; unavailable on NONE and bare tasks without a list cover", () => {
    const f = withList([inW("own", cover({ photoId: "po" })), inW("inh"), inW("hid", none()), task("bare", { listId: "n", sortKey: "x", status: T }), task("own2", { listId: "n", sortKey: "y", status: T, cover: cover({ photoId: "p2" }) })]);
    expect(f.cmds.run("task.removeCover", { id: "own" })).toBe("ran");
    expect(f.engine.calls[0]![0]!.mask?.paths).toEqual(["cover"]);
    expect(f.engine.tasks.get("own")!.cover?.source).toBe(CoverSource.NONE);
    expect(f.engine.tasks.get("own")!.cover?.photoId).toBe("");
    expect(f.cmds.available("task.removeCover", { id: "inh" })).toBe(true);
    expect(f.cmds.available("task.removeCover", { id: "hid" })).toBe(false);
    expect(f.cmds.available("task.removeCover", { id: "bare" })).toBe(false);
    expect(f.cmds.run("task.removeCover", { id: "own2" })).toBe("ran");
    expect(f.engine.tasks.get("own2")!.cover).toBeUndefined();
  });

  it("task.useListCover: for an own or NONE cover under a list cover; clears the field", () => {
    const f = withList([inW("own", cover()), inW("hid", none()), inW("inh"), task("o2", { listId: "n", sortKey: "y", status: T, cover: cover() })]);
    expect(f.cmds.title("task.useListCover", { id: "own" })).toBe("Use list cover");
    expect(f.cmds.available("task.useListCover", { id: "own" })).toBe(true);
    expect(f.cmds.available("task.useListCover", { id: "hid" })).toBe(true);
    expect(f.cmds.available("task.useListCover", { id: "inh" })).toBe(false);
    expect(f.cmds.available("task.useListCover", { id: "o2" })).toBe(false);
    expect(f.cmds.run("task.useListCover", { id: "hid" })).toBe("ran");
    expect(f.engine.tasks.get("hid")!.cover).toBeUndefined();
  });

  it("task.pickCover is titled Change cover… for an inheriting task", () => {
    const f = withList([inW("inh"), inW("hid", none())]);
    expect(f.cmds.title("task.pickCover", { id: "inh" })).toBe("Change cover…");
    expect(f.cmds.title("task.pickCover", { id: "hid" })).toBe("Set cover…");
  });

  it("list.setCover: one masked UPDATE; null for an equal or NONE cover", () => {
    const f = withList([]);
    expect(f.cmds.available("list.setCover", { id: "n", cover: none() })).toBe(false);
    expect(f.cmds.run("list.setCover", { id: "w", cover: LC })).toBe("unavailable");
    expect(f.engine.calls).toHaveLength(0);
    expect(f.cmds.run("list.setCover", { id: "n", cover: LC })).toBe("ran");
    expect(f.engine.calls[0]![0]!.mask?.paths).toEqual(["cover"]);
    expect(f.engine.lists.get("n")!.cover?.photoId).toBe("pl");
    f.cmds.undo();
    expect(f.engine.lists.get("n")!.cover).toBeUndefined();
    expect(f.cmds.meta("list.setCover").internal).toBe(true);
  });

  it("list.removeCover needs a cover; titles follow it; both allowed on the Inbox", () => {
    const f = withList([]);
    expect(f.cmds.title("list.pickCover", { id: "w" })).toBe("Change cover…");
    expect(f.cmds.title("list.pickCover", { id: "n" })).toBe("Set cover…");
    expect(f.cmds.title("list.removeCover", { id: "w" })).toBe("Remove cover");
    expect(f.cmds.available("list.removeCover", { id: "n" })).toBe(false);
    expect(f.cmds.available("list.pickCover", { id: INBOX })).toBe(true);
    expect(f.cmds.run("list.removeCover", { id: "w" })).toBe("ran");
    expect(f.engine.lists.get("w")!.cover).toBeUndefined();
  });

  it("list.pickCover reveals the row, shows the lists panel and opens the picker", () => {
    const f = withList([]);
    f.ctx.ui.showPanel("backlog");
    expect(f.cmds.run("list.pickCover", { id: "w" })).toBe("ran");
    expect(f.ctx.ui.focus).toHaveBeenCalledWith({ kind: "listRow", id: "w" });
    expect(f.ctx.ui.showPanel).toHaveBeenLastCalledWith("lists");
    expect(f.ctx.ui.pickListCover).toHaveBeenCalledWith("w");
    // The row is revealed before the picker anchors under it.
    const reveal = f.ctx.ui.focus.mock.calls.findIndex(([t]) => t.kind === "listRow" && t.id === "w");
    expect(f.ctx.ui.focus.mock.invocationCallOrder[reveal]!).toBeLessThan(f.ctx.ui.pickListCover.mock.invocationCallOrder[0]!);
  });

  it("⌘K: the cover commands answer one selected list; a list set or no list selection gives none", () => {
    const f = withList([]);
    const palette = (id: "list.pickCover" | "list.removeCover") =>
      (f.cmds.variants(id) ?? []).filter((a) => f.cmds.available(id, a as { id: string })).map((a) => f.cmds.title(id, a as { id: string }));
    expect(f.cmds.variants("list.pickCover")).toEqual([]);
    expect(f.cmds.variants("list.removeCover")).toEqual([]);
    f.ctx.ui.selectLists(["n"]);
    expect(f.cmds.variants("list.pickCover")).toEqual([{ id: "n" }]);
    expect(palette("list.pickCover")).toEqual(["Set cover…"]);
    expect(palette("list.removeCover")).toEqual([]);
    f.ctx.ui.selectLists(["w"]);
    expect(palette("list.pickCover")).toEqual(["Change cover…"]);
    expect(palette("list.removeCover")).toEqual(["Remove cover"]);
    f.ctx.ui.selectLists(["w", "n"]);
    expect(f.cmds.variants("list.pickCover")).toEqual([]);
    expect(f.cmds.variants("list.removeCover")).toEqual([]);
    f.ctx.ui.clearSelection();
    expect(f.cmds.variants("list.pickCover")).toEqual([]);
    expect(f.cmds.variants("list.removeCover")).toEqual([]);
  });

  it("a NONE cover under a list without a cover: neither Remove cover nor Use list cover", () => {
    const f = withList([task("hn", { listId: "n", sortKey: "x", status: T, cover: none() })]);
    expect(f.cmds.available("task.removeCover", { id: "hn" })).toBe(false);
    expect(f.cmds.available("task.useListCover", { id: "hn" })).toBe(false);
  });
});

describe("editor commands", () => {
  it("task.open opens compact, honours an explicit mode and re-targets an open editor", () => {
    const f = setup({ tasks: [top("a", "a"), top("b", "b")] });
    expect(f.cmds.title("task.open", { id: "a" })).toBe("Open");
    expect(f.cmds.run("task.open", { id: "a" })).toBe("ran");
    expect(f.ctx.ui.openEditor).toHaveBeenLastCalledWith({ id: "a", mode: "compact" });
    f.cmds.run("task.open", { id: "b", mode: "full" });
    expect(f.ctx.ui.openEditor).toHaveBeenLastCalledWith({ id: "b", mode: "full" });
    expect(f.engine.calls).toHaveLength(0);
    expect(f.cmds.canUndo).toBe(false);
  });

  it("task.open is forced to full when the layout is narrow", () => {
    const f = setup({ tasks: [top("a", "a")] });
    f.ctx.ui.layout.mockReturnValue({ narrow: true, pane: "lists" });
    f.cmds.run("task.open", { id: "a", mode: "compact" });
    expect(f.ctx.ui.openEditor).toHaveBeenLastCalledWith({ id: "a", mode: "full" });
  });

  it("task.open is unavailable for a missing or trashed task", () => {
    const f = setup({ tasks: [top("dead", "a", { deletedAt: ts(2) })] });
    expect(f.cmds.available("task.open", { id: "dead" })).toBe(false);
    expect(f.cmds.available("task.open", { id: "nope" })).toBe(false);
  });

  describe("task.toggleSubtasks (subtask list fold spec 2026-12-23)", () => {
    it("folds and unfolds the open editor's subtask list: view state, no mutation, no undo step, the sidebar's branch untouched", () => {
      const f = setup({ tasks: [top("a", "a"), sub("c", "a", "a")] });
      expect(f.cmds.available("task.toggleSubtasks")).toBe(false); // no editor
      f.ctx.ui.openEditor({ id: "a", mode: "compact" });
      expect(f.cmds.title("task.toggleSubtasks")).toBe("Collapse subtasks");
      expect(f.cmds.run("task.toggleSubtasks")).toBe("ran");
      expect(f.ctx.view.isCollapsed(subtasksKey("a"))).toBe(true);
      expect(f.ctx.view.isCollapsed("a")).toBe(false);
      expect(f.cmds.title("task.toggleSubtasks")).toBe("Expand subtasks");
      expect(f.cmds.run("task.toggleSubtasks", { id: "a" })).toBe("ran");
      expect(f.ctx.view.isCollapsed(subtasksKey("a"))).toBe(false);
      expect(f.engine.calls).toHaveLength(0);
      expect(f.cmds.canUndo).toBe(false);
    });

    it("needs a subtask with a row in the editor's list: none, a trashed one or a backlog one under a to-do task do not count", () => {
      const f = setup({ tasks: [top("a", "a"), sub("dead", "a", "a", { deletedAt: ts(2) }), sub("later", "a", "b", { status: TaskStatus.BACKLOG }), top("b", "b"), sub("done", "b", "a", { status: DONE })] });
      f.ctx.ui.openEditor({ id: "a", mode: "full" });
      expect(f.cmds.available("task.toggleSubtasks")).toBe(false);
      f.ctx.ui.openEditor({ id: "b", mode: "full" });
      expect(f.cmds.available("task.toggleSubtasks")).toBe(true);
    });
  });

  it("task.expandEditor needs an open compact editor and makes it full", () => {
    const f = setup({ tasks: [top("a", "a")] });
    expect(f.cmds.available("task.expandEditor")).toBe(false);
    expect(f.cmds.title("task.expandEditor")).toBe("Expand");
    f.cmds.run("task.open", { id: "a" });
    expect(f.cmds.available("task.expandEditor")).toBe(true);
    expect(f.cmds.run("task.expandEditor")).toBe("ran");
    expect(f.ctx.ui.openEditor).toHaveBeenLastCalledWith({ id: "a", mode: "full" });
    expect(f.cmds.available("task.expandEditor")).toBe(false);
  });

  it("task.closeEditor needs an open editor and closes it", () => {
    const f = setup({ tasks: [top("a", "a")] });
    expect(f.cmds.available("task.closeEditor")).toBe(false);
    expect(f.cmds.title("task.closeEditor")).toBe("Close");
    f.cmds.run("task.open", { id: "a" });
    expect(f.cmds.run("task.closeEditor")).toBe("ran");
    expect(f.ctx.ui.closeEditor).toHaveBeenCalledOnce();
    expect(f.cmds.available("task.closeEditor")).toBe(false);
  });
});

describe("subtask commands", () => {
  it("task.create with a parent appends to its children in its list and reopens a done parent chain in one step", () => {
    const f = setup({
      lists: [cl("w", "a")],
      tasks: [
        task("p", { listId: "w", sortKey: "a", status: DONE }),
        task("c", { listId: "w", parentTaskId: "p", sortKey: "a", status: DONE }),
        task("last", { listId: "w", parentTaskId: "c", sortKey: "m", status: T, deletedAt: ts(2) }),
      ],
    });
    // The list argument is ignored: a subtask's list is its parent's.
    expect(f.cmds.run("task.create", { title: "  New ", parentId: "c", listId: INBOX })).toBe("ran");
    expect(f.engine.calls).toHaveLength(1);
    const created = f.engine.tasks.get(f.engine.calls[0]![0]!.id)!;
    expect(created).toMatchObject({ title: "New", listId: "w", parentTaskId: "c", status: T });
    expect(created.sortKey > "m").toBe(true); // after the trashed last child too
    expect(f.engine.tasks.get("c")!.status).toBe(T);
    expect(f.engine.tasks.get("p")!.status).toBe(T);
    f.cmds.undo();
    expect(f.engine.tasks.has(created.id)).toBe(false);
    expect(f.engine.tasks.get("c")!.status).toBe(DONE);
    expect(f.engine.tasks.get("p")!.status).toBe(DONE);
  });

  it("task.create with a parent is unavailable for a missing or trashed parent and at depth 10", () => {
    const f = setup({ tasks: [top("dead", "a", { deletedAt: ts(2) }), top("d1", "b"), ...chainTasks(2, 10, "d1")] });
    expect(f.cmds.available("task.create", { title: "x", parentId: "nope" })).toBe(false);
    expect(f.cmds.available("task.create", { title: "x", parentId: "dead" })).toBe(false);
    expect(f.cmds.available("task.create", { title: "x", parentId: "d9" })).toBe(true);
    expect(f.cmds.available("task.create", { title: "x", parentId: "d10" })).toBe(false);
  });

  describe("task.newSubtask (add-subtask spec 2026-11-20)", () => {
    const NEW_SUBTASK = (parentId: string) => ({ kind: "newSubtask", parentId }) as const;

    it("is titled Add subtask, has no shortcut and is available on a live open task on home", () => {
      const f = setup({ tasks: [top("a", "a"), sub("c", "a", "a"), top("dead", "b", { deletedAt: ts(2) })] });
      expect(f.cmds.title("task.newSubtask", { id: "a" })).toBe("Add subtask");
      expect(f.cmds.meta("task.newSubtask").shortcut).toBeUndefined();
      expect(f.cmds.available("task.newSubtask", { id: "a" })).toBe(true);
      expect(f.cmds.available("task.newSubtask", { id: "c" })).toBe(true);
      expect(f.cmds.available("task.newSubtask", { id: "dead" })).toBe(false);
      expect(f.cmds.available("task.newSubtask", { id: "nope" })).toBe(false);
      f.ctx.ui.route.mockReturnValue({ name: "settings" });
      expect(f.cmds.available("task.newSubtask", { id: "a" })).toBe(false);
    });

    it("is unavailable on a done task and on a task at depth 10", () => {
      const f = setup({ tasks: [top("done", "a", { status: DONE }), top("d1", "b"), ...chainTasks(2, 10, "d1")] });
      expect(f.cmds.available("task.newSubtask", { id: "done" })).toBe(false);
      expect(f.cmds.available("task.newSubtask", { id: "d9" })).toBe(true);
      expect(f.cmds.available("task.newSubtask", { id: "d10" })).toBe(false);
      expect(f.cmds.run("task.newSubtask", { id: "d10" })).toBe("unavailable");
      expect(f.ctx.ui.focus).not.toHaveBeenCalled();
    });

    it("without an argument it acts on the selected task", () => {
      const f = setup({ tasks: [top("a", "a"), top("b", "b")] });
      expect(f.cmds.available("task.newSubtask")).toBe(false);
      f.ctx.ui.setSelection({ id: "b", surface: "sidebar", key: "t:b" });
      expect(f.cmds.available("task.newSubtask")).toBe(true);
      expect(f.cmds.run("task.newSubtask")).toBe("ran");
      expect(f.ctx.ui.focus).toHaveBeenLastCalledWith(NEW_SUBTASK("b"));
    });

    it("expands the list path, the collapsed ancestor tasks and the task, focuses its draft and is no undo step", () => {
      const f = setup({
        lists: [cl("a", "a"), cl("b", "a", { parentId: "a" })],
        tasks: [
          task("p", { listId: "b", sortKey: "a", status: T }),
          task("c", { listId: "b", parentTaskId: "p", sortKey: "a", status: T }),
          task("g", { listId: "b", parentTaskId: "c", sortKey: "a", status: T }),
          task("other", { listId: "b", sortKey: "b", status: T }),
        ],
      });
      for (const k of ["a", "b", "p", "c", "g", "other"]) f.ctx.view.collapsed.add(k);
      const out = commandDefs.find((c) => c.id === "task.newSubtask")!.run(f.ctx as unknown as CommandContext, { id: "c" } as never);
      expect(out).toEqual({ kind: "effect" });
      expect([...f.ctx.view.collapsed].sort()).toEqual(["g", "other"]); // the lists, the ancestor p and the task c
      expect(f.ctx.ui.focus).toHaveBeenLastCalledWith(NEW_SUBTASK("c"));
      expect(f.engine.calls).toHaveLength(0);
      expect(f.cmds.run("task.newSubtask", { id: "g" })).toBe("ran");
      expect(f.cmds.canUndo).toBe(false);
    });

    it("on the calendar's item it asks the editor for the new row, at that occurrence, and leaves the sidebar alone", () => {
      const f = setup({ tasks: [top("a", "a"), top("b", "b")] });
      f.ctx.view.collapsed.add("a");
      f.ctx.ui.setSelection({ id: "a", surface: "calendar", occurrence: "2026-11-20" });
      expect(f.cmds.run("task.newSubtask", { id: "a" })).toBe("ran"); // the card's menu
      expect(f.ctx.ui.openEditor).toHaveBeenLastCalledWith({ id: "a", occurrence: "2026-11-20", mode: "compact", subtask: true });
      f.ctx.ui.setSelection({ id: "b", surface: "calendar" });
      expect(f.cmds.run("task.newSubtask")).toBe("ran"); // ⌘K
      expect(f.ctx.ui.openEditor).toHaveBeenLastCalledWith({ id: "b", mode: "compact", subtask: true });
      f.ctx.ui.layout.mockReturnValue({ narrow: true, pane: "calendar" });
      f.cmds.run("task.newSubtask");
      expect(f.ctx.ui.openEditor).toHaveBeenLastCalledWith({ id: "b", mode: "full", subtask: true });
      expect(f.ctx.ui.focus).not.toHaveBeenCalled();
      expect(f.ctx.ui.showPane).not.toHaveBeenCalled();
      expect([...f.ctx.view.collapsed]).toEqual(["a"]);
      expect(f.cmds.canUndo).toBe(false);
    });

    it("unfolds the editor's subtask list it is about to add to; the sidebar's draft leaves it folded", () => {
      const f = setup({ tasks: [top("a", "a"), sub("c", "a", "a")] });
      f.ctx.view.collapsed.add(subtasksKey("a"));
      f.cmds.run("task.newSubtask", { id: "a" }); // the sidebar's
      expect([...f.ctx.view.collapsed]).toEqual([subtasksKey("a")]);
      f.ctx.ui.setSelection({ id: "a", surface: "calendar" });
      f.cmds.run("task.newSubtask", { id: "a" });
      expect([...f.ctx.view.collapsed]).toEqual([]);
    });

    it("narrow: shows the lists pane before the focus", () => {
      const f = setup({ tasks: [top("a", "a")] });
      f.ctx.ui.layout.mockReturnValue({ narrow: true, pane: "calendar" });
      const order: string[] = [];
      f.ctx.ui.showPane.mockImplementation(() => void order.push("pane"));
      f.ctx.ui.focus.mockImplementation(() => void order.push("focus"));
      f.cmds.run("task.newSubtask", { id: "a" });
      expect(f.ctx.ui.showPane).toHaveBeenCalledWith("lists");
      expect(order).toEqual(["pane", "focus"]);
    });
  });

  it("task.toggleDone on a parent completes three levels in one step; undo reopens all", () => {
    const f = setup({ tasks: [top("p", "a"), sub("c", "p", "a"), sub("g", "c", "a"), sub("done", "p", "b", { status: DONE })] });
    expect(f.cmds.run("task.toggleDone", { id: "p" })).toBe("ran");
    expect(f.engine.calls).toHaveLength(1);
    expect(f.engine.calls[0]!.map((m) => m.id).sort()).toEqual(["c", "g", "p"]); // the done child is not rewritten
    for (const id of ["p", "c", "g"]) expect(f.engine.tasks.get(id)!.status).toBe(DONE);
    f.cmds.undo();
    for (const id of ["p", "c", "g"]) expect(f.engine.tasks.get(id)!.status).toBe(T);
    expect(f.engine.tasks.get("done")!.status).toBe(DONE);
  });

  it("task.toggleDone reopening a subtask reopens its done ancestors in the same step", () => {
    const f = setup({
      tasks: [top("p", "a", { status: DONE }), sub("c", "p", "a", { status: DONE }), sub("g", "c", "a", { status: DONE })],
    });
    expect(f.cmds.run("task.toggleDone", { id: "g" })).toBe("ran");
    expect(f.engine.calls).toHaveLength(1);
    for (const id of ["p", "c", "g"]) expect(f.engine.tasks.get(id)!.status).toBe(T);
    f.cmds.undo();
    for (const id of ["p", "c", "g"]) expect(f.engine.tasks.get(id)!.status).toBe(DONE);
  });

  it("task.setDescription is one UPDATE of description_md with the session's coalesce key", () => {
    const f = setup({ tasks: [top("a", "a", { descriptionMd: "old" })] });
    expect(f.cmds.available("task.setDescription", { id: "a", md: "old", session: "s1" })).toBe(false);
    expect(f.cmds.available("task.setDescription", { id: "nope", md: "x", session: "s1" })).toBe(false);
    expect(f.cmds.available("task.setDescription", { id: "a", md: "new", session: "" })).toBe(false);
    const cmd = commandDefs.find((c) => c.id === "task.setDescription")!;
    const out = cmd.run(f.ctx as unknown as CommandContext, { id: "a", md: "new", session: "s1" } as never);
    expect(out).toMatchObject({ kind: "data", coalesce: "desc:a:s1" });
    expect((out as { mutations: { op: Op; mask?: { paths: string[] } }[] }).mutations).toHaveLength(1);
    expect(f.cmds.run("task.setDescription", { id: "a", md: "new", session: "s1" })).toBe("ran");
    expect(f.engine.calls[0]![0]).toMatchObject({ op: Op.UPDATE, id: "a" });
    expect(f.engine.calls[0]![0]!.mask?.paths).toEqual(["description_md"]);
    expect(f.engine.tasks.get("a")!.descriptionMd).toBe("new");
  });

  it("task.setDescription limit is 100 KB of UTF-8, not 100 K characters", () => {
    const f = setup({ tasks: [top("a", "a")] });
    const limit = 100 * 1024;
    expect(f.cmds.available("task.setDescription", { id: "a", md: "a".repeat(limit), session: "s" })).toBe(true);
    expect(f.cmds.available("task.setDescription", { id: "a", md: "a".repeat(limit + 1), session: "s" })).toBe(false);
    // 40 000 characters, 120 000 bytes.
    expect(f.cmds.available("task.setDescription", { id: "a", md: "€".repeat(40_000), session: "s" })).toBe(false);
    expect(f.cmds.available("task.setDescription", { id: "a", md: "€".repeat(34_000), session: "s" })).toBe(true);
  });

  it("task.setDescription saves of one session are one undo step that restores the text from before the first", () => {
    const f = setup({ tasks: [top("a", "a", { descriptionMd: "start" })] });
    f.cmds.run("task.setDescription", { id: "a", md: "one", session: "s1" });
    f.cmds.run("task.setDescription", { id: "a", md: "one two", session: "s1" });
    f.cmds.run("task.setDescription", { id: "a", md: "one two three", session: "s1" });
    expect(f.engine.calls).toHaveLength(3); // every save is sent
    f.cmds.undo();
    expect(f.engine.tasks.get("a")!.descriptionMd).toBe("start");
    expect(f.cmds.canUndo).toBe(false);
    f.cmds.redo();
    expect(f.engine.tasks.get("a")!.descriptionMd).toBe("one two three");
    // A new session is a new step.
    f.cmds.run("task.setDescription", { id: "a", md: "later", session: "s2" });
    f.cmds.undo();
    expect(f.engine.tasks.get("a")!.descriptionMd).toBe("one two three");
  });

  describe("task.setSchedule", () => {
    const berlin = (day: string, from: number, to: number): Schedule => ({
      kind: "timed",
      startAt: atWallTime(parseIsoDate(day), from, "Europe/Berlin"),
      endAt: atWallTime(parseIsoDate(day), to, "Europe/Berlin"),
      tz: "Europe/Berlin",
    });
    const allDay = (start: string, end = start): Schedule => ({ kind: "allDay", start, end });

    it("is one UPDATE of the schedule fields with the session's coalesce key", () => {
      const f = setup({ tasks: [top("a", "a")] });
      const a = { id: "a", schedule: allDay("2026-11-16"), session: "s1" };
      expect(f.cmds.title("task.setSchedule", a)).toBe("Set schedule");
      const cmd = commandDefs.find((c) => c.id === "task.setSchedule")!;
      const out = cmd.run(f.ctx as unknown as CommandContext, a as never);
      expect(out).toMatchObject({ kind: "data", coalesce: "sched:a:s1" });
      expect(f.cmds.run("task.setSchedule", a)).toBe("ran");
      expect(f.engine.calls[0]![0]!.mask?.paths).toEqual(["schedule_kind", "start_date", "end_date", "start_at", "end_at", "tz"]);
      expect(f.engine.tasks.get("a")).toMatchObject({ scheduleKind: ScheduleKind.ALL_DAY, startDate: "2026-11-16", endDate: "2026-11-16" });
    });

    it("is unavailable for a missing task, an empty session, an unchanged or an invalid schedule", () => {
      const f = setup({ tasks: [top("a", "a", { scheduleKind: ScheduleKind.ALL_DAY, startDate: "2026-11-16", endDate: "2026-11-16" })] });
      const ok = { id: "a", schedule: allDay("2026-11-17"), session: "s" };
      expect(f.cmds.available("task.setSchedule", ok)).toBe(true);
      expect(f.cmds.available("task.setSchedule", { ...ok, id: "nope" })).toBe(false);
      expect(f.cmds.available("task.setSchedule", { ...ok, session: "" })).toBe(false);
      expect(f.cmds.available("task.setSchedule", { ...ok, schedule: allDay("2026-11-16") })).toBe(false);
      // end before start, a timed end not after its start, a span past the planner's limits
      expect(f.cmds.available("task.setSchedule", { ...ok, schedule: allDay("2026-11-17", "2026-11-16") })).toBe(false);
      expect(f.cmds.available("task.setSchedule", { ...ok, schedule: berlin("2026-11-16", 600, 600) })).toBe(false);
      expect(f.cmds.available("task.setSchedule", { ...ok, schedule: allDay("2026-01-01", "2027-01-03") })).toBe(false);
      expect(f.cmds.run("task.setSchedule", { ...ok, schedule: berlin("2026-11-16", 660, 600) })).toBe("unavailable");
      expect(f.engine.calls).toHaveLength(0);
    });

    it("is unavailable for a trashed task", () => {
      const f = setup({ tasks: [top("a", "a", { deletedAt: ts(5) })] });
      expect(f.cmds.available("task.setSchedule", { id: "a", schedule: allDay("2026-11-16"), session: "s" })).toBe(false);
    });

    it("runs of one session are one undo step that restores the schedule from before the first", () => {
      const f = setup({ tasks: [top("a", "a", { scheduleKind: ScheduleKind.ALL_DAY, startDate: "2026-11-10", endDate: "2026-11-10" })] });
      f.cmds.run("task.setSchedule", { id: "a", schedule: allDay("2026-11-16"), session: "s1" });
      f.cmds.run("task.setSchedule", { id: "a", schedule: berlin("2026-11-16", 600, 660), session: "s1" });
      expect(f.engine.calls).toHaveLength(2); // every run is sent
      expect(f.engine.tasks.get("a")).toMatchObject({ scheduleKind: ScheduleKind.TIMED, tz: "Europe/Berlin", startDate: "" });
      f.cmds.undo();
      expect(f.engine.tasks.get("a")).toMatchObject({
        scheduleKind: ScheduleKind.ALL_DAY,
        startDate: "2026-11-10",
        endDate: "2026-11-10",
        tz: "",
      });
      expect(f.engine.tasks.get("a")!.startAt).toBeUndefined();
      expect(f.cmds.canUndo).toBe(false);
      f.cmds.redo();
      expect(f.engine.tasks.get("a")).toMatchObject({ scheduleKind: ScheduleKind.TIMED, tz: "Europe/Berlin" });
      // A new session is a new step.
      f.cmds.run("task.setSchedule", { id: "a", schedule: { kind: "none" }, session: "s2" });
      f.cmds.undo();
      expect(f.engine.tasks.get("a")!.scheduleKind).toBe(ScheduleKind.TIMED);
    });

    it("a backlog task becomes todo and undo puts it back in the backlog", () => {
      const f = setup({ tasks: [top("a", "a", { status: TaskStatus.BACKLOG, scheduleKind: ScheduleKind.NONE })] });
      f.cmds.run("task.setSchedule", { id: "a", schedule: allDay("2026-11-16"), session: "s1" });
      expect(f.engine.tasks.get("a")!.status).toBe(T);
      f.cmds.undo();
      expect(f.engine.tasks.get("a")).toMatchObject({ status: TaskStatus.BACKLOG, scheduleKind: ScheduleKind.NONE });
    });
  });

  it("task.indent moves a task under the previous open sibling, at the end of its children", () => {
    const f = setup({ tasks: [top("a", "a"), sub("a1", "a", "a"), top("d", "b", { status: DONE }), top("b", "c")] });
    expect(f.cmds.title("task.indent", { id: "b" })).toBe("Make subtask");
    expect(f.cmds.run("task.indent", { id: "b" })).toBe("ran"); // skips the done sibling d
    expect(f.engine.calls).toHaveLength(1);
    expect(f.engine.tasks.get("b")!.parentTaskId).toBe("a");
    expect(childIds(f, "a")).toEqual(["a1", "b"]);
    f.cmds.undo();
    expect(f.engine.tasks.get("b")!.parentTaskId).toBe("");
  });

  it("task.indent reopens a done chain above the new parent in the same step", () => {
    const f = setup({ tasks: [top("a", "a", { status: DONE }), sub("a1", "a", "a"), sub("x", "a", "b")] });
    expect(f.cmds.run("task.indent", { id: "x" })).toBe("ran");
    expect(f.engine.tasks.get("a")!.status).toBe(T);
    expect(f.engine.calls).toHaveLength(1);
    f.cmds.undo();
    expect(f.engine.tasks.get("a")!.status).toBe(DONE);
  });

  it("task.indent is unavailable for the first (open) sibling, after only done siblings, a missing task and depth 10", () => {
    const f = setup({ tasks: [top("d", "a", { status: DONE }), top("a", "b")] });
    expect(f.cmds.available("task.indent", { id: "a" })).toBe(false); // only a done sibling before it
    expect(f.cmds.available("task.indent", { id: "d" })).toBe(false); // first
    expect(f.cmds.available("task.indent", { id: "nope" })).toBe(false);
    // Two siblings at depth 10 (children of d9): y under x would be depth 11; one level up it is depth 10.
    const g = setup({ tasks: [top("t1", "a"), ...chainTasks(2, 9, "t1"), sub("x", "d9", "a"), sub("y", "d9", "b")] });
    expect(g.cmds.available("task.indent", { id: "y" })).toBe(false);
    const h = setup({ tasks: [top("t1", "a"), ...chainTasks(2, 8, "t1"), sub("x", "d8", "a"), sub("y", "d8", "b")] });
    expect(h.cmds.available("task.indent", { id: "y" })).toBe(true); // y becomes depth 10
  });

  it("task.outdent inserts right after the parent among the parent's siblings", () => {
    const f = setup({ tasks: [top("a", "a"), sub("b", "a", "a"), top("z", "b")] });
    expect(f.cmds.title("task.outdent", { id: "b" })).toBe("Move out");
    expect(f.cmds.run("task.outdent", { id: "b" })).toBe("ran");
    expect(f.engine.tasks.get("b")!.parentTaskId).toBe("");
    expect(taskIds(f, INBOX).filter((id) => ["a", "b", "z"].includes(id))).toEqual(["a", "b", "z"]);
    f.cmds.undo();
    expect(f.engine.tasks.get("b")!.parentTaskId).toBe("a");
  });

  it("task.outdent from depth 3 lands among the grandparent's children", () => {
    const f = setup({ tasks: [top("a", "a"), sub("b", "a", "a"), sub("c", "a", "b"), sub("g", "b", "a")] });
    expect(f.cmds.run("task.outdent", { id: "g" })).toBe("ran");
    expect(f.engine.tasks.get("g")!.parentTaskId).toBe("a");
    expect(childIds(f, "a")).toEqual(["b", "g", "c"]);
  });

  it("task.outdent is unavailable for a top-level or missing task", () => {
    const f = setup({ tasks: [top("a", "a")] });
    expect(f.cmds.available("task.outdent", { id: "a" })).toBe(false);
    expect(f.cmds.available("task.outdent", { id: "nope" })).toBe(false);
  });

  it("task.move into a parent counts its open children, rebalances over them and reopens a done parent", () => {
    const f = setup({
      // Closed subtasks hidden ("Hide completed subtasks"): the index counts the open children only.
      settings: [settings("s1", USER, { weekStart: 0, hideCompletedSubtasks: true })],
      tasks: [
        top("p", "a", { status: DONE }),
        sub("o1", "p", "a"),
        sub("d1", "p", "b", { status: DONE }),
        sub("o2", "p", "c"),
        top("x", "b"),
      ],
    });
    expect(f.cmds.run("task.move", { id: "x", listId: INBOX, parentId: "p", index: 1 })).toBe("ran"); // between o1 and o2
    expect(f.engine.calls).toHaveLength(1);
    expect(childIds(f, "p")).toEqual(["o1", "d1", "x", "o2"]);
    expect(f.engine.tasks.get("p")!.status).toBe(T);
    f.cmds.undo();
    expect(f.engine.tasks.get("x")!.parentTaskId).toBe("");
    expect(f.engine.tasks.get("p")!.status).toBe(DONE);
  });

  it("task.move into a parent whose siblings share a key rebalances the children, never a trashed one", () => {
    const f = setup({
      tasks: [top("p", "a"), sub("c1", "p", "m"), sub("c2", "p", "m"), sub("dead", "p", "m", { deletedAt: ts(3) }), top("x", "b")],
    });
    expect(f.cmds.run("task.move", { id: "x", listId: INBOX, parentId: "p", index: 1 })).toBe("ran");
    expect(f.engine.calls[0]!.map((m) => m.id)).not.toContain("dead");
    expect(childIds(f, "p")).toEqual(["c1", "x", "c2"]);
  });

  it("task.move is unavailable when canNest fails: own subtree, another list's parent, depth", () => {
    const f = setup({
      lists: [cl("w", "a")],
      tasks: [top("p", "a"), sub("c", "p", "a"), task("o", { listId: "w", sortKey: "a", status: T }), top("t1", "b"), ...chainTasks(2, 9, "t1")],
    });
    expect(f.cmds.available("task.move", { id: "p", listId: INBOX, parentId: "c", index: 0 })).toBe(false); // into its own child
    expect(f.cmds.available("task.move", { id: "p", listId: INBOX, parentId: "p", index: 0 })).toBe(false);
    expect(f.cmds.available("task.move", { id: "c", listId: INBOX, parentId: "o", index: 0 })).toBe(false); // o is in w
    expect(f.cmds.available("task.move", { id: "c", listId: "w", parentId: "o", index: 0 })).toBe(true);
    expect(f.cmds.available("task.move", { id: "p", listId: INBOX, parentId: "d9", index: 0 })).toBe(false); // p + c is 2 deep
    expect(f.cmds.available("task.move", { id: "c", listId: INBOX, parentId: "d9", index: 0 })).toBe(true);
    expect(f.cmds.available("task.move", { id: "c", listId: INBOX, parentId: null, index: 0 })).toBe(true); // a subtask to top level
  });

  it("task.outdent of a done subtask in a completed tree leaves the chain done", () => {
    const f = setup({
      tasks: [top("G", "a", { status: DONE }), sub("P", "G", "a", { status: DONE }), sub("g", "P", "a", { status: DONE })],
    });
    expect(f.cmds.run("task.outdent", { id: "g" })).toBe("ran");
    expect(f.engine.calls[0]!.map((m) => m.id)).toEqual(["g"]); // no status write
    expect(f.engine.tasks.get("g")!.parentTaskId).toBe("G");
    for (const id of ["G", "P", "g"]) expect(f.engine.tasks.get(id)!.status).toBe(DONE);
  });

  it("task.move of a done task under a done parent leaves the parent done", () => {
    const f = setup({ tasks: [top("p", "a", { status: DONE }), top("x", "b", { status: DONE })] });
    expect(f.cmds.run("task.move", { id: "x", listId: INBOX, parentId: "p", index: 0 })).toBe("ran");
    expect(f.engine.calls[0]!.map((m) => m.id)).toEqual(["x"]);
    expect(f.engine.tasks.get("p")!.status).toBe(DONE);
    expect(f.engine.tasks.get("x")!.parentTaskId).toBe("p");
  });

  it("task.move refuses a parent under its own grandchild", () => {
    const f = setup({ tasks: [top("p", "a"), sub("c", "p", "a"), sub("g", "c", "a")] });
    expect(f.cmds.available("task.move", { id: "p", listId: INBOX, parentId: "g", index: 0 })).toBe(false);
    expect(f.cmds.run("task.move", { id: "p", listId: INBOX, parentId: "g", index: 0 })).toBe("unavailable");
    expect(f.engine.calls).toHaveLength(0);
  });

  it("a backlog sibling is not an open row: it is neither counted by task.move nor an indent target", () => {
    const bk = TaskStatus.BACKLOG;
    const f = setup({ tasks: [top("a", "a"), top("bk", "b", { status: bk }), top("c", "c"), top("m", "d")] });
    expect(f.cmds.run("task.move", { id: "m", listId: INBOX, parentId: null, index: 1 })).toBe("ran"); // after a, the 2nd visible row is c
    expect(taskIds(f, INBOX)).toEqual(["a", "bk", "m", "c"]);
    const g = setup({ tasks: [top("a", "a"), top("bk", "b", { status: bk }), top("c", "c")] });
    g.cmds.run("task.indent", { id: "c" });
    expect(g.engine.tasks.get("c")!.parentTaskId).toBe("a"); // not the invisible backlog row
  });

  it("task.move of a subtask to top level appends in the list's order", () => {
    const f = setup({ tasks: [top("a", "a"), sub("s", "a", "a"), top("b", "b")] });
    expect(f.cmds.run("task.move", { id: "s", listId: INBOX, parentId: null, index: 1 })).toBe("ran");
    expect(f.engine.tasks.get("s")!.parentTaskId).toBe("");
    expect(taskIds(f, INBOX).indexOf("s")).toBeGreaterThan(taskIds(f, INBOX).indexOf("a"));
    expect(taskIds(f, INBOX).indexOf("s")).toBeLessThan(taskIds(f, INBOX).indexOf("b"));
  });

  it("R7-1: moving a parent to another list moves every descendant locally, and one undo restores all", () => {
    const f = setup({
      lists: [cl("w", "a")],
      tasks: [top("p", "a"), sub("c", "p", "a"), sub("g", "c", "a"), sub("g2", "c", "b", { deletedAt: ts(2) })],
    });
    expect(f.cmds.run("task.move", { id: "p", listId: "w", parentId: null, index: 0 })).toBe("ran");
    expect(f.engine.calls).toHaveLength(1);
    for (const id of ["p", "c", "g"]) expect(f.engine.tasks.get(id)!.listId).toBe("w");
    expect(f.engine.tasks.get("g2")!.listId).toBe(INBOX); // trashed rows are left alone
    f.cmds.undo();
    for (const id of ["p", "c", "g"]) expect(f.engine.tasks.get(id)!.listId).toBe(INBOX);
  });

  it("task.pickList on a subtask lands it top-level in the chosen list, with its own subtree", async () => {
    const f = setup({
      lists: [cl("w", "a")],
      tasks: [top("p", "a"), sub("s", "p", "a"), sub("g", "s", "a"), task("x", { listId: "w", sortKey: "a", status: T })],
    });
    expect(f.cmds.available("task.pickList", { id: "s" })).toBe(true);
    f.ctx.ui.pickList.mockResolvedValueOnce("w");
    expect(await done(f.cmds.run("task.pickList", { id: "s" }))).toEqual({ ok: true });
    expect(f.engine.tasks.get("s")).toMatchObject({ listId: "w", parentTaskId: "" });
    expect(f.engine.tasks.get("g")!.listId).toBe("w");
    expect(taskIds(f, "w").indexOf("s")).toBeGreaterThan(taskIds(f, "w").indexOf("x"));
    f.cmds.undo();
    expect(f.engine.tasks.get("s")).toMatchObject({ listId: INBOX, parentTaskId: "p" });
    expect(f.engine.tasks.get("g")!.listId).toBe(INBOX);
  });
});

/** Tasks `d<from>`..`d<to>`, each the child of the previous; `d<from>` is a child of `root`. */
function chainTasks(from: number, to: number, root: string): Task[] {
  const out: Task[] = [];
  for (let i = from; i <= to; i++) out.push(sub(`d${i}`, i === from ? root : `d${i - 1}`, "a"));
  return out;
}

// `linkId` needs real UUIDs for the pair a link is made from.
const U = (n: number) => `00000000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const [TA, TB, TDEAD, G1, G2, G3, GWORK, GGONE] = [U(1), U(2), U(3), U(11), U(12), U(13), U(14), U(15)];

describe("tag commands", () => {
  it("task.addTag with a name reuses a live tag case-insensitively: one link, no new tag", () => {
    const f = setup({ tasks: [top(TA, "a")], tags: [tg(GWORK, "Work")] });
    expect(f.cmds.run("task.addTag", { id: TA, name: "work" })).toBe("ran");
    expect(f.engine.calls).toHaveLength(1);
    expect(f.engine.calls[0]).toHaveLength(1);
    expect(f.engine.calls[0]![0]).toMatchObject({ entity: EntityKind.TASK_TAG, op: Op.CREATE });
    expect(tagIdsOf(f, TA)).toEqual([GWORK]);
    expect(f.engine.tags.size).toBe(1);
  });

  it("task.addTag with a new name creates the tag (next hue) and the link in one step", () => {
    const f = setup({ tasks: [top(TA, "a")], tags: [tg(G1, "old", { color: "blue" })] });
    expect(f.cmds.run("task.addTag", { id: TA, name: "  fresh " })).toBe("ran");
    expect(f.engine.calls).toHaveLength(1);
    expect(f.engine.calls[0]!.map((m) => m.entity)).toEqual([EntityKind.TAG, EntityKind.TASK_TAG]);
    const created = [...f.engine.tags.values()].find((t) => t.name === "fresh")!;
    expect(created.color).toBe("green");
    expect(tagIdsOf(f, TA)).toEqual([created.id]);
    f.cmds.undo();
    expect(f.engine.tags.has(created.id)).toBe(false);
    expect(tagIdsOf(f, TA)).toEqual([]);
  });

  it("task.addTag with a tag id links it; unavailable when already tagged, trashed or unknown", () => {
    const f = setup({
      tasks: [top(TA, "a"), top(TDEAD, "b", { deletedAt: ts(2) })],
      tags: [tg(G1, "one"), tg(G2, "two"), tg(GGONE, GGONE, { deletedAt: ts(2) })],
    });
    expect(f.cmds.available("task.addTag", { id: TA, tagId: G1 })).toBe(true);
    f.cmds.run("task.addTag", { id: TA, tagId: G1 });
    expect(f.cmds.available("task.addTag", { id: TA, tagId: G1 })).toBe(false);
    expect(f.cmds.available("task.addTag", { id: TA, name: "ONE" })).toBe(false); // already tagged via its name
    expect(f.cmds.available("task.addTag", { id: TA, tagId: GGONE })).toBe(false);
    expect(f.cmds.available("task.addTag", { id: TA, tagId: "nope" })).toBe(false);
    expect(f.cmds.available("task.addTag", { id: TDEAD, tagId: G2 })).toBe(false);
    expect(f.cmds.available("task.addTag", { id: "nope", tagId: G2 })).toBe(false);
  });

  it("task.addTag is unavailable for an invalid name", () => {
    const f = setup({ tasks: [top(TA, "a")] });
    expect(f.cmds.available("task.addTag", { id: TA, name: "two words" })).toBe(false);
    expect(f.cmds.available("task.addTag", { id: TA, name: "   " })).toBe(false);
    expect(f.cmds.available("task.addTag", { id: TA, name: "x".repeat(65) })).toBe(false);
    expect(f.cmds.available("task.addTag", { id: TA, name: "ok" })).toBe(true);
  });

  it("task.addTag titles: quoted for a typed name, plain for a known tag", () => {
    const f = setup({ tasks: [top(TA, "a")], tags: [tg(G1, "work")] });
    expect(f.cmds.title("task.addTag", { id: TA, name: "new" })).toBe('Add tag "new"');
    expect(f.cmds.title("task.addTag", { id: TA, tagId: G1 })).toBe("Add tag work");
  });

  it("task.addTag title shows the cleaned name, or the spelling of the tag it would reuse", () => {
    const f = setup({ tasks: [top(TA, "a")], tags: [tg(G1, "Work")] });
    expect(f.cmds.title("task.addTag", { id: TA, name: " fresh " })).toBe('Add tag "fresh"');
    expect(f.cmds.title("task.addTag", { id: TA, name: " work " })).toBe('Add tag "Work"');
  });

  it("task.removeTag purges the link; undo restores it; unavailable without a link", () => {
    const f = setup({ tasks: [top("a", "a")], tags: [tg("t1", "work")], taskTags: [taskTag("a", "t1")] });
    expect(f.cmds.title("task.removeTag", { id: "a", tagId: "t1" })).toBe("Remove tag work");
    expect(f.cmds.available("task.removeTag", { id: "a", tagId: "other" })).toBe(false);
    expect(f.cmds.run("task.removeTag", { id: "a", tagId: "t1" })).toBe("ran");
    expect(f.engine.calls[0]![0]).toMatchObject({ entity: EntityKind.TASK_TAG, op: Op.PURGE });
    expect(tagIdsOf(f, "a")).toEqual([]);
    f.cmds.undo();
    expect(tagIdsOf(f, "a")).toEqual(["t1"]);
    expect(f.cmds.available("task.removeTag", { id: "a", tagId: "t1" })).toBe(true);
  });

  it("task.retag swaps one tag for another in one step, skipping what is already so", () => {
    const f = setup({
      tasks: [top(TA, "a"), top(TB, "b")],
      tags: [tg(G1, "one"), tg(G2, "two"), tg(G3, "three")],
      taskTags: [taskTag(TA, G1), taskTag(TA, G3), taskTag(TB, G1), taskTag(TB, G2)],
    });
    expect(f.cmds.run("task.retag", { id: TA, from: G1, to: G2 })).toBe("ran");
    expect(f.engine.calls).toHaveLength(1);
    expect(tagIdsOf(f, TA)).toEqual([G2, G3]);
    // B already has "two": only the removal of "one" is written.
    expect(f.cmds.run("task.retag", { id: TB, from: G1, to: G2 })).toBe("ran");
    expect(f.engine.calls[1]).toHaveLength(1);
    expect(tagIdsOf(f, TB)).toEqual([G2]);
    f.cmds.undo();
    expect(tagIdsOf(f, TB)).toEqual([G1, G2]);
    f.cmds.undo();
    expect(tagIdsOf(f, TA)).toEqual([G1, G3]);
  });

  it("task.retag from No tags only adds; to null clears every tag; nothing to change is unavailable", () => {
    const f = setup({
      tasks: [top(TA, "a"), top(TB, "b")],
      tags: [tg(G1, "one"), tg(G2, "two")],
      taskTags: [taskTag(TB, G1), taskTag(TB, G2)],
    });
    expect(f.cmds.run("task.retag", { id: TA, from: null, to: G1 })).toBe("ran");
    expect(tagIdsOf(f, TA)).toEqual([G1]);
    expect(f.cmds.run("task.retag", { id: TB, from: G1, to: null })).toBe("ran");
    expect(f.engine.calls[1]).toHaveLength(2);
    expect(tagIdsOf(f, TB)).toEqual([]);
    f.cmds.undo();
    expect(tagIdsOf(f, TB)).toEqual([G1, G2]);
    expect(f.cmds.run("task.retag", { id: TA, from: null, to: G1 })).toBe("unavailable"); // already tagged
    expect(f.cmds.run("task.retag", { id: TA, from: null, to: null })).toBe("ran"); // clears G1
    expect(f.cmds.run("task.retag", { id: TA, from: null, to: null })).toBe("unavailable"); // nothing left
    expect(f.cmds.available("task.retag", { id: TA, from: null, to: "missing" })).toBe(false);
    expect(f.cmds.available("task.retag", { id: "nope", from: null, to: G1 })).toBe(false);
  });

  it("tag.startRename focuses the tag name of a live tag", () => {
    const f = setup({ tags: [tg("t1", "one"), tg("dead", "dead", { deletedAt: ts(2) })] });
    expect(f.cmds.available("tag.startRename", { id: "dead" })).toBe(false);
    expect(f.cmds.run("tag.startRename", { id: "t1" })).toBe("ran");
    expect(f.ctx.ui.focus).toHaveBeenCalledWith({ kind: "tagName", id: "t1" });
    expect(f.cmds.title("tag.startRename", { id: "t1" })).toBe("Rename tag");
  });

  it("tag.rename renames; unavailable for an invalid, unchanged or another live tag's name", () => {
    const f = setup({ tags: [tg("t1", "work"), tg("t2", "play"), tg("dead", "old", { deletedAt: ts(2) })] });
    expect(f.cmds.available("tag.rename", { id: "t2", name: "work" })).toBe(false);
    expect(f.cmds.available("tag.rename", { id: "t2", name: "WORK" })).toBe(false);
    expect(f.cmds.available("tag.rename", { id: "t2", name: "play" })).toBe(false);
    expect(f.cmds.available("tag.rename", { id: "t2", name: "two words" })).toBe(false);
    expect(f.cmds.available("tag.rename", { id: "t2", name: " " })).toBe(false);
    expect(f.cmds.available("tag.rename", { id: "dead", name: "x" })).toBe(false);
    expect(f.cmds.available("tag.rename", { id: "t2", name: "old" })).toBe(true); // a trashed tag's name is free
    expect(f.cmds.available("tag.rename", { id: "t1", name: "Work" })).toBe(true); // own name, other case
    expect(f.cmds.run("tag.rename", { id: "t2", name: " fun " })).toBe("ran");
    expect(f.engine.tags.get("t2")!.name).toBe("fun");
    expect(f.engine.calls[0]![0]!.mask?.paths).toEqual(["name"]);
    f.cmds.undo();
    expect(f.engine.tags.get("t2")!.name).toBe("play");
  });

  it("tag.rename is refused when any other live tag has the name, also with offline duplicates", () => {
    const f = setup({ tags: [tg("a", "work"), tg("b", "Work"), tg("c", "play")] });
    expect(f.cmds.available("tag.rename", { id: "a", name: "WORK" })).toBe(false); // b has it, though a is the lowest id
    expect(f.cmds.available("tag.rename", { id: "b", name: "work" })).toBe(false);
    expect(f.cmds.available("tag.rename", { id: "c", name: "work" })).toBe(false);
    expect(f.cmds.available("tag.rename", { id: "c", name: "fun" })).toBe(true);
  });

  it("tag.setColor writes the colour; the current hue is available but does nothing", () => {
    const f = setup({ tags: [tg("t1", "work", { color: "blue" })] });
    expect(f.cmds.title("tag.setColor", { id: "t1", color: "amber" })).toBe("Amber");
    expect(f.cmds.available("tag.setColor", { id: "t1", color: "blue" })).toBe(true);
    expect(f.cmds.run("tag.setColor", { id: "t1", color: "blue" })).toBe("unavailable");
    expect(f.cmds.run("tag.setColor", { id: "t1", color: "amber" })).toBe("ran");
    expect(f.engine.tags.get("t1")!.color).toBe("amber");
    expect(f.cmds.available("tag.setColor", { id: "nope", color: "amber" })).toBe(false);
    f.cmds.undo();
    expect(f.engine.tags.get("t1")!.color).toBe("blue");
  });

  it("tag.delete confirms with the live task count, then trashes the tag; undo restores it", async () => {
    const f = setup({
      tasks: [top("a", "a"), top("b", "b"), top("dead", "c", { deletedAt: ts(2) })],
      tags: [tg("t1", "work")],
      taskTags: [taskTag("a", "t1"), taskTag("b", "t1"), taskTag("dead", "t1")],
    });
    expect(commandDefs.find((c) => c.id === "tag.delete")!.danger).toBe(true);
    expect(commandDefs.find((c) => c.id === "tag.trash")!.internal).toBe(true);
    expect(await done(f.cmds.run("tag.delete", { id: "t1" }))).toEqual({ ok: true });
    expect(f.ctx.ui.confirm).toHaveBeenCalledWith({
      title: 'Delete tag "work"?',
      body: "It is removed from 2 tasks.",
      confirmLabel: "Delete",
      danger: true,
    });
    expect(f.engine.calls).toHaveLength(1);
    expect(f.engine.calls[0]![0]).toMatchObject({ entity: EntityKind.TAG, op: Op.DELETE, id: "t1" });
    expect(f.ctx.ui.notify).toHaveBeenCalledWith({ message: "Tag deleted", action: { label: "Undo", command: "app.undo" } });
    expect(f.engine.tags.get("t1")!.deletedAt).toBeDefined();
    expect(liveTagsOf(f.engine, "a")).toEqual([]);
    f.cmds.undo();
    expect(f.engine.tags.get("t1")!.deletedAt).toBeUndefined();
    expect(liveTagsOf(f.engine, "a").map((t) => t.id)).toEqual(["t1"]); // the task shows its tag again
  });

  it("tag.delete of a tag on no live task trashes it without asking: one step, an Undo notice", async () => {
    const f = setup({
      tasks: [top(TA, "a"), top(TDEAD, "b", { deletedAt: ts(2) })],
      tags: [tg(G1, "work")],
      taskTags: [taskTag(TDEAD, G1)], // only a trashed task carries it
    });
    expect(f.cmds.run("tag.delete", { id: G1 })).toBe("ran");
    expect(f.ctx.ui.confirm).not.toHaveBeenCalled();
    expect(f.engine.calls).toHaveLength(1);
    expect(f.engine.calls[0]![0]).toMatchObject({ entity: EntityKind.TAG, op: Op.DELETE, id: G1 });
    expect(f.ctx.ui.notify).toHaveBeenCalledWith({ message: "Tag deleted", action: { label: "Undo", command: "app.undo" } });
    f.cmds.undo();
    expect(f.engine.tags.get(G1)!.deletedAt).toBeUndefined();
  });

  it("tag.delete says '1 task' for one and writes nothing on a no", async () => {
    const f = setup({ tasks: [top("a", "a")], tags: [tg("t1", "work")], taskTags: [taskTag("a", "t1")] });
    f.ctx.ui.confirm.mockResolvedValueOnce(false);
    expect(await done(f.cmds.run("tag.delete", { id: "t1" }))).toEqual({ ok: false, error: "cancelled" });
    expect(f.engine.calls).toHaveLength(0);
    await done(f.cmds.run("tag.delete", { id: "t1" }));
    expect(f.ctx.ui.confirm).toHaveBeenLastCalledWith(expect.objectContaining({ body: "It is removed from 1 task." }));
  });

  it("tag.delete is unavailable for a missing or trashed tag; a tag trashed during the confirm is unavailable", async () => {
    const f = setup({
      tasks: [top("a", "a")],
      tags: [tg("t1", "work"), tg("dead", "d", { deletedAt: ts(2) })],
      taskTags: [taskTag("a", "t1")],
    });
    expect(f.cmds.available("tag.delete", { id: "dead" })).toBe(false);
    expect(f.cmds.available("tag.delete", { id: "nope" })).toBe(false);
    let answer!: (yes: boolean) => void;
    f.ctx.ui.confirm.mockReturnValue(new Promise<boolean>((r) => (answer = r)));
    const r = f.cmds.run("tag.delete", { id: "t1" });
    f.engine.tags.set("t1", tg("t1", "work", { deletedAt: ts(5) }));
    answer(true);
    expect(await done(r)).toEqual({ ok: false, error: "cancelled" });
    expect(f.engine.calls).toHaveLength(0);
  });

  it("sidebar.groupBy accepts tag", () => {
    const f = setup();
    expect(f.cmds.title("sidebar.groupBy", { by: "tag" })).toBe("Group by tag");
    expect(f.cmds.run("sidebar.groupBy", { by: "tag" })).toBe("ran");
    expect(f.ctx.view.groupBy).toBe("tag");
    expect(f.cmds.available("sidebar.groupBy", { by: "tag" })).toBe(false);
  });
});

describe("sign out", () => {
  it("signs out without a confirmation when nothing is pending", async () => {
    const f = setup();
    expect(await done(f.cmds.run("account.signOut"))).toEqual({ ok: true });
    expect(f.ctx.ui.confirm).not.toHaveBeenCalled();
    expect(f.signOut).toHaveBeenCalledOnce();
  });

  it("names the pending count and signs out after a yes", async () => {
    const f = setup();
    f.pending.n = 2;
    expect(await done(f.cmds.run("account.signOut"))).toEqual({ ok: true });
    expect(f.ctx.ui.confirm).toHaveBeenCalledWith({
      title: "Sign out?",
      body: "2 changes haven't synced yet and will be lost. Stay online until they sync to keep them.",
      confirmLabel: "Sign out anyway",
      danger: true,
    });
    expect(f.signOut).toHaveBeenCalledOnce();
  });

  it("uses the singular for one change", async () => {
    const f = setup();
    f.pending.n = 1;
    await done(f.cmds.run("account.signOut"));
    expect(f.ctx.ui.confirm.mock.calls[0]![0].body).toMatch(/^1 change hasn't synced yet/);
  });

  it("Cancel leaves the session alone", async () => {
    const f = setup();
    f.pending.n = 2;
    f.ctx.ui.confirm.mockResolvedValue(false);
    expect(await done(f.cmds.run("account.signOut"))).toEqual({ ok: false, error: "cancelled" });
    expect(f.signOut).not.toHaveBeenCalled();
  });

  it("M5d A17: files not uploaded yet ask first, alone or with unsynced changes", async () => {
    const f = setup();
    f.ctx.attachments.pending = 2;
    f.ctx.ui.confirm.mockResolvedValue(false);
    expect(await done(f.cmds.run("account.signOut"))).toEqual({ ok: false, error: "cancelled" });
    expect(f.ctx.ui.confirm).toHaveBeenCalledWith({
      title: "Sign out?",
      body: "2 files have not uploaded yet and will be lost.",
      confirmLabel: "Sign out anyway",
      danger: true,
    });
    expect(f.signOut).not.toHaveBeenCalled();
    f.ctx.attachments.pending = 1;
    f.pending.n = 3;
    f.ctx.ui.confirm.mockResolvedValue(true);
    expect(await done(f.cmds.run("account.signOut"))).toEqual({ ok: true });
    expect(f.ctx.ui.confirm.mock.calls[1]![0].body).toBe(
      "3 changes haven't synced yet and will be lost. Stay online until they sync to keep them. 1 file has not uploaded yet and will be lost.",
    );
    expect(f.signOut).toHaveBeenCalledOnce();
  });

  it("M5d A17: sign-out waits for the device store's count before deciding (final review: 0 before the effects read it)", async () => {
    const f = setup();
    let answer!: (n: number) => void;
    f.ctx.attachments.pendingUploads = () => new Promise((r) => (answer = r));
    f.ctx.ui.confirm.mockResolvedValue(false);
    const outcome = done(f.cmds.run("account.signOut"));
    await new Promise((r) => setTimeout(r, 0));
    expect(f.ctx.ui.confirm).not.toHaveBeenCalled();
    expect(f.signOut).not.toHaveBeenCalled();
    answer(1);
    expect(await outcome).toEqual({ ok: false, error: "cancelled" });
    expect(f.ctx.ui.confirm.mock.calls[0]![0].body).toBe("1 file has not uploaded yet and will be lost.");
    expect(f.signOut).not.toHaveBeenCalled();
  });

  it("M5d A17: signOutAll names files not uploaded yet", async () => {
    const f = setup();
    f.ctx.attachments.pending = 4;
    await done(f.cmds.run("account.signOutAll"));
    expect(f.ctx.ui.confirm.mock.calls[0]![0].body).toBe("You will be signed out on every device, and AI assistants will be disconnected. 4 files have not uploaded yet and will be lost.");
  });

  it("signOutAll always confirms", async () => {
    const f = setup();
    expect(await done(f.cmds.run("account.signOutAll"))).toEqual({ ok: true });
    expect(f.ctx.ui.confirm).toHaveBeenCalledWith({
      title: "Sign out of all devices?",
      body: "You will be signed out on every device, and AI assistants will be disconnected.",
      confirmLabel: "Sign out everywhere",
      danger: true,
    });
    expect(f.signOutAll).toHaveBeenCalledOnce();
  });

  it("signOutAll adds the unsynced sentence and honours Cancel", async () => {
    const f = setup();
    f.pending.n = 3;
    f.ctx.ui.confirm.mockResolvedValue(false);
    expect(await done(f.cmds.run("account.signOutAll"))).toEqual({ ok: false, error: "cancelled" });
    expect(f.ctx.ui.confirm.mock.calls[0]![0].body).toBe(
      "You will be signed out on every device, and AI assistants will be disconnected. 3 changes haven't synced yet and will be lost. Stay online until they sync to keep them.",
    );
    expect(f.signOutAll).not.toHaveBeenCalled();
  });
});

describe("password and providers", () => {
  it("changePassword notifies on success", async () => {
    const f = setup();
    expect(await done(f.cmds.run("account.changePassword", { current: "a", password: "b" }))).toEqual({ ok: true });
    expect(f.auth.changePassword).toHaveBeenCalledWith("a", "b");
    expect(f.ctx.ui.notify).toHaveBeenCalledWith({ message: "Password changed. Other devices were signed out." });
  });

  it("changePassword carries the error code and shows no notice", async () => {
    const f = setup();
    f.auth.changePassword.mockResolvedValue(fail("invalid_credentials"));
    expect(await done(f.cmds.run("account.changePassword", { current: "a", password: "b" }))).toEqual({
      ok: false,
      error: "invalid_credentials",
    });
    expect(f.ctx.ui.notify).not.toHaveBeenCalled();
  });

  it("link navigates the page to the provider start URL", () => {
    const f = setup();
    const assign = vi.fn();
    setAssignForTest(assign);
    expect(f.cmds.run("account.link", { provider: "github" })).toBe("ran");
    expect(f.auth.oauthStartUrl).toHaveBeenCalledWith("github", "link");
    expect(assign).toHaveBeenCalledWith("/api/auth/github/start?intent=link");
  });

  it("unlink confirms, unlinks, notifies and refreshes Me", async () => {
    const f = setup();
    expect(await done(f.cmds.run("account.unlink", { provider: "linkedin" }))).toEqual({ ok: true });
    expect(f.ctx.ui.confirm.mock.calls[0]![0]).toMatchObject({ title: "Unlink LinkedIn?", danger: true });
    expect(f.auth.unlink).toHaveBeenCalledWith("linkedin");
    expect(f.ctx.ui.notify).toHaveBeenCalledWith({ message: "LinkedIn unlinked" });
    expect(f.refreshMe).toHaveBeenCalledOnce();
  });

  it("unlink Cancel does nothing", async () => {
    const f = setup();
    f.ctx.ui.confirm.mockResolvedValue(false);
    expect(await done(f.cmds.run("account.unlink", { provider: "google" }))).toEqual({ ok: false, error: "cancelled" });
    expect(f.auth.unlink).not.toHaveBeenCalled();
  });

  it("unlink last_method is an error notice", async () => {
    const f = setup();
    f.auth.unlink.mockResolvedValue(fail("last_method"));
    expect(await done(f.cmds.run("account.unlink", { provider: "google" }))).toEqual({
      ok: false,
      error: "last_method",
    });
    expect(f.ctx.ui.notify).toHaveBeenCalledWith({ tone: "error", message: messageFor("last_method") });
    expect(f.refreshMe).not.toHaveBeenCalled();
  });

  it("titles name the provider", () => {
    const f = setup();
    expect(f.cmds.title("account.link", { provider: "github" })).toBe("Link GitHub");
    expect(f.cmds.title("account.unlink", { provider: "google" })).toBe("Unlink Google");
  });
});

describe("delete account", () => {
  it("requestDelete navigates to the dialog route", () => {
    const f = setup();
    f.cmds.run("account.requestDelete");
    expect(f.ctx.ui.navigate).toHaveBeenCalledWith({ name: "settings", dialog: "deleteAccount" });
  });

  it("sendDeleteCode forwards the outcome", async () => {
    const f = setup();
    expect(await done(f.cmds.run("account.sendDeleteCode"))).toEqual({ ok: true });
    f.auth.requestDelete.mockResolvedValue(fail("rate_limited"));
    expect(await done(f.cmds.run("account.sendDeleteCode"))).toEqual({ ok: false, error: "rate_limited" });
  });

  it("sendDeleteCode carries retryAfter of rate_limited", async () => {
    const f = setup();
    f.auth.requestDelete.mockResolvedValue({ ok: false, error: { code: "rate_limited", retryAfter: 42 } });
    expect(await done(f.cmds.run("account.sendDeleteCode"))).toEqual({
      ok: false,
      error: "rate_limited",
      retryAfter: 42,
    });
  });

  it("changePassword and unlink pass retryAfter on (the unlink notice names the wait)", async () => {
    const f = setup();
    const limited = { ok: false, error: { code: "rate_limited", retryAfter: 7 } };
    f.auth.changePassword.mockResolvedValue(limited);
    expect(await done(f.cmds.run("account.changePassword", { current: "a", password: "b" }))).toEqual({
      ok: false,
      error: "rate_limited",
      retryAfter: 7,
    });
    f.ctx.ui.confirm.mockResolvedValue(true);
    f.auth.unlink.mockResolvedValue(limited);
    expect(await done(f.cmds.run("account.unlink", { provider: "google" }))).toEqual({
      ok: false,
      error: "rate_limited",
      retryAfter: 7,
    });
    expect(f.ctx.ui.notify).toHaveBeenCalledWith({ tone: "error", message: messageFor("rate_limited", 7) });
  });

  it("confirmDelete forwards the code and the outcome", async () => {
    const f = setup();
    expect(await done(f.cmds.run("account.confirmDelete", { code: "123456" }))).toEqual({ ok: true });
    expect(f.deleteAccount).toHaveBeenCalledWith("123456");
    f.deleteAccount.mockResolvedValue(fail("invalid_code"));
    expect(await done(f.cmds.run("account.confirmDelete", { code: "000000" }))).toEqual({
      ok: false,
      error: "invalid_code",
    });
  });
});

describe("settings commands (ADR 0011)", () => {
  const row = (over: Partial<UserSettings> = {}) => settings("s1", USER, { weekStart: 0, ...over });

  it("titles", () => {
    const { cmds } = setup();
    expect(cmds.title("settings.weekStart", { day: 1 })).toBe("Week starts on Monday");
    expect(cmds.title("settings.weekStart", { day: 7 })).toBe("Week starts on Sunday");
    expect(cmds.title("settings.weekStart", { day: 0 })).toBe("Week start: locale default");
    expect(cmds.title("settings.timeFormat", { format: "24h" })).toBe("Time format: 24-hour");
    expect(cmds.title("settings.timeFormat", { format: "12h" })).toBe("Time format: 12-hour");
    expect(cmds.title("settings.timeFormat", { format: "locale" as "24h" })).toBe("Time format"); // no Locale default since 2026-12-15
    expect(cmds.title("settings.defaultDuration", { min: 60 })).toBe("Default duration: 1 h");
    expect(cmds.title("settings.defaultDuration", { min: 90 })).toBe("Default duration: 1 h 30 min");
    expect(cmds.title("settings.titleCase", { on: true })).toBe("Title case: on");
    expect(cmds.title("settings.titleCase", { on: false })).toBe("Title case: off");
  });

  it("is unavailable without a settings row; nothing is sent", () => {
    const f = setup();
    expect(f.cmds.available("settings.weekStart", { day: 1 })).toBe(false);
    expect(f.cmds.available("settings.timeFormat", { format: "24h" })).toBe(false);
    expect(f.cmds.available("settings.defaultDuration", { min: 30 })).toBe(false);
    expect(f.cmds.run("settings.weekStart", { day: 1 })).toBe("unavailable");
    expect(f.engine.calls).toHaveLength(0);
  });

  it("is unavailable for another user's row", () => {
    const f = setup({ settings: [settings("s2", "u2")] });
    expect(f.cmds.available("settings.weekStart", { day: 1 })).toBe(false);
  });

  it("is unavailable for invalid values", () => {
    const f = setup({ settings: [row()] });
    for (const day of [-1, 8, 1.5, Number.NaN]) expect(f.cmds.available("settings.weekStart", { day })).toBe(false);
    for (const min of [0, 4, 12, 1445, Number.NaN]) expect(f.cmds.available("settings.defaultDuration", { min })).toBe(false);
    expect(f.cmds.available("settings.timeFormat", { format: "bogus" as "24h" })).toBe(false);
    expect(f.cmds.available("settings.timeFormat", { format: "toString" as "24h" })).toBe(false);
    expect(f.cmds.run("settings.weekStart", { day: 9 })).toBe("unavailable");
    expect(f.engine.calls).toHaveLength(0);
  });

  it("settings.weekStart updates one field and is not undoable", () => {
    const f = setup({ settings: [row()] });
    expect(f.cmds.run("settings.weekStart", { day: 7 })).toBe("ran");
    expect(f.engine.settings.get("s1")?.weekStart).toBe(7);
    expect(f.engine.calls).toHaveLength(1);
    expect(f.engine.calls[0]![0]).toMatchObject({ op: Op.UPDATE, entity: EntityKind.USER_SETTINGS, id: "s1" });
    expect(f.engine.calls[0]![0]!.mask?.paths).toEqual(["week_start"]);
    expect(f.cmds.canUndo).toBe(false);
    expect(f.cmds.run("settings.weekStart", { day: 0 })).toBe("ran");
    expect(f.engine.settings.get("s1")?.weekStart).toBe(0);
  });

  it("the current value is available but does nothing", () => {
    const f = setup({ settings: [row({ weekStart: 1 })] });
    expect(f.cmds.available("settings.weekStart", { day: 1 })).toBe(true);
    expect(f.cmds.run("settings.weekStart", { day: 1 })).toBe("unavailable");
    expect(f.engine.calls).toHaveLength(0);
  });

  it("settings.timeFormat maps the choice to the enum", () => {
    const f = setup({ settings: [row()] });
    expect(f.cmds.run("settings.timeFormat", { format: "12h" })).toBe("ran");
    expect(f.engine.settings.get("s1")?.timeFormat).toBe(TimeFormat.H12);
    expect(f.cmds.run("settings.timeFormat", { format: "24h" })).toBe("ran");
    expect(f.engine.settings.get("s1")?.timeFormat).toBe(TimeFormat.H24);
    expect(f.cmds.available("settings.timeFormat", { format: "locale" as "24h" })).toBe(false);
    expect(f.engine.calls.map((c) => c[0]!.mask?.paths)).toEqual([["time_format"], ["time_format"]]);
    expect(f.cmds.canUndo).toBe(false);
  });

  it("settings.defaultDuration sets the minutes", () => {
    const f = setup({ settings: [row()] });
    expect(f.cmds.run("settings.defaultDuration", { min: 45 })).toBe("ran");
    expect(f.engine.settings.get("s1")?.defaultDurationMin).toBe(45);
    expect(f.engine.calls[0]![0]!.mask?.paths).toEqual(["default_duration_min"]);
    expect(f.cmds.canUndo).toBe(false);
  });

  it("settings.celebrations stores celebrations_off inverted, one masked UPDATE, not undoable; titled on / off", () => {
    const f = setup({ settings: [row()] });
    expect(f.cmds.title("settings.celebrations", { on: true })).toBe("Celebrations: on");
    expect(f.cmds.title("settings.celebrations", { on: false })).toBe("Celebrations: off");
    // On by default: "on" changes nothing.
    expect(f.cmds.run("settings.celebrations", { on: true })).toBe("unavailable");
    expect(f.cmds.run("settings.celebrations", { on: false })).toBe("ran");
    expect(f.engine.settings.get("s1")?.celebrationsOff).toBe(true);
    expect(f.engine.calls[0]![0]!.mask?.paths).toEqual(["celebrations_off"]);
    expect(f.cmds.canUndo).toBe(false);
    expect(f.cmds.run("settings.celebrations", { on: true })).toBe("ran");
    expect(f.engine.settings.get("s1")?.celebrationsOff).toBe(false);
    expect(setup().cmds.available("settings.celebrations", { on: false })).toBe(false);
  });

  it("settings.language offers Auto and every language by its own name, one masked UPDATE, not undoable", () => {
    const f = setup({ settings: [row()] });
    expect(f.cmds.title("settings.language", { language: "" })).toBe("Language: Auto");
    expect(f.cmds.title("settings.language", { language: "ru" })).toBe("Language: Русский");
    expect(f.cmds.variants("settings.language")).toHaveLength(LANGUAGES.length + 1);
    expect(f.cmds.run("settings.language", { language: "ru" })).toBe("ran");
    expect(f.engine.settings.get("s1")?.language).toBe("ru");
    expect(f.engine.calls[0]![0]!.mask?.paths).toEqual(["language"]);
    expect(f.cmds.canUndo).toBe(false);
    expect(f.cmds.available("settings.language", { language: "xx" as "ru" })).toBe(false);
    expect(setup().cmds.available("settings.language", { language: "ru" })).toBe(false);
  });

  it("settings.assistantsSee opens one page to AI assistants, one masked UPDATE, not undoable; both are closed at first", () => {
    const f = setup({ settings: [row()] });
    expect(f.cmds.title("settings.assistantsSee", { page: "money", on: true })).toBe("Money for assistants: on");
    expect(f.cmds.title("settings.assistantsSee", { page: "journal", on: false })).toBe("Journal for assistants: off");
    expect(f.cmds.run("settings.assistantsSee", { page: "money", on: false })).toBe("unavailable");
    expect(f.cmds.run("settings.assistantsSee", { page: "money", on: true })).toBe("ran");
    expect(f.engine.calls[0]![0]!.mask?.paths).toEqual(["assistants_money"]);
    expect(f.engine.settings.get("s1")).toMatchObject({ assistantsMoney: true, assistantsJournal: false });
    expect(f.cmds.run("settings.assistantsSee", { page: "journal", on: true })).toBe("ran");
    expect(f.engine.calls[1]![0]!.mask?.paths).toEqual(["assistants_journal"]);
    expect(f.cmds.canUndo).toBe(false);
    expect(setup().cmds.available("settings.assistantsSee", { page: "money", on: true })).toBe(false);
  });

  it("settings.tabNavigation stores tab_navigation_off inverted, one masked UPDATE, not undoable; titled on / off", () => {
    const f = setup({ settings: [row()] });
    expect(f.cmds.title("settings.tabNavigation", { on: true })).toBe("Tab navigation: on");
    expect(f.cmds.title("settings.tabNavigation", { on: false })).toBe("Tab navigation: off");
    // On by default: "on" changes nothing.
    expect(f.cmds.run("settings.tabNavigation", { on: true })).toBe("unavailable");
    expect(f.cmds.run("settings.tabNavigation", { on: false })).toBe("ran");
    expect(f.engine.settings.get("s1")?.tabNavigationOff).toBe(true);
    expect(f.engine.calls[0]![0]!.mask?.paths).toEqual(["tab_navigation_off"]);
    expect(f.cmds.canUndo).toBe(false);
    expect(f.cmds.run("settings.tabNavigation", { on: true })).toBe("ran");
    expect(f.engine.settings.get("s1")?.tabNavigationOff).toBe(false);
    expect(setup().cmds.available("settings.tabNavigation", { on: false })).toBe(false);
  });

  it("settings.deleteKey stores delete_needs_mod; a masked UPDATE, not undoable", () => {
    const f = setup({ settings: [row()] });
    expect(f.cmds.title("settings.deleteKey", { key: "mod" })).toBe(`Delete tasks with ${isApplePlatform() ? "⌘" : "Ctrl"} Delete`);
    expect(f.cmds.title("settings.deleteKey", { key: "plain" })).toBe("Delete tasks with Delete");
    // The bare key by default: that changes nothing.
    expect(f.cmds.run("settings.deleteKey", { key: "plain" })).toBe("unavailable");
    expect(f.cmds.run("settings.deleteKey", { key: "mod" })).toBe("ran");
    expect(f.engine.settings.get("s1")?.deleteNeedsMod).toBe(true);
    expect(f.engine.calls[0]![0]!.mask?.paths).toEqual(["delete_needs_mod"]);
    expect(f.cmds.canUndo).toBe(false);
    expect(f.cmds.available("settings.deleteKey", { key: "other" as "mod" })).toBe(false);
    expect(setup().cmds.available("settings.deleteKey", { key: "mod" })).toBe(false);
  });

  it("settings.mascot and settings.mascotSounds store their _off fields inverted, one masked UPDATE, not undoable; titled on / off", () => {
    const f = setup({ settings: [row()] });
    expect(f.cmds.title("settings.mascot", { on: true })).toBe("Mascot: on");
    expect(f.cmds.title("settings.mascot", { on: false })).toBe("Mascot: off");
    expect(f.cmds.title("settings.mascotSounds", { on: true })).toBe("Mascot sounds: on");
    expect(f.cmds.title("settings.mascotSounds", { on: false })).toBe("Mascot sounds: off");
    expect(f.cmds.variants("settings.mascot")).toEqual([{ on: true }, { on: false }]);
    expect(f.cmds.run("settings.mascot", { on: true })).toBe("unavailable");
    expect(f.cmds.run("settings.mascot", { on: false })).toBe("ran");
    expect(f.engine.settings.get("s1")?.mascotOff).toBe(true);
    expect(f.engine.calls[0]![0]!.mask?.paths).toEqual(["mascot_off"]);
    expect(f.cmds.run("settings.mascotSounds", { on: false })).toBe("ran");
    expect(f.engine.calls[1]![0]!.mask?.paths).toEqual(["mascot_sounds_off"]);
    expect(f.cmds.canUndo).toBe(false);
    expect(setup().cmds.available("settings.mascot", { on: false })).toBe(false);
  });

  it("settings.weeklyReport stores weekly_report_off inverted, one masked UPDATE, not undoable; titled on / off", () => {
    const f = setup({ settings: [row()] });
    expect(f.cmds.title("settings.weeklyReport", { on: true })).toBe("Weekly report e-mail: on");
    expect(f.cmds.title("settings.weeklyReport", { on: false })).toBe("Weekly report e-mail: off");
    expect(f.cmds.variants("settings.weeklyReport")).toEqual([{ on: true }, { on: false }]);
    expect(f.cmds.run("settings.weeklyReport", { on: true })).toBe("unavailable");
    expect(f.cmds.run("settings.weeklyReport", { on: false })).toBe("ran");
    expect(f.engine.settings.get("s1")?.weeklyReportOff).toBe(true);
    expect(f.engine.calls[0]![0]!.mask?.paths).toEqual(["weekly_report_off"]);
    expect(f.cmds.canUndo).toBe(false);
    expect(f.cmds.run("settings.weeklyReport", { on: true })).toBe("ran");
    expect(f.engine.settings.get("s1")?.weeklyReportOff).toBe(false);
    expect(setup().cmds.available("settings.weeklyReport", { on: false })).toBe(false);
  });

  it("settings.mascotLighting is titled by its lighting, offers Classic then Soft, one masked UPDATE, not undoable", () => {
    const f = setup({ settings: [row()] });
    expect(f.cmds.title("settings.mascotLighting", { lighting: "classic" })).toBe("Mascot lighting: Classic");
    expect(f.cmds.title("settings.mascotLighting", { lighting: "soft" })).toBe("Mascot lighting: Soft");
    expect(f.cmds.title("settings.mascotLighting", { lighting: "neon" as "soft" })).toBe("Mascot lighting");
    expect(f.cmds.variants("settings.mascotLighting")).toEqual([{ lighting: "classic" }, { lighting: "soft" }]);
    expect(f.cmds.run("settings.mascotLighting", { lighting: "soft" })).toBe("ran");
    expect(f.engine.calls[0]![0]!.mask?.paths).toEqual(["mascot_lighting"]);
    expect(f.cmds.canUndo).toBe(false);
    expect(f.cmds.available("settings.mascotLighting", { lighting: "neon" as "soft" })).toBe(false);
  });

  it("mascot.play is titled Play with mascot, focuses the mascot, writes nothing; unavailable while the mascot is off", () => {
    const f = setup({ settings: [row()] });
    expect(f.cmds.title("mascot.play")).toBe("Play with mascot");
    expect(f.cmds.available("mascot.play")).toBe(true);
    expect(f.cmds.run("mascot.play")).toBe("ran");
    expect(f.ctx.ui.focus).toHaveBeenCalledWith({ kind: "mascot" });
    expect(f.engine.calls).toHaveLength(0);
    expect(f.cmds.canUndo).toBe(false);
    expect(f.cmds.run("settings.mascot", { on: false })).toBe("ran");
    expect(f.cmds.available("mascot.play")).toBe(false);
  });

  it("settings.weather: titled by its mode, three variants, a masked UPDATE, not undoable; on with no place opens Settings → Weather", () => {
    const f = setup({ settings: [row()] });
    expect(f.cmds.title("settings.weather", { weather: "off" })).toBe("Weather: Off");
    expect(f.cmds.title("settings.weather", { weather: "day" })).toBe("Weather: By day");
    expect(f.cmds.title("settings.weather", { weather: "hours" })).toBe("Weather: By day and hour");
    expect(f.cmds.variants("settings.weather")).toEqual([{ weather: "off" }, { weather: "day" }, { weather: "hours" }]);
    expect(f.cmds.run("settings.weather", { weather: "day" })).toBe("ran");
    expect(f.engine.calls).toHaveLength(1);
    expect(f.engine.calls[0]![0]!.mask?.paths).toEqual(["weather"]);
    expect(f.ctx.ui.navigate).toHaveBeenCalledTimes(1);
    expect(f.ctx.ui.navigate).toHaveBeenCalledWith({ name: "settings", section: "weather" });
    expect(f.cmds.canUndo).toBe(false);
    expect(f.cmds.available("settings.weather", { weather: "rain" as "day" })).toBe(false);
  });

  it("settings.weather with a place set navigates nowhere; off never does", () => {
    const f = setup({ settings: [row({ weatherPlace: "Oslo, Norway", weatherLat: 59.91, weatherLon: 10.75 })] });
    expect(f.cmds.run("settings.weather", { weather: "hours" })).toBe("ran");
    expect(f.cmds.run("settings.weather", { weather: "off" })).toBe("ran");
    expect(f.ctx.ui.navigate).not.toHaveBeenCalled();
    const g = setup({ settings: [row()] });
    g.cmds.run("settings.weather", { weather: "off" });
    expect(g.ctx.ui.navigate).not.toHaveBeenCalled();
  });

  it("settings.temperatureUnit is titled by its unit, offers Auto, °C, °F, a masked UPDATE, not undoable", () => {
    const f = setup({ settings: [row()] });
    expect(f.cmds.title("settings.temperatureUnit", { unit: "auto" })).toBe("Temperature: Auto");
    expect(f.cmds.title("settings.temperatureUnit", { unit: "c" })).toBe("Temperature: °C");
    expect(f.cmds.title("settings.temperatureUnit", { unit: "f" })).toBe("Temperature: °F");
    expect(f.cmds.variants("settings.temperatureUnit")).toEqual([{ unit: "auto" }, { unit: "c" }, { unit: "f" }]);
    expect(f.cmds.run("settings.temperatureUnit", { unit: "f" })).toBe("ran");
    expect(f.engine.calls[0]![0]!.mask?.paths).toEqual(["temperature_unit"]);
    expect(f.cmds.canUndo).toBe(false);
  });

  it("settings.weatherPlace is internal: a valid place is one masked UPDATE, null clears; nothing is undoable", () => {
    const f = setup({ settings: [row()] });
    expect(f.cmds.meta("settings.weatherPlace").internal).toBe(true);
    expect(f.cmds.run("settings.weatherPlace", { place: { name: "Oslo, Norway", lat: 59.9139, lon: 10.7522 } })).toBe("ran");
    expect(f.engine.calls).toHaveLength(1);
    expect(f.engine.calls[0]![0]!.mask?.paths).toEqual(["weather_place", "weather_lat", "weather_lon"]);
    expect(f.engine.settings.get("s1")).toMatchObject({ weatherPlace: "Oslo, Norway", weatherLat: 59.91, weatherLon: 10.75 });
    expect(f.cmds.run("settings.weatherPlace", { place: null })).toBe("ran");
    expect(f.engine.settings.get("s1")).toMatchObject({ weatherPlace: "", weatherLat: 0, weatherLon: 0 });
    expect(f.cmds.canUndo).toBe(false);
  });

  it("weather.setPlace is an effect: opens Settings → Weather, writes nothing", () => {
    const f = setup({ settings: [row()] });
    expect(f.cmds.title("weather.setPlace")).toBe("Weather: Set place…");
    expect(f.cmds.run("weather.setPlace")).toBe("ran");
    expect(f.ctx.ui.navigate).toHaveBeenCalledWith({ name: "settings", section: "weather" });
    expect(f.engine.calls).toHaveLength(0);
  });

  it("settings.motto is internal, saves the normalised text as one undo step, nothing when unchanged", () => {
    const f = setup({ settings: [row({ motto: "first" })] });
    expect(f.cmds.meta("settings.motto").internal).toBe(true);
    expect(f.cmds.run("settings.motto", { text: " keep going " })).toBe("ran");
    expect(f.engine.settings.get("s1")?.motto).toBe("keep going");
    expect(f.engine.calls[0]![0]!.mask?.paths).toEqual(["motto"]);
    expect(f.cmds.canUndo).toBe(true);
    expect(f.cmds.run("app.undo")).toBe("ran");
    expect(f.engine.settings.get("s1")?.motto).toBe("first");
    expect(f.cmds.canUndo).toBe(false);
    // The current text again is no mutation and no step.
    const calls = f.engine.calls.length;
    f.cmds.run("settings.motto", { text: "first" });
    expect(f.engine.calls).toHaveLength(calls);
    expect(f.cmds.canUndo).toBe(false);
    expect(setup().cmds.available("settings.motto", { text: "x" })).toBe(false);
  });

  it("motto.edit is titled Edit motto, focuses the motto line (home first), writes nothing, absent on a narrow screen", () => {
    const f = setup({ settings: [row()] });
    expect(f.cmds.title("motto.edit")).toBe("Edit motto");
    expect(f.cmds.meta("motto.edit").internal).toBeUndefined();
    expect(f.cmds.available("motto.edit")).toBe(true);
    const order: string[] = [];
    f.ctx.ui.route.mockReturnValue({ name: "settings" });
    f.ctx.ui.navigate.mockImplementation(() => void order.push("navigate"));
    f.ctx.ui.focus.mockImplementation((t) => void order.push(t.kind));
    expect(f.cmds.run("motto.edit")).toBe("ran");
    expect(order).toEqual(["navigate", "motto"]);
    expect(f.ctx.ui.focus).toHaveBeenCalledWith({ kind: "motto" });
    expect(f.engine.calls).toHaveLength(0);
    expect(f.cmds.canUndo).toBe(false);
    f.ctx.ui.layout.mockReturnValue({ narrow: true, pane: "calendar" });
    expect(f.cmds.available("motto.edit")).toBe(false);
  });

  it("motto.edit shows a hidden motto line first: one masked UPDATE, not undoable", () => {
    const f = setup({ settings: [row({ mottoHidden: true })] });
    expect(f.cmds.run("motto.edit")).toBe("ran");
    expect(f.engine.settings.get("s1")?.mottoHidden).toBe(false);
    expect(f.engine.calls[0]![0]!.mask?.paths).toEqual(["motto_hidden"]);
    expect(f.ctx.ui.focus).toHaveBeenCalledWith({ kind: "motto" });
    expect(f.cmds.canUndo).toBe(false);
  });

  it("settings.showMotto stores motto_hidden inverted, one masked UPDATE, one undo step; titled Show / Hide motto", () => {
    const f = setup({ settings: [row({ motto: "keep going" })] });
    expect(f.cmds.title("settings.showMotto", { on: true })).toBe("Show motto");
    expect(f.cmds.title("settings.showMotto", { on: false })).toBe("Hide motto");
    // Shown by default: "show" changes nothing.
    expect(f.cmds.run("settings.showMotto", { on: true })).toBe("unavailable");
    expect(f.cmds.run("settings.showMotto", { on: false })).toBe("ran");
    expect(f.engine.settings.get("s1")?.mottoHidden).toBe(true);
    expect(f.engine.settings.get("s1")?.motto).toBe("keep going");
    expect(f.engine.calls[0]![0]!.mask?.paths).toEqual(["motto_hidden"]);
    // Owner, 2026-11-20: ⌘Z brings the line back.
    expect(f.cmds.canUndo).toBe(true);
    expect(f.cmds.run("app.undo")).toBe("ran");
    expect(f.engine.settings.get("s1")?.mottoHidden).toBe(false);
    expect(f.cmds.run("app.redo")).toBe("ran");
    expect(f.engine.settings.get("s1")?.mottoHidden).toBe(true);
    expect(f.cmds.run("settings.showMotto", { on: true })).toBe("ran");
    expect(f.engine.settings.get("s1")?.mottoHidden).toBe(false);
    expect(setup().cmds.available("settings.showMotto", { on: false })).toBe(false);
  });

  it("settings.showMotto hiding from the main screen says where the line comes back, with an Undo; nothing on show or in settings", () => {
    const f = setup({ settings: [row()] });
    f.cmds.run("settings.showMotto", { on: false });
    expect(f.ctx.ui.notify).toHaveBeenCalledTimes(1);
    expect(f.ctx.ui.notify).toHaveBeenCalledWith({
      message: "Motto hidden. Show it again in Settings.",
      action: { label: "Undo", command: "app.undo" },
    });
    f.cmds.run("settings.showMotto", { on: true });
    expect(f.ctx.ui.notify).toHaveBeenCalledTimes(1);
    vi.mocked(f.ctx.ui.route).mockReturnValue({ name: "settings" });
    f.cmds.run("settings.showMotto", { on: false });
    expect(f.engine.settings.get("s1")?.mottoHidden).toBe(true);
    expect(f.ctx.ui.notify).toHaveBeenCalledTimes(1);
  });

  it("settings.titleCase switches the preference on and off, one masked UPDATE, not undoable", () => {
    const f = setup({ settings: [row()] });
    expect(f.cmds.available("settings.titleCase", { on: true })).toBe(true);
    expect(f.cmds.run("settings.titleCase", { on: true })).toBe("ran");
    expect(f.engine.settings.get("s1")?.titleCase).toBe(true);
    expect(f.engine.calls[0]![0]).toMatchObject({ op: Op.UPDATE, entity: EntityKind.USER_SETTINGS, id: "s1" });
    expect(f.engine.calls[0]![0]!.mask?.paths).toEqual(["title_case"]);
    expect(f.cmds.canUndo).toBe(false);
    // The current value is offered but does nothing.
    expect(f.cmds.available("settings.titleCase", { on: true })).toBe(true);
    expect(f.cmds.run("settings.titleCase", { on: true })).toBe("unavailable");
    expect(f.engine.calls).toHaveLength(1);
    expect(f.cmds.run("settings.titleCase", { on: false })).toBe("ran");
    expect(f.engine.settings.get("s1")?.titleCase).toBe(false);
  });

  it("settings.titleCase is unavailable without a settings row and for a non-boolean", () => {
    const none = setup();
    expect(none.cmds.available("settings.titleCase", { on: true })).toBe(false);
    expect(none.cmds.run("settings.titleCase", { on: true })).toBe("unavailable");
    const f = setup({ settings: [row()] });
    expect(f.cmds.available("settings.titleCase", { on: "yes" as unknown as boolean })).toBe(false);
    expect(f.engine.calls).toHaveLength(0);
  });

  it("settings.theme offers a search-only row per catalog theme and sets the Single theme (one masked UPDATE, not undoable)", () => {
    const f = setup({ settings: [row()] });
    expect(f.cmds.variants("settings.theme")).toEqual([{ id: "light" }, { id: "dark" }, { id: "paper" }, { id: "blossom" }, { id: "mint" }, { id: "lavender" }, { id: "nordic" }, { id: "ann" }, { id: "espresso" }, { id: "christmas" }, { id: "halloween" }, { id: "olive" }, { id: "forest" }, { id: "oled" }, { id: "neon" }, { id: "midnight" }]);
    expect(f.cmds.meta("settings.theme").searchOnly).toBe(true);
    expect(f.cmds.title("settings.theme", { id: "dark" })).toBe("Theme: Dark");
    expect(f.cmds.title("settings.theme", { id: "nope" })).toBe("Theme");
    expect(f.cmds.keywords("settings.theme", { id: "dark" })).toEqual(expect.arrayContaining(["theme", "appearance", "default", "dark"]));
    expect(f.cmds.run("settings.theme", { id: "dark" })).toBe("ran");
    expect(f.engine.calls).toHaveLength(1);
    expect(f.engine.calls[0]![0]!.mask?.paths).toEqual(["theme"]);
    expect(f.engine.settings.get("s1")?.theme).toBe("dark");
    expect(f.cmds.canUndo).toBe(false);
  });

  it("settings.theme is unavailable for an unknown theme or without a row", () => {
    expect(setup({ settings: [row()] }).cmds.run("settings.theme", { id: "nope" })).toBe("unavailable");
    expect(setup().cmds.available("settings.theme", { id: "dark" })).toBe(false);
  });

  it("settings.themeMatchSystem clears a Single theme, unavailable when already Match system", () => {
    expect(setup({ settings: [row()] }).cmds.available("settings.themeMatchSystem")).toBe(false);
    const f = setup({ settings: [row({ theme: "dark" })] });
    expect(f.cmds.title("settings.themeMatchSystem")).toBe("Theme: Match system");
    expect(f.cmds.meta("settings.themeMatchSystem").searchOnly).toBe(true);
    expect(f.cmds.run("settings.themeMatchSystem")).toBe("ran");
    expect(f.engine.settings.get("s1")?.theme).toBe("");
    expect(f.cmds.canUndo).toBe(false);
  });

  it("settings.themeLight / themeDark offer the themes of their scheme; on a Single theme a pick also switches to Match system", () => {
    const f = setup({ settings: [row({ theme: "dark" })] });
    expect(f.cmds.variants("settings.themeLight")).toEqual([{ id: "light" }, { id: "paper" }, { id: "blossom" }, { id: "mint" }, { id: "lavender" }, { id: "nordic" }, { id: "ann" }]);
    expect(f.cmds.variants("settings.themeDark")).toEqual([{ id: "dark" }, { id: "espresso" }, { id: "christmas" }, { id: "halloween" }, { id: "olive" }, { id: "forest" }, { id: "oled" }, { id: "neon" }, { id: "midnight" }]);
    expect(f.cmds.meta("settings.themeLight").searchOnly).toBe(true);
    expect(f.cmds.meta("settings.themeDark").searchOnly).toBe(true);
    expect(f.cmds.title("settings.themeLight", { id: "light" })).toBe("Light mode theme: Light");
    expect(f.cmds.title("settings.themeDark", { id: "dark" })).toBe("Dark mode theme: Dark");
    expect(f.cmds.available("settings.themeDark", { id: "light" })).toBe(false);
    expect(f.cmds.available("settings.themeLight", { id: "dark" })).toBe(false);
    expect(f.cmds.run("settings.themeLight", { id: "light" })).toBe("ran");
    expect([...f.engine.calls[0]![0]!.mask!.paths].sort()).toEqual(["theme", "theme_light"]);
    expect(f.engine.settings.get("s1")).toMatchObject({ theme: "", themeLight: "light" });
    expect(f.cmds.canUndo).toBe(false);
  });

  it("onboarding.open is titled Welcome tour, shows the onboarding overlay and writes nothing; it needs the settings row", () => {
    const f = setup({ settings: [row()] });
    expect(f.cmds.title("onboarding.open")).toBe("Welcome tour");
    expect(f.cmds.run("onboarding.open")).toBe("ran");
    expect(f.ctx.ui.showOverlay).toHaveBeenCalledWith("onboarding");
    expect(f.engine.calls).toHaveLength(0);
    expect(setup().cmds.available("onboarding.open")).toBe(false);
  });

  it("billing.offerShown is internal, one masked UPDATE setting lifetime_offer_seen, not undoable, and a no-op once set", () => {
    const f = setup({ settings: [row()] });
    expect(f.cmds.meta("billing.offerShown").internal).toBe(true);
    expect(f.cmds.run("billing.offerShown")).toBe("ran");
    expect(f.engine.settings.get("s1")?.lifetimeOfferSeen).toBe(true);
    expect(f.engine.calls[0]![0]!.mask?.paths).toEqual(["lifetime_offer_seen"]);
    expect(f.cmds.canUndo).toBe(false);
    expect(f.cmds.run("billing.offerShown")).not.toBe("ran");
    expect(f.engine.calls).toHaveLength(1);
    expect(setup().cmds.available("billing.offerShown")).toBe(false);
  });

  it("onboarding.done is internal, one masked UPDATE clearing onboarding_pending, not undoable, and a no-op once done", () => {
    const f = setup({ settings: [row({ onboardingPending: true })] });
    expect(f.cmds.meta("onboarding.done").internal).toBe(true);
    expect(f.cmds.run("onboarding.done")).toBe("ran");
    expect(f.engine.settings.get("s1")?.onboardingPending).toBe(false);
    expect(f.engine.calls[0]![0]!.mask?.paths).toEqual(["onboarding_pending"]);
    expect(f.cmds.canUndo).toBe(false);
    expect(f.cmds.run("onboarding.done")).not.toBe("ran");
    expect(f.engine.calls).toHaveLength(1);
  });

  it("theme.pick opens the theme window on a wide screen, Settings → Appearance on a narrow one", () => {
    const f = setup();
    expect(f.cmds.title("theme.pick")).toBe("Choose theme…");
    expect(f.cmds.run("theme.pick")).toBe("ran");
    expect(f.ctx.ui.showOverlay).toHaveBeenCalledWith("themes");
    f.ctx.ui.layout.mockReturnValue({ narrow: true, pane: "lists" });
    f.cmds.run("theme.pick");
    expect(f.ctx.ui.navigate).toHaveBeenLastCalledWith({ name: "settings", section: "appearance" });
  });

  it("theme.pick never opens the window under a modal: over Settings it shows Appearance, over the full editor it closes it first", () => {
    const f = setup();
    f.ctx.ui.route.mockReturnValue({ name: "settings", section: "tasks" });
    f.cmds.run("theme.pick");
    expect(f.ctx.ui.navigate).toHaveBeenLastCalledWith({ name: "settings", section: "appearance" });
    expect(f.ctx.ui.showOverlay).not.toHaveBeenCalled();
    f.ctx.ui.route.mockReturnValue({ name: "home" });
    f.ctx.ui.editor.mockReturnValue({ id: "t1", mode: "full" });
    f.cmds.run("theme.pick");
    expect(f.ctx.ui.closeEditor).toHaveBeenCalledTimes(1);
    expect(f.ctx.ui.showOverlay).toHaveBeenLastCalledWith("themes");
  });

  it("settings.completionSound is titled by its sound and offers the three, in order", () => {
    const { cmds } = setup();
    // Without a valid sound (the palette's command list) the title is the bare name.
    expect(cmds.title("settings.completionSound", { sound: "loud" as "glass" })).toBe("Completion sound");
    expect(cmds.title("settings.completionSound", { sound: "bubble" })).toBe("Completion sound: Bubble");
    expect(cmds.title("settings.completionSound", { sound: "glass" })).toBe("Completion sound: Glass");
    expect(cmds.title("settings.completionSound", { sound: "off" })).toBe("Completion sound: Off");
    expect(cmds.variants("settings.completionSound")).toEqual([{ sound: "bubble" }, { sound: "glass" }, { sound: "off" }]);
  });

  it("settings.cursorSize is titled by its choice, offers Off through Big in order, one masked UPDATE, not undoable", () => {
    const f = setup({ settings: [row()] });
    expect(f.cmds.title("settings.cursorSize", { size: "huge" as "big" })).toBe("Cursor");
    expect(f.cmds.title("settings.cursorSize", { size: "off" })).toBe("Cursor: Off");
    expect(f.cmds.title("settings.cursorSize", { size: "small" })).toBe("Cursor: Small");
    expect(f.cmds.title("settings.cursorSize", { size: "medium" })).toBe("Cursor: Medium");
    expect(f.cmds.title("settings.cursorSize", { size: "big" })).toBe("Cursor: Big");
    expect(f.cmds.variants("settings.cursorSize")).toEqual([{ size: "off" }, { size: "small" }, { size: "medium" }, { size: "big" }]);
    expect(f.cmds.run("settings.cursorSize", { size: "big" })).toBe("ran");
    expect(f.engine.calls[0]![0]!.mask?.paths).toEqual(["cursor_size"]);
    expect(f.cmds.run("settings.cursorSize", { size: "off" })).toBe("ran");
    expect(f.engine.calls[1]![0]!.mask?.paths).toEqual(["cursor_size"]);
    expect(f.cmds.canUndo).toBe(false);
    expect(f.cmds.available("settings.cursorSize", { size: "huge" as "big" })).toBe(false);
    expect(setup().cmds.available("settings.cursorSize", { size: "small" })).toBe(false);
  });

  it("settings.appIcon is titled by its style, offers the three in order, one masked UPDATE, not undoable", () => {
    const f = setup({ settings: [row()] });
    expect(f.cmds.title("settings.appIcon", { style: "glossy" as "plastic" })).toBe("App icon");
    expect(f.cmds.title("settings.appIcon", { style: "plastic" })).toBe("App icon: Minimal");
    expect(f.cmds.title("settings.appIcon", { style: "realistic" })).toBe("App icon: Realistic");
    expect(f.cmds.title("settings.appIcon", { style: "standard" })).toBe("App icon: Standard");
    expect(f.cmds.variants("settings.appIcon")).toEqual([{ style: "plastic" }, { style: "realistic" }, { style: "standard" }]);
    expect(f.cmds.run("settings.appIcon", { style: "realistic" })).toBe("ran");
    expect(f.engine.calls[0]![0]!.mask?.paths).toEqual(["app_icon"]);
    expect(f.cmds.canUndo).toBe(false);
    expect(f.cmds.available("settings.appIcon", { style: "glossy" as "plastic" })).toBe(false);
    expect(setup().cmds.available("settings.appIcon", { style: "plastic" })).toBe(false);
  });

  it("settings.completionSound is unavailable without a settings row and for an unknown sound", () => {
    const none = setup();
    expect(none.cmds.available("settings.completionSound", { sound: "glass" })).toBe(false);
    expect(none.cmds.run("settings.completionSound", { sound: "glass" })).toBe("unavailable");
    expect(none.ctx.ui.previewSound).not.toHaveBeenCalled();
    const f = setup({ settings: [row()] });
    expect(f.cmds.available("settings.completionSound", { sound: "loud" as "glass" })).toBe(false);
    expect(f.cmds.run("settings.completionSound", { sound: "loud" as "glass" })).toBe("unavailable");
    expect(f.engine.calls).toHaveLength(0);
    expect(f.ctx.ui.previewSound).not.toHaveBeenCalled();
  });

  it("settings.completionSound sets the preference (one masked UPDATE, not undoable) and previews the sound", () => {
    const f = setup({ settings: [row({ completionSound: CompletionSound.BUBBLE })] });
    expect(f.cmds.run("settings.completionSound", { sound: "glass" })).toBe("ran");
    expect(f.engine.settings.get("s1")?.completionSound).toBe(CompletionSound.GLASS);
    expect(f.engine.calls).toHaveLength(1);
    expect(f.engine.calls[0]![0]).toMatchObject({ op: Op.UPDATE, entity: EntityKind.USER_SETTINGS, id: "s1" });
    expect(f.engine.calls[0]![0]!.mask?.paths).toEqual(["completion_sound"]);
    expect(f.cmds.canUndo).toBe(false);
    expect(f.ctx.ui.previewSound).toHaveBeenCalledTimes(1);
    expect(f.ctx.ui.previewSound).toHaveBeenCalledWith("glass");
  });

  it("settings.completionSound Off sets it silently", () => {
    const f = setup({ settings: [row({ completionSound: CompletionSound.BUBBLE })] });
    expect(f.cmds.run("settings.completionSound", { sound: "off" })).toBe("ran");
    expect(f.engine.settings.get("s1")?.completionSound).toBe(CompletionSound.OFF);
    expect(f.ctx.ui.previewSound).not.toHaveBeenCalled();
    expect(f.cmds.canUndo).toBe(false);
  });

  it("settings.completionSound on the current sound only previews it", () => {
    const f = setup({ settings: [row({ completionSound: CompletionSound.BUBBLE })] });
    expect(f.cmds.available("settings.completionSound", { sound: "bubble" })).toBe(true);
    f.cmds.run("settings.completionSound", { sound: "bubble" });
    expect(f.ctx.ui.previewSound).toHaveBeenCalledWith("bubble");
    expect(f.engine.calls).toHaveLength(0);
    expect(f.cmds.canUndo).toBe(false);
  });

  it("⌘Z after a rename and a preference undoes the rename", () => {
    const f = setup({ tasks: [task("a", { listId: INBOX, title: "A" })], settings: [row()] });
    f.cmds.run("task.rename", { id: "a", title: "B" });
    f.cmds.run("settings.weekStart", { day: 7 });
    f.cmds.run("app.undo");
    expect(f.engine.tasks.get("a")!.title).toBe("A");
    expect(f.engine.settings.get("s1")?.weekStart).toBe(7);
  });
});

describe("M4a: palette, shortcuts and navigation commands", () => {
  it("app.palette and app.shortcuts open their overlay and are unavailable while it is open", () => {
    const f = setup();
    expect(f.cmds.title("app.palette")).toBe("Command palette");
    expect(f.cmds.title("app.shortcuts")).toBe("Keyboard shortcuts");
    expect(f.cmds.meta("app.palette").shortcut).toBe("mod+k");
    expect(f.cmds.meta("app.shortcuts").shortcut).toBe("?");
    expect(f.cmds.available("app.palette")).toBe(true);
    expect(f.cmds.run("app.palette")).toBe("ran");
    expect(f.ctx.ui.showOverlay).toHaveBeenLastCalledWith("palette");
    expect(f.cmds.available("app.palette")).toBe(false);
    expect(f.cmds.run("app.palette")).toBe("unavailable");
    // the other overlay stays reachable: showing one replaces the other
    expect(f.cmds.available("app.shortcuts")).toBe(true);
    expect(f.cmds.run("app.shortcuts")).toBe("ran");
    expect(f.ctx.ui.showOverlay).toHaveBeenLastCalledWith("shortcuts");
    expect(f.cmds.available("app.shortcuts")).toBe(false);
    expect(f.cmds.available("app.palette")).toBe(true);
    expect(f.engine.calls).toHaveLength(0);
    expect(f.cmds.canUndo).toBe(false);
  });

  it("the shortcuts run them", () => {
    const f = setup();
    const e = (key: string, extra: object = {}) => ({ key, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, preventDefault: vi.fn(), target: null, ...extra });
    expect(f.cmds.handleKey(e("k", { ctrlKey: true }))).toBe(true);
    expect(f.ctx.ui.showOverlay).toHaveBeenLastCalledWith("palette");
    expect(f.cmds.handleKey(e("?", { shiftKey: true }))).toBe(true);
    expect(f.ctx.ui.showOverlay).toHaveBeenLastCalledWith("shortcuts");
  });

  describe("nav.inbox and list.reveal", () => {
    const tree = () =>
      setup({
        lists: [
          list("a", { name: "A", sortKey: "a" }),
          list("b", { name: "B", parentId: "a", sortKey: "a" }),
          list("c", { name: "C", parentId: "b", sortKey: "a" }),
          list("gone", { name: "Gone", sortKey: "b", deletedAt: ts(5) }),
        ],
      });

    it("nav.inbox is titled Go to Inbox, has the shortcut g i and needs a known Inbox", () => {
      const f = setup();
      expect(f.cmds.title("nav.inbox")).toBe("Go to Inbox");
      expect(f.cmds.meta("nav.inbox").shortcut).toBe("g i");
      expect(f.cmds.available("nav.inbox")).toBe(true);
      expect(setup({ inbox: false }).cmds.available("nav.inbox")).toBe(false);
    });

    it("reveals the Inbox: target, row focus, nothing written", () => {
      const f = setup();
      expect(f.cmds.run("nav.inbox")).toBe("ran");
      expect(f.ctx.view.targetListId).toBe(INBOX);
      expect(f.ctx.ui.focus).toHaveBeenCalledWith({ kind: "listRow", id: INBOX });
      expect(f.ctx.ui.navigate).not.toHaveBeenCalled();
      expect(f.ctx.ui.showPane).not.toHaveBeenCalled();
      expect(f.engine.calls).toHaveLength(0);
      expect(f.cmds.canUndo).toBe(false);
    });

    it("from settings, narrow and in Tag mode: navigate, pane, grouping, ancestors, target, focus in that order", () => {
      const f = tree();
      f.ctx.ui.route.mockReturnValue({ name: "settings" });
      f.ctx.ui.layout.mockReturnValue({ narrow: true, pane: "calendar" });
      f.ctx.view.groupBy = "tag";
      f.ctx.view.collapsed.add("a");
      f.ctx.view.collapsed.add("b");
      f.ctx.view.collapsed.add("c");
      const order: string[] = [];
      f.ctx.ui.navigate.mockImplementation(() => void order.push("navigate"));
      f.ctx.ui.showPane.mockImplementation(() => void order.push("pane"));
      const setGroupBy = f.ctx.view.setGroupBy.bind(f.ctx.view);
      f.ctx.view.setGroupBy = (g) => (order.push("groupBy"), setGroupBy(g));
      const expand = f.ctx.view.expand.bind(f.ctx.view);
      f.ctx.view.expand = (k) => (order.push(`expand:${k}`), expand(k));
      const setTarget = f.ctx.view.setTarget.bind(f.ctx.view);
      f.ctx.view.setTarget = (l, p) => (order.push("target"), setTarget(l, p));
      f.ctx.ui.focus.mockImplementation(() => void order.push("focus"));

      expect(f.cmds.run("list.reveal", { id: "c" })).toBe("ran");
      expect(f.ctx.ui.navigate).toHaveBeenCalledWith({ name: "home" });
      expect(f.ctx.ui.showPane).toHaveBeenCalledWith("lists");
      expect(f.ctx.view.groupBy).toBe("list");
      expect([...f.ctx.view.collapsed]).toEqual(["c"]); // the ancestors a and b opened, not c itself
      expect(f.ctx.view.targetListId).toBe("c");
      expect(f.ctx.ui.focus).toHaveBeenCalledWith({ kind: "listRow", id: "c" });
      expect(order.filter((x) => !x.startsWith("expand:"))).toEqual(["navigate", "pane", "groupBy", "target", "focus"]);
      expect(order.filter((x) => x.startsWith("expand:")).sort()).toEqual(["expand:a", "expand:b"]);
      const expands = order.map((x, i) => (x.startsWith("expand:") ? i : -1)).filter((i) => i >= 0);
      expect(Math.min(...expands)).toBeGreaterThan(order.indexOf("groupBy"));
      expect(Math.max(...expands)).toBeLessThan(order.indexOf("target"));
      expect(f.engine.calls).toHaveLength(0);
    });

    it("leaves the grouping, the route and the pane alone when they already fit", () => {
      const f = tree();
      f.ctx.view.setGroupBy = vi.fn();
      f.cmds.run("list.reveal", { id: "a" });
      expect(f.ctx.view.setGroupBy).not.toHaveBeenCalled();
      expect(f.ctx.ui.navigate).not.toHaveBeenCalled();
      expect(f.ctx.ui.showPane).not.toHaveBeenCalled();
    });

    it("list.reveal is titled Go to list, has no variants and needs a live list", () => {
      const f = tree();
      expect(f.cmds.title("list.reveal", { id: "a" })).toBe("Go to list");
      expect(f.cmds.meta("list.reveal").shortcut).toBeUndefined();
      expect(f.cmds.variants("list.reveal")).toBeUndefined();
      expect(f.cmds.available("list.reveal", { id: "c" })).toBe(true);
      expect(f.cmds.available("list.reveal", { id: INBOX })).toBe(true);
      expect(f.cmds.available("list.reveal", { id: "gone" })).toBe(false);
      expect(f.cmds.available("list.reveal", { id: "nope" })).toBe(false);
      expect(f.cmds.run("list.reveal", { id: "gone" })).toBe("unavailable");
    });
  });

  describe("nav.calendar", () => {
    it("is available on settings and wide, titled Go to calendar, shortcut g c", () => {
      const f = setup();
      f.ctx.ui.route.mockReturnValue({ name: "settings" });
      expect(f.cmds.available("nav.calendar")).toBe(true);
      expect(f.cmds.meta("nav.calendar").shortcut).toBe("g c");
      expect(f.cmds.run("nav.calendar")).toBe("ran");
      expect(f.ctx.ui.navigate).toHaveBeenCalledWith({ name: "home" });
      expect(f.ctx.ui.showPane).not.toHaveBeenCalled();
      expect(f.ctx.ui.focus).toHaveBeenCalledWith({ kind: "calendar" });
    });

    it("on the home route it does not navigate", () => {
      const f = setup();
      f.cmds.run("nav.calendar");
      expect(f.ctx.ui.navigate).not.toHaveBeenCalled();
      expect(f.ctx.ui.focus).toHaveBeenCalledWith({ kind: "calendar" });
    });
  });

  describe("task.schedulePreset", () => {
    // 2026-11-17 is a Tuesday; noon UTC is that day in every zone from UTC-11 to UTC+11.
    const NOW = new Date("2026-11-17T12:00:00Z");
    const withTask = (over: Partial<Task> = {}, row: UserSettings[] = [settings("s1", USER, { weekStart: 1 })]) =>
      setup({ tasks: [top("a", "a", over)], settings: row, now: NOW });
    const day = (f: Fakes) => f.engine.tasks.get("a")!;

    it("titles", () => {
      const { cmds } = setup();
      expect(cmds.title("task.schedulePreset", { id: "a", preset: "today" })).toBe("Date: Today");
      expect(cmds.title("task.schedulePreset", { id: "a", preset: "tomorrow" })).toBe("Date: Tomorrow");
      expect(cmds.title("task.schedulePreset", { id: "a", preset: "nextWeek" })).toBe("Date: Next week");
      expect(cmds.title("task.schedulePreset", { id: "a", preset: "clear" })).toBe("Remove date");
    });

    it.each([
      ["today", "2026-11-17"],
      ["tomorrow", "2026-11-18"],
      ["nextWeek", "2026-11-23"],
    ] as const)("%s is one UPDATE of the schedule fields and one undo step", (preset, date) => {
      const f = withTask();
      expect(f.cmds.run("task.schedulePreset", { id: "a", preset })).toBe("ran");
      expect(f.engine.calls).toHaveLength(1);
      expect(f.engine.calls[0]![0]!.mask?.paths).toEqual(["schedule_kind", "start_date", "end_date", "start_at", "end_at", "tz"]);
      expect(day(f)).toMatchObject({ scheduleKind: ScheduleKind.ALL_DAY, startDate: date, endDate: date });
      expect(f.cmds.canUndo).toBe(true);
      f.cmds.undo();
      expect(day(f).scheduleKind).not.toBe(ScheduleKind.ALL_DAY);
      expect(f.cmds.canUndo).toBe(false);
    });

    it("next week follows the week start (Sunday: the day after)", () => {
      const f = withTask({}, [settings("s1", USER, { weekStart: 7 })]);
      f.cmds.run("task.schedulePreset", { id: "a", preset: "nextWeek" });
      expect(day(f)).toMatchObject({ startDate: "2026-11-22" });
    });

    it("clear removes the date", () => {
      const f = withTask({ scheduleKind: ScheduleKind.ALL_DAY, startDate: "2026-11-20", endDate: "2026-11-20" });
      expect(f.cmds.run("task.schedulePreset", { id: "a", preset: "clear" })).toBe("ran");
      expect(day(f)).toMatchObject({ scheduleKind: ScheduleKind.NONE, startDate: "", endDate: "" });
    });

    it("is null and unavailable when nothing changes, and for a missing or trashed task", () => {
      const f = withTask({ scheduleKind: ScheduleKind.ALL_DAY, startDate: "2026-11-17", endDate: "2026-11-17" });
      expect(f.cmds.available("task.schedulePreset", { id: "a", preset: "today" })).toBe(false);
      expect(f.cmds.run("task.schedulePreset", { id: "a", preset: "today" })).toBe("unavailable");
      expect(f.cmds.available("task.schedulePreset", { id: "a", preset: "tomorrow" })).toBe(true);
      expect(f.engine.calls).toHaveLength(0);
      const g = withTask();
      expect(g.cmds.available("task.schedulePreset", { id: "a", preset: "clear" })).toBe(false);
      expect(g.cmds.available("task.schedulePreset", { id: "nope", preset: "today" })).toBe(false);
      const h = withTask({ deletedAt: ts(5) });
      expect(h.cmds.available("task.schedulePreset", { id: "a", preset: "today" })).toBe(false);
    });

    it("two presets are two undo steps (no coalescing)", () => {
      const f = withTask();
      f.cmds.run("task.schedulePreset", { id: "a", preset: "today" });
      f.cmds.run("task.schedulePreset", { id: "a", preset: "tomorrow" });
      f.cmds.undo();
      expect(day(f)).toMatchObject({ startDate: "2026-11-17" });
      f.cmds.undo();
      expect(day(f).scheduleKind).not.toBe(ScheduleKind.ALL_DAY);
    });
  });

  describe("ids, keywords and variants (ADR 0013)", () => {
    // What the palette does with a command's variants: keep the available ones, title each.
    const rows = (f: Fakes, id: CommandId) => {
      const c = f.cmds as unknown as { available(id: CommandId, a: unknown): boolean; title(id: CommandId, a: unknown): string };
      return (f.cmds.variants(id) ?? []).filter((a) => c.available(id, a)).map((a) => c.title(id, a));
    };

    it("ids() is the registry order", () => {
      const f = setup();
      expect(f.cmds.ids()).toEqual(commandDefs.map((c) => c.id));
      expect(f.cmds.ids().indexOf("app.undo")).toBe(0);
    });

    it("keywords() carries the keywords", () => {
      const f = setup();
      expect(f.cmds.keywords("settings.weekStart")).toEqual(["first day", "monday", "sunday", "calendar"]);
      expect(f.cmds.keywords("app.undo")).toEqual([]);
    });

    it("a command without variants answers undefined", () => {
      const f = setup();
      expect(f.cmds.variants("app.undo")).toBeUndefined();
      expect(f.cmds.variants("task.expandEditor")).toBeUndefined();
      expect(f.cmds.variants("nope" as "app.undo")).toBeUndefined();
    });

    it("settings.weekStart: 8 rows", () => {
      const f = setup({ settings: [settings("s1", USER)] });
      expect(f.cmds.variants("settings.weekStart")).toHaveLength(8);
      expect(rows(f, "settings.weekStart")).toEqual([
        "Week start: locale default",
        "Week starts on Monday",
        "Week starts on Tuesday",
        "Week starts on Wednesday",
        "Week starts on Thursday",
        "Week starts on Friday",
        "Week starts on Saturday",
        "Week starts on Sunday",
      ]);
    });

    it("settings.timeFormat and settings.defaultDuration", () => {
      const f = setup({ settings: [settings("s1", USER)] });
      expect(rows(f, "settings.timeFormat")).toEqual(["Time format: 24-hour", "Time format: 12-hour"]);
      expect(f.cmds.variants("settings.defaultDuration")).toEqual([15, 30, 45, 60, 90, 120].map((min) => ({ min })));
      expect(rows(f, "settings.defaultDuration")).toEqual([
        "Default duration: 15 min",
        "Default duration: 30 min",
        "Default duration: 45 min",
        "Default duration: 1 h",
        "Default duration: 1 h 30 min",
        "Default duration: 2 h",
      ]);
    });

    it("settings.titleCase: on and off", () => {
      const f = setup({ settings: [settings("s1", USER)] });
      expect(f.cmds.variants("settings.titleCase")).toEqual([{ on: true }, { on: false }]);
      expect(rows(f, "settings.titleCase")).toEqual(["Title case: on", "Title case: off"]);
    });

    it("settings rows are filtered out by availability while no settings row is loaded", () => {
      const f = setup();
      expect(f.cmds.variants("settings.weekStart")).toHaveLength(8);
      expect(rows(f, "settings.weekStart")).toEqual([]);
    });

    it("calendar.setDays: 2 to 14 but the current N (that row is calendar.view {view: days})", () => {
      const f = setup();
      const n = f.ctx.calendar.days;
      expect(rows(f, "calendar.setDays")).toEqual(
        Array.from({ length: 13 }, (_, i) => i + 2).filter((d) => d !== n).map((d) => `${d} days view`),
      );
    });

    it("sidebar.groupBy: list, priority, tag, the current one filtered by availability", () => {
      const f = setup();
      expect(f.cmds.variants("sidebar.groupBy")).toEqual([{ by: "list" }, { by: "priority" }, { by: "tag" }]);
      expect(rows(f, "sidebar.groupBy")).toEqual(["Group by priority", "Group by tag"]);
    });

    it("a command without variants is available with no arguments only when its arguments are void (the palette's rule, spec §4.1)", () => {
      // The compiler keeps this witness exhaustive: every void id, and nothing else.
      // `task.new` takes an optional group (M4b), `calendar.goToDate` an optional day (UX polish 4),
      // `task.newSubtask` an optional task (the selection's, add-subtask spec), `goal.new` an optional life area, `note.new`
      // an optional list: offered without arguments like a void one.
      const VOID: Record<VoidCommandId | "task.new" | "task.newSubtask" | "task.toggleSubtasks" | "calendar.goToDate" | "calendar.nightHours" | "goal.new" | "note.new", true> = {
        "app.undo": true,
        "app.redo": true,
        "nav.home": true,
        "life.quickAdd": true,
        "life.addAccount": true,
        "life.transfer": true,
        "life.livingSky": true,
        "app.install": true,
        "settings.sideMenu": true,
        "billing.upgrade": true,
        "billing.offer": true,
        "billing.offerShown": true,
        "nav.settings": true,
        "nav.lists": true,
        "nav.calendar": true,
        "nav.inbox": true,
        "nav.backlog": true,
        "nav.trash": true,
        "nav.next": true,
        "nav.prev": true,
        "nav.extendNext": true,
        "nav.extendPrev": true,
        "selection.clear": true,
        "app.palette": true,
        "app.shortcuts": true,
        "app.search": true,
        "app.reload": true,
        "task.new": true,
        "task.newSubtask": true,
        "motto.edit": true,
        "mascot.play": true,
        "theme.pick": true,
        "onboarding.open": true,
        "onboarding.done": true,
        "data.export": true,
        "settings.themeMatchSystem": true,
        "task.toggleSubtasks": true,
        "task.expandEditor": true,
        "task.closeEditor": true,
        "sidebar.toggleScheduled": true,
        "sidebar.toggleCompleted": true,
        "sidebar.toggleNotes": true,
        "sidebar.toggleCompletedSubtasks": true,
        "sidebar.toggleCollapseAll": true,
        "calendar.today": true,
        "calendar.goToDate": true,
        "calendar.newTask": true,
        "calendar.prev": true,
        "calendar.next": true,
        "calendar.zoomIn": true,
        "calendar.zoomOut": true,
        "calendar.zoomReset": true,
        "calendar.toggleHeader": true,
        "calendar.toggleDayProgress": true,
        "calendar.toggleFreeScroll": true,
        "calendar.toggleWeekends": true,
        "calendar.toggleStrongerGrid": true,
        "calendar.toggleNight": true,
        "calendar.nightHours": true,
        "calendar.toggleNightOpen": true,
        "sidebar.toggleHidden": true,
        "trash.empty": true,
        "trash.emptyNow": true,
        "account.signOut": true,
        "account.signOutAll": true,
        "account.requestDelete": true,
        "account.sendDeleteCode": true,
        "notifications.enable": true,
        "notifications.disable": true,
        "import.open": true,
        "assistants.open": true,
        "calendars.open": true,
        "calendars.showAll": true,
        "calendars.hideAll": true,
        "calendars.toggleAll": true,
        "task.attachFile": true,
        "task.recordVoice": true,
        "attachment.open": true,
        "attachment.download": true,
        "attachment.retry": true,
        "weather.setPlace": true,
        "goal.close": true,
        "goal.new": true,
        "note.new": true,
      };
      // Every state that makes a void command available: the calendar shown, a settings row, an
      // open editor; an argful command must still refuse (or throw on) missing arguments.
      const f = setup({ tasks: [top("a", "a")], settings: [settings("s1", USER)] });
      f.ctx.ui.openEditor({ id: "a", mode: "compact" });
      const loose = f.cmds as unknown as { available(id: CommandId, a?: unknown): boolean };
      const offered = (id: CommandId) => {
        try {
          return loose.available(id);
        } catch {
          return false;
        }
      };
      const wrong = f.cmds.ids().filter((id) => f.cmds.variants(id) === undefined && !(id in VOID) && offered(id));
      expect(wrong).toEqual([]);
    });

    describe("the editor's task", () => {
      const open = (f: Fakes, id = "a") => f.ctx.ui.openEditor({ id, mode: "compact" });
      const ids = ["task.toggleDone", "task.delete", "task.pickList", "task.indent", "task.outdent", "task.moveUp", "task.moveDown", "task.startRename", "task.setPriority", "task.schedulePreset"] as const;

      it("none of the task variants without an open editor", () => {
        const f = setup({ tasks: [top("a", "a")] });
        for (const id of ids) expect(f.cmds.variants(id), id).toEqual([]);
      });

      it("none for a trashed or missing editor task", () => {
        const f = setup({ tasks: [top("a", "a", { deletedAt: ts(5) })] });
        open(f);
        for (const id of ids) expect(f.cmds.variants(id), id).toEqual([]);
        const g = setup();
        open(g, "nope");
        for (const id of ids) expect(g.cmds.variants(id), id).toEqual([]);
      });

      it("one {id} variant for the single-subject commands, titled as the commands are", () => {
        const f = setup({ tasks: [top("a", "a", { sortKey: "a" }), top("b", "b", { sortKey: "b" })] });
        open(f, "b");
        for (const id of ["task.toggleDone", "task.delete", "task.pickList", "task.indent", "task.outdent", "task.moveUp", "task.moveDown", "task.startRename"] as const) {
          expect(f.cmds.variants(id), id).toEqual([{ id: "b" }]);
        }
        expect(f.cmds.title("task.toggleDone", { id: "b" })).toBe("Complete");
        expect(f.cmds.title("task.delete", { id: "b" })).toBe("Delete task");
        expect(f.cmds.title("task.pickList", { id: "b" })).toBe("Move to list…");
        expect(f.cmds.title("task.startRename", { id: "b" })).toBe("Rename");
        // `when` stays the authority: b can be indented under a, but cannot be moved out
        expect(f.cmds.available("task.indent", { id: "b" })).toBe(true);
        expect(f.cmds.available("task.outdent", { id: "b" })).toBe(false);
      });

      it("follows the editor's target", () => {
        const f = setup({ tasks: [top("a", "a"), top("b", "b")] });
        open(f, "a");
        expect(f.cmds.variants("task.toggleDone")).toEqual([{ id: "a" }]);
        open(f, "b");
        expect(f.cmds.variants("task.toggleDone")).toEqual([{ id: "b" }]);
        f.ctx.ui.closeEditor();
        expect(f.cmds.variants("task.toggleDone")).toEqual([]);
      });

      it("task.setPriority: High, Medium, Low, None for the editor's task", () => {
        const f = setup({ tasks: [top("a", "a")] });
        open(f);
        expect(f.cmds.variants("task.setPriority")).toEqual([
          { id: "a", priority: 3 },
          { id: "a", priority: 2 },
          { id: "a", priority: 1 },
          { id: "a", priority: 0 },
        ]);
        expect(rows(f, "task.setPriority")).toEqual(["Priority: High", "Priority: Medium", "Priority: Low", "Priority: None"]);
      });

      it("task.schedulePreset: four presets, those that change nothing filtered out", () => {
        const f = setup({ tasks: [top("a", "a")], now: new Date("2026-11-17T12:00:00Z") });
        open(f);
        expect(f.cmds.variants("task.schedulePreset")).toHaveLength(4);
        expect(rows(f, "task.schedulePreset")).toEqual(["Date: Today", "Date: Tomorrow", "Date: Next week"]);
      });
    });
  });
});

describe("app.reload (the upgrade notice's action, billing spec §5.3)", () => {
  it("is internal (never in menus or ⌘K), titled Reload, and reloads through the account", () => {
    const f = setup();
    const reload = vi.fn();
    (f.ctx.account as unknown as { reload: () => void }).reload = reload;
    expect(f.cmds.title("app.reload")).toBe("Reload");
    expect(f.cmds.meta("app.reload")).toMatchObject({ internal: true });
    expect(f.cmds.run("app.reload")).toBe("ran");
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

describe("M4b: app.search, task.new groups and task.create groups", () => {
  const SEARCH = { kind: "search" } as const;

  describe("app.search", () => {
    it("is titled Search tasks, bound to mod+f and always available", () => {
      const f = setup();
      expect(f.cmds.title("app.search")).toBe("Search tasks");
      expect(f.cmds.meta("app.search").shortcut).toBe("mod+f");
      expect(f.cmds.available("app.search")).toBe(true);
      f.ctx.ui.route.mockReturnValue({ name: "settings" });
      expect(f.cmds.available("app.search")).toBe(true);
      expect(setup({ inbox: false }).cmds.available("app.search")).toBe(true);
    });

    it("focuses the search field and writes nothing", () => {
      const f = setup();
      expect(f.cmds.run("app.search")).toBe("ran");
      expect(f.ctx.ui.focus).toHaveBeenCalledWith(SEARCH);
      expect(f.ctx.ui.navigate).not.toHaveBeenCalled();
      expect(f.ctx.ui.showPane).not.toHaveBeenCalled();
      expect(f.engine.calls).toHaveLength(0);
      expect(f.cmds.canUndo).toBe(false);
    });

    it("from settings and narrow: home, the lists pane, the search focus, in that order", () => {
      const f = setup();
      f.ctx.ui.route.mockReturnValue({ name: "settings" });
      f.ctx.ui.layout.mockReturnValue({ narrow: true, pane: "calendar" });
      const order: string[] = [];
      f.ctx.ui.navigate.mockImplementation(() => void order.push("navigate"));
      f.ctx.ui.showPane.mockImplementation(() => void order.push("pane"));
      f.ctx.ui.focus.mockImplementation(() => void order.push("focus"));
      f.cmds.run("app.search");
      expect(f.ctx.ui.navigate).toHaveBeenCalledWith({ name: "home" });
      expect(f.ctx.ui.showPane).toHaveBeenCalledWith("lists");
      expect(order).toEqual(["navigate", "pane", "focus"]);
    });

    it("the shortcut runs it", () => {
      const f = setup();
      const key = { key: "f", ctrlKey: true, metaKey: false, shiftKey: false, altKey: false, preventDefault: vi.fn(), target: null };
      expect(f.cmds.handleKey(key)).toBe(true);
      expect(key.preventDefault).toHaveBeenCalled();
      expect(f.ctx.ui.focus).toHaveBeenCalledWith(SEARCH);
    });
  });

  describe("task.new", () => {
    const tree = () =>
      setup({
        lists: [cl("a", "a"), cl("b", "a", { parentId: "a" }), cl("c", "a", { parentId: "b" }), cl("gone", "b", { deletedAt: ts(5) })],
        tags: [tg("g1", "work"), tg("g2", "old", { deletedAt: ts(5) })],
      });

    it("stays offered without arguments on home with an Inbox only (the palette's rule)", () => {
      expect(setup().cmds.available("task.new")).toBe(true);
      expect(setup().cmds.variants("task.new")).toBeUndefined();
      expect(setup({ inbox: false }).cmds.available("task.new")).toBe(false);
      const f = setup();
      f.ctx.ui.route.mockReturnValue({ name: "settings" });
      expect(f.cmds.available("task.new")).toBe(false);
      expect(f.cmds.available("task.new", { group: { by: "list", listId: INBOX } })).toBe(false);
    });

    it("List mode: the target list, else the Inbox when it is missing or trashed", () => {
      const f = tree();
      f.ctx.view.targetListId = "b";
      f.cmds.run("task.new");
      expect(f.ctx.ui.focus).toHaveBeenLastCalledWith({ kind: "newTask", group: { by: "list", listId: "b" } });
      f.ctx.view.targetListId = "gone";
      f.cmds.run("task.new");
      expect(f.ctx.ui.focus).toHaveBeenLastCalledWith({ kind: "newTask", group: { by: "list", listId: INBOX } });
      f.ctx.view.targetListId = "missing";
      f.cmds.run("task.new");
      expect(f.ctx.ui.focus).toHaveBeenLastCalledWith({ kind: "newTask", group: { by: "list", listId: INBOX } });
      f.ctx.view.targetListId = undefined;
      f.cmds.run("task.new");
      expect(f.ctx.ui.focus).toHaveBeenLastCalledWith({ kind: "newTask", group: { by: "list", listId: INBOX } });
    });

    it("List mode: expands the list and its ancestors, writes nothing, and is no undo step", () => {
      const f = tree();
      for (const k of ["a", "b", "c"]) f.ctx.view.collapsed.add(k);
      f.ctx.view.targetListId = "c";
      f.cmds.run("task.new");
      expect([...f.ctx.view.collapsed]).toEqual([]);
      expect(f.engine.calls).toHaveLength(0);
      expect(f.cmds.canUndo).toBe(false);
    });

    it("Priority mode: the target priority's group, expanded", () => {
      const f = tree();
      f.ctx.view.groupBy = "priority";
      f.ctx.view.targetPriority = 2;
      f.ctx.view.collapsed.add("p2");
      f.ctx.view.collapsed.add("p3");
      f.cmds.run("task.new");
      expect(f.ctx.ui.focus).toHaveBeenLastCalledWith({ kind: "newTask", group: { by: "priority", priority: 2 } });
      expect([...f.ctx.view.collapsed]).toEqual(["p3"]);
    });

    it("Tag mode: the target tag when live, else No tags; the group is expanded", () => {
      const f = tree();
      f.ctx.view.groupBy = "tag";
      f.ctx.view.collapsed.add("t:g1");
      f.ctx.view.collapsed.add("t:none");
      f.ctx.view.targetTagId = "g1";
      f.cmds.run("task.new");
      expect(f.ctx.ui.focus).toHaveBeenLastCalledWith({ kind: "newTask", group: { by: "tag", tagId: "g1" } });
      expect([...f.ctx.view.collapsed]).toEqual(["t:none"]);
      for (const gone of ["g2", "missing", null]) {
        f.ctx.view.targetTagId = gone;
        f.cmds.run("task.new");
        expect(f.ctx.ui.focus).toHaveBeenLastCalledWith({ kind: "newTask", group: { by: "tag", tagId: null } });
      }
      expect([...f.ctx.view.collapsed]).toEqual([]);
    });

    it("with a group it uses that group, whatever the target is", () => {
      const f = tree();
      f.ctx.view.targetListId = "a";
      f.ctx.view.collapsed.add("c");
      f.ctx.view.collapsed.add("b");
      expect(f.cmds.run("task.new", { group: { by: "list", listId: "c" } })).toBe("ran");
      expect(f.ctx.ui.focus).toHaveBeenLastCalledWith({ kind: "newTask", group: { by: "list", listId: "c" } });
      expect([...f.ctx.view.collapsed]).toEqual([]); // c and its ancestor b
      f.ctx.view.groupBy = "tag";
      f.ctx.view.collapsed.add("t:g1");
      f.cmds.run("task.new", { group: { by: "tag", tagId: "g1" } });
      expect(f.ctx.ui.focus).toHaveBeenLastCalledWith({ kind: "newTask", group: { by: "tag", tagId: "g1" } });
      expect([...f.ctx.view.collapsed]).toEqual([]);
      f.cmds.run("task.new", { group: { by: "priority", priority: 0 } });
      expect(f.ctx.ui.focus).toHaveBeenLastCalledWith({ kind: "newTask", group: { by: "priority", priority: 0 } });
    });

    it("top (UX polish 4, a list row's +): focuses the list's top draft, the list and its ancestors expanded", () => {
      const f = tree();
      for (const k of ["a", "b", "c"]) f.ctx.view.collapsed.add(k);
      expect(f.cmds.run("task.new", { group: { by: "list", listId: "c" }, top: true })).toBe("ran");
      expect(f.ctx.ui.focus).toHaveBeenLastCalledWith({ kind: "newTask", group: { by: "list", listId: "c" }, top: true });
      expect([...f.ctx.view.collapsed]).toEqual([]); // c and its ancestors b and a
      expect(f.engine.calls).toHaveLength(0);
      expect(f.cmds.canUndo).toBe(false);
      f.cmds.run("task.new", { group: { by: "list", listId: "c" } });
      expect(f.ctx.ui.focus).toHaveBeenLastCalledWith({ kind: "newTask", group: { by: "list", listId: "c" } });
    });

    it("narrow: shows the lists pane before the focus", () => {
      const f = tree();
      f.ctx.ui.layout.mockReturnValue({ narrow: true, pane: "calendar" });
      const order: string[] = [];
      f.ctx.ui.showPane.mockImplementation(() => void order.push("pane"));
      f.ctx.ui.focus.mockImplementation(() => void order.push("focus"));
      f.cmds.run("task.new");
      expect(order).toEqual(["pane", "focus"]);
    });
  });

  describe("task.create with a group", () => {
    const setupG = () =>
      setup({
        lists: [cl("w", "a"), cl("gone", "b", { deletedAt: ts(5) })],
        tags: [tg(G1, "work"), tg(G2, "old", { deletedAt: ts(5) })],
        tasks: [task("par", { listId: "w", title: "Parent" })],
        view: { targetListId: "w", targetPriority: 1 },
      });
    const created = (f: Fakes, call = 0) => f.engine.tasks.get(f.engine.calls[call]![0]!.id)!;

    it("a list group: that live list; a trashed or missing one is unavailable", () => {
      const f = setupG();
      expect(f.cmds.run("task.create", { title: "X", group: { by: "list", listId: "w" } })).toBe("ran");
      expect(created(f)).toMatchObject({ listId: "w", priority: 0 });
      expect(f.engine.calls[0]).toHaveLength(1);
      expect(f.cmds.available("task.create", { title: "X", group: { by: "list", listId: "gone" } })).toBe(false);
      expect(f.cmds.available("task.create", { title: "X", group: { by: "list", listId: "nope" } })).toBe(false);
    });

    it("top (UX polish 4, a list row's +): first among the list's tasks, before done and trashed ones too; one undo step", () => {
      const f = setup({
        lists: [cl("w", "a")],
        tasks: [
          task("open", { listId: "w", sortKey: "m", status: T }),
          task("done", { listId: "w", sortKey: "f", status: DONE }),
          task("gone", { listId: "w", sortKey: "c", status: T, deletedAt: ts(2) }),
          task("child", { listId: "w", parentTaskId: "open", sortKey: "a", status: T }),
        ],
      });
      expect(f.cmds.run("task.create", { title: "First", group: { by: "list", listId: "w" }, top: true })).toBe("ran");
      const first = created(f);
      expect(first).toMatchObject({ listId: "w", title: "First", parentTaskId: "" });
      expect(f.engine.tasksIn("w").every((t) => t.id === first.id || first.sortKey < t.sortKey)).toBe(true);
      f.cmds.run("task.create", { title: "Newer", group: { by: "list", listId: "w" }, top: true });
      const newer = created(f, 1).id;
      expect(taskIds(f, "w").filter((id) => !f.engine.tasks.get(id)!.parentTaskId).slice(0, 2)).toEqual([newer, first.id]);
      // Without `top` it still goes last.
      f.cmds.run("task.create", { title: "Last", group: { by: "list", listId: "w" } });
      expect(taskIds(f, "w").at(-1)).toBe(created(f, 2).id);
      f.cmds.undo();
      f.cmds.undo();
      expect(f.engine.tasks.has(newer)).toBe(false);
      expect(f.engine.tasks.has(first.id)).toBe(true);
    });

    it("top with a parent: the first of its subtasks; top in the backlog: a backlog task first", () => {
      const f = setup({
        lists: [cl("w", "a")],
        tasks: [task("p", { listId: "w", sortKey: "a", status: T }), task("c1", { listId: "w", parentTaskId: "p", sortKey: "m", status: T })],
      });
      f.cmds.run("task.create", { title: "Sub", parentId: "p", top: true });
      expect(created(f)).toMatchObject({ parentTaskId: "p" });
      expect(created(f).sortKey < "m").toBe(true);
      f.cmds.run("task.create", { title: "Later", group: { by: "list", listId: "w" }, backlog: true, top: true });
      expect(created(f, 1)).toMatchObject({ status: TaskStatus.BACKLOG, listId: "w" });
      expect(created(f, 1).sortKey < "a").toBe(true);
    });

    it("a priority group: the Inbox with that priority, whatever the target list and priority", () => {
      const f = setupG();
      f.cmds.run("task.create", { title: "X", group: { by: "priority", priority: 3 } });
      expect(created(f)).toMatchObject({ listId: INBOX, priority: 3 });
      expect(f.engine.calls[0]).toHaveLength(1);
      expect(setup({ inbox: false }).cmds.available("task.create", { title: "x", group: { by: "priority", priority: 3 } })).toBe(false);
    });

    it("a tag group: the Inbox plus the link, one undo step", () => {
      const f = setupG();
      f.cmds.run("task.create", { title: "X", group: { by: "tag", tagId: G1 } });
      const [mk, link] = f.engine.calls[0]!;
      expect(mk).toMatchObject({ entity: EntityKind.TASK, op: Op.CREATE });
      expect(link).toMatchObject({ entity: EntityKind.TASK_TAG, op: Op.CREATE });
      expect(f.engine.taskTags.get(link!.id)).toMatchObject({ taskId: mk!.id, tagId: G1 });
      expect(created(f)).toMatchObject({ listId: INBOX, priority: 0, title: "X" });
      expect(liveTagsOf(f.engine, mk!.id).map((t) => t.id)).toEqual([G1]);
      f.cmds.run("app.undo");
      expect(f.engine.tasks.has(mk!.id)).toBe(false);
      expect(f.engine.taskTags.has(link!.id)).toBe(false);
      expect(f.cmds.canUndo).toBe(false);
      f.cmds.run("app.redo");
      expect(f.engine.tasks.has(mk!.id)).toBe(true);
      expect(f.engine.taskTags.has(link!.id)).toBe(true);
    });

    it("the No tags group and a trashed or unknown tag create without a link", () => {
      const f = setupG();
      f.cmds.run("task.create", { title: "A", group: { by: "tag", tagId: null } });
      f.cmds.run("task.create", { title: "B", group: { by: "tag", tagId: G2 } });
      f.cmds.run("task.create", { title: "C", group: { by: "tag", tagId: "nope" } });
      for (const i of [0, 1, 2]) {
        expect(f.engine.calls[i]).toHaveLength(1);
        expect(created(f, i)).toMatchObject({ listId: INBOX, priority: 0 });
      }
      expect(f.engine.taskTags.size).toBe(0);
    });

    it("a blank title is unavailable in every form; without a group the old rules hold", () => {
      const f = setupG();
      for (const group of [{ by: "list", listId: "w" }, { by: "priority", priority: 2 }, { by: "tag", tagId: G1 }] as const) {
        expect(f.cmds.available("task.create", { title: "  ", group })).toBe(false);
      }
      f.cmds.run("task.create", { title: "Plain" });
      expect(created(f)).toMatchObject({ listId: "w", priority: 0 }); // the target list
      expect(f.engine.calls[0]).toHaveLength(1);
    });

    it("a schedule works with a group, and a parent wins over it", () => {
      const f = setupG();
      const schedule: Schedule = { kind: "allDay", start: "2026-11-16", end: "2026-11-16" };
      f.cmds.run("task.create", { title: "S", group: { by: "tag", tagId: G1 }, schedule });
      expect(f.engine.calls[0]).toHaveLength(2);
      expect(created(f)).toMatchObject({ listId: INBOX });
      expect(created(f).scheduleKind).toBe(ScheduleKind.ALL_DAY);
      // A parent wins over the group: a subtask in the parent's list, no tag link.
      f.cmds.run("task.create", { title: "Sub", parentId: "par", group: { by: "tag", tagId: G1 } });
      expect(f.engine.calls[1]).toHaveLength(1);
      expect(created(f, 1)).toMatchObject({ listId: "w", parentTaskId: "par", priority: 0 });
      expect(liveTagsOf(f.engine, created(f, 1).id)).toEqual([]);
    });
  });
});

describe("M4c: the selection subject, its keys and the keyboard task commands", () => {
  /** Presses a key through the runner (target: the body); whether it was handled and its default prevented. */
  const press = (f: Fakes, k: string, over: Partial<KeyEventLike> = {}) => {
    const preventDefault = vi.fn();
    const handled = f.cmds.handleKey({ key: k, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, target: null, preventDefault, ...over });
    return { handled, prevented: preventDefault.mock.calls.length > 0 };
  };
  const select = (f: Fakes, id: string) => f.ctx.ui.setSelection({ id, surface: "sidebar", key: `t:${id}` });

  describe("the subject (A5)", () => {
    it("is the selection's task, over the open editor's", () => {
      const f = setup({ tasks: [top("a", "a"), top("b", "b")] });
      f.ctx.ui.openEditor({ id: "a", mode: "compact" });
      select(f, "b");
      expect(f.cmds.variants("task.toggleDone")).toEqual([{ id: "b" }]);
      expect(f.cmds.variants("task.setPriority")).toHaveLength(4);
      expect(f.cmds.variants("task.setPriority")![0]).toEqual({ id: "b", priority: 3 });
      expect(press(f, "x").handled).toBe(true);
      expect(f.engine.tasks.get("b")!.status).toBe(DONE);
      expect(f.engine.tasks.get("a")!.status).toBe(T);
    });

    it("falls back to the editor's task when the selected one is trashed or gone", () => {
      const f = setup({ tasks: [top("a", "a"), top("b", "b", { deletedAt: ts(3) })] });
      f.ctx.ui.openEditor({ id: "a", mode: "compact" });
      select(f, "b");
      expect(f.cmds.variants("task.toggleDone")).toEqual([{ id: "a" }]);
      select(f, "nope");
      expect(f.cmds.variants("task.delete")).toEqual([{ id: "a" }]);
    });

    it("none: no variants, and every binding answers undefined, so the key is not handled", () => {
      const f = setup({ tasks: [top("a", "a")] });
      for (const id of ["task.toggleDone", "task.delete", "task.setPriority", "task.moveUp", "task.moveDown"] as const) {
        expect(f.cmds.variants(id), id).toEqual([]);
      }
      for (const k of ["x", "1", "0", "Enter", " ", "Backspace", "Delete"]) expect(press(f, k), k).toEqual({ handled: false, prevented: false });
      for (const k of ["ArrowUp", "ArrowDown"]) {
        expect(press(f, k, { altKey: true }), `alt+${k}`).toEqual({ handled: false, prevented: false });
        expect(press(f, k, { shiftKey: true }), `shift+${k}`).toEqual({ handled: false, prevented: false });
      }
      expect(f.engine.calls).toHaveLength(0);
      expect(f.ctx.ui.openEditor).not.toHaveBeenCalled();
    });
  });

  describe("key bindings on the subject", () => {
    it("x completes the subject and reopens a done one", () => {
      const f = setup({ tasks: [top("a", "a")] });
      select(f, "a");
      expect(press(f, "x")).toEqual({ handled: true, prevented: true });
      expect(f.engine.tasks.get("a")!.status).toBe(DONE);
      press(f, "x");
      expect(f.engine.tasks.get("a")!.status).toBe(T);
      expect(sheet(f.cmds, "task.toggleDone")).toEqual([{ shortcut: "x", title: "Complete" }]);
      f.ctx.ui.setSelection(null);
      expect(sheet(f.cmds, "task.toggleDone")).toEqual([{ shortcut: "x", title: "Complete or reopen" }]);
    });

    it("1 2 3 0 set High, Medium, Low, None", () => {
      const f = setup({ tasks: [top("a", "a")] });
      select(f, "a");
      for (const [k, p] of [["1", 3], ["2", 2], ["3", 1], ["0", 0]] as const) {
        expect(press(f, k).handled, k).toBe(true);
        expect(f.engine.tasks.get("a")!.priority, k).toBe(p);
      }
      expect(f.cmds.keyFor("task.setPriority", { id: "a", priority: 3 })).toBe("1");
      expect(f.cmds.keyFor("task.setPriority", { id: "a", priority: 0 })).toBe("0");
    });

    it("Enter opens the compact editor, Space the full one; narrow forces full for both", () => {
      const f = setup({ tasks: [top("a", "a")] });
      select(f, "a");
      expect(press(f, "Enter").handled).toBe(true);
      expect(f.ctx.ui.openEditor).toHaveBeenLastCalledWith({ id: "a", mode: "compact" });
      expect(press(f, " ", { code: "Space" }).handled).toBe(true);
      expect(f.ctx.ui.openEditor).toHaveBeenLastCalledWith({ id: "a", mode: "full" });
      f.ctx.ui.layout.mockReturnValue({ narrow: true, pane: "lists" });
      press(f, "Enter");
      expect(f.ctx.ui.openEditor).toHaveBeenLastCalledWith({ id: "a", mode: "full" });
      expect(sheet(f.cmds, "task.open").map((k) => k.shortcut)).toEqual(["Enter", "Space"]);
    });

    it("Enter on a focused control that is not a task's open control is left to it", () => {
      const f = setup({ tasks: [top("a", "a")] });
      select(f, "a");
      const button = { tagName: "BUTTON", matches: (sel: string) => sel.split(",").includes("button") };
      expect(press(f, "Enter", { target: button })).toEqual({ handled: false, prevented: false });
      expect(f.ctx.ui.openEditor).not.toHaveBeenCalled();
    });

    it("Backspace and Delete trash the subject with the Undo notice", () => {
      const f = setup({ tasks: [top("a", "a"), top("b", "b")] });
      select(f, "a");
      expect(press(f, "Backspace").handled).toBe(true);
      expect(f.engine.tasks.get("a")!.deletedAt).toBeDefined();
      expect(f.ctx.ui.notify).toHaveBeenLastCalledWith({ message: "Task deleted", action: { label: "Undo", command: "app.undo" } });
      // The trashed selection is no subject: the key is not handled.
      expect(press(f, "Delete").handled).toBe(false);
      select(f, "b");
      expect(press(f, "Delete").handled).toBe(true);
      expect(f.engine.tasks.get("b")!.deletedAt).toBeDefined();
      expect(f.engine.calls).toHaveLength(2);
    });

    it("a held key repeats only the repeatable commands (M4c ruling)", () => {
      const f = setup({ tasks: [top("a", "a"), top("b", "b")] });
      select(f, "a");
      expect(press(f, "x", { repeat: true })).toEqual({ handled: false, prevented: false });
      expect(press(f, "1", { repeat: true }).handled).toBe(false);
      expect(press(f, "Backspace", { repeat: true }).handled).toBe(false);
      expect(f.engine.calls).toHaveLength(0);
      expect(press(f, "ArrowDown", { altKey: true, repeat: true }).handled).toBe(true);
      expect(press(f, "j", { repeat: true }).handled).toBe(true);
      expect(f.ctx.ui.stepSelection).toHaveBeenCalledWith(1);
      const repeatable = commandDefs.filter((c) => c.repeat).map((c) => c.id);
      expect(repeatable.sort()).toEqual(["app.redo", "app.undo", "calendar.next", "calendar.prev", "nav.extendNext", "nav.extendPrev", "nav.next", "nav.prev", "task.moveDown", "task.moveUp", "task.shift"]);
    });
  });

  describe("nav.next / nav.prev", () => {
    it("step the selection by j / k on the home route", () => {
      const f = setup();
      expect(f.cmds.title("nav.next")).toBe("Next task");
      expect(f.cmds.title("nav.prev")).toBe("Previous task");
      expect(press(f, "j").handled).toBe(true);
      expect(f.ctx.ui.stepSelection).toHaveBeenLastCalledWith(1);
      expect(press(f, "k").handled).toBe(true);
      expect(f.ctx.ui.stepSelection).toHaveBeenLastCalledWith(-1);
      expect(f.engine.calls).toHaveLength(0);
      expect(f.cmds.canUndo).toBe(false);
      f.ctx.ui.route.mockReturnValue({ name: "settings" });
      expect(f.cmds.available("nav.next")).toBe(false);
      expect(f.cmds.available("nav.prev")).toBe(false);
    });

    it("re-target a compact editor to the new task without moving focus (A11: the next j keeps walking)", () => {
      const f = setup({ tasks: [top("a", "a"), top("b", "b")] });
      f.ctx.ui.openEditor({ id: "a", mode: "compact" });
      f.ctx.ui.stepSelection.mockReturnValue("b");
      press(f, "j");
      expect(f.ctx.ui.openEditor).toHaveBeenLastCalledWith({ id: "b", mode: "compact", focus: false });
    });

    it("re-target a compact editor to the stepped occurrence of a series (M5b)", () => {
      const f = setup({ tasks: [top("a", "a"), top("b", "b")] });
      f.ctx.ui.openEditor({ id: "a", mode: "compact" });
      f.ctx.ui.stepSelection.mockImplementation(() => {
        f.ctx.ui.setSelection({ id: "a", surface: "calendar", occurrence: "2026-11-24" });
        return "a";
      });
      press(f, "j");
      expect(f.ctx.ui.openEditor).toHaveBeenLastCalledWith({ id: "a", mode: "compact", focus: false, occurrence: "2026-11-24" });
    });

    it("leave a full editor, or no editor, alone; nothing moved re-targets nothing", () => {
      const f = setup({ tasks: [top("a", "a"), top("b", "b")] });
      f.ctx.ui.stepSelection.mockReturnValue("b");
      press(f, "j");
      expect(f.ctx.ui.openEditor).not.toHaveBeenCalled();
      f.ctx.ui.openEditor({ id: "a", mode: "full" });
      press(f, "k");
      expect(f.ctx.ui.openEditor).toHaveBeenCalledTimes(1);
      f.ctx.ui.openEditor({ id: "a", mode: "compact" });
      f.ctx.ui.stepSelection.mockReturnValue(undefined);
      press(f, "j");
      expect(f.ctx.ui.openEditor).toHaveBeenCalledTimes(2);
    });
  });

  describe("task.moveUp / task.moveDown (A15)", () => {
    const three = () => setup({ tasks: [top("a", "a"), top("b", "b"), top("c", "c")] });

    it("move a task one open sibling earlier or later, titled Move up / down", () => {
      const f = three();
      expect(f.cmds.title("task.moveUp", { id: "b" })).toBe("Move up");
      expect(f.cmds.title("task.moveDown", { id: "b" })).toBe("Move down");
      expect(f.cmds.run("task.moveUp", { id: "b" })).toBe("ran");
      expect(taskIds(f, INBOX)).toEqual(["b", "a", "c"]);
      expect(f.cmds.run("task.moveDown", { id: "a" })).toBe("ran");
      expect(taskIds(f, INBOX)).toEqual(["b", "c", "a"]);
    });

    it("are unavailable at either end, for a done, trashed or missing task", () => {
      const f = setup({ tasks: [top("a", "a"), top("b", "b"), top("d", "c", { status: DONE }), top("x", "d", { deletedAt: ts(2) })] });
      expect(f.cmds.available("task.moveUp", { id: "a" })).toBe(false);
      expect(f.cmds.available("task.moveDown", { id: "a" })).toBe(true);
      expect(f.cmds.available("task.moveDown", { id: "b" })).toBe(false);
      expect(f.cmds.available("task.moveUp", { id: "d" })).toBe(false);
      expect(f.cmds.available("task.moveUp", { id: "x" })).toBe(false);
      expect(f.cmds.available("task.moveUp", { id: "nope" })).toBe(false);
      expect(f.cmds.run("task.moveUp", { id: "a" })).toBe("unavailable");
      expect(f.engine.calls).toHaveLength(0);
    });

    it("skip a done sibling: the open neighbour is passed", () => {
      const f = setup({ tasks: [top("a", "a"), top("d", "b", { status: DONE }), top("c", "c")] });
      f.cmds.run("task.moveUp", { id: "c" });
      expect(taskIds(f, INBOX)).toEqual(["c", "a", "d"]);
    });

    it("a subtask moves among its parent's children only", () => {
      const f = setup({
        tasks: [top("p", "a"), top("q", "b"), task("x", { listId: INBOX, parentTaskId: "p", sortKey: "a", status: T }), task("y", { listId: INBOX, parentTaskId: "p", sortKey: "b", status: T })],
      });
      expect(f.cmds.available("task.moveUp", { id: "x" })).toBe(false);
      f.cmds.run("task.moveDown", { id: "x" });
      expect(ids([...f.engine.childrenOf("p")])).toEqual(["y", "x"]);
      expect(f.cmds.available("task.moveDown", { id: "x" })).toBe(false);
      expect(liveTopLevelIds(f)).toEqual(["p", "q"]);
    });

    it("one press is one UPDATE of the order fields with the coalesce key order:<id>", () => {
      const f = three();
      const cmd = commandDefs.find((c) => c.id === "task.moveUp")!;
      expect(cmd.run(f.ctx as unknown as CommandContext, { id: "c" } as never)).toMatchObject({ kind: "data", coalesce: "order:c" });
      f.cmds.run("task.moveUp", { id: "c" });
      expect(f.engine.calls[0]).toHaveLength(1);
      expect(f.engine.calls[0]![0]).toMatchObject({ op: Op.UPDATE, id: "c" });
    });

    it("three presses are one undo step that restores the first order", () => {
      const f = setup({ tasks: [top("a", "a"), top("b", "b"), top("c", "c"), top("d", "d")] });
      select(f, "d");
      for (let i = 0; i < 3; i++) expect(press(f, "ArrowUp", { altKey: true }).handled).toBe(true);
      expect(taskIds(f, INBOX)).toEqual(["d", "a", "b", "c"]);
      expect(press(f, "ArrowUp", { altKey: true }).handled).toBe(false);
      f.cmds.undo();
      expect(taskIds(f, INBOX)).toEqual(["a", "b", "c", "d"]);
      expect(f.cmds.canUndo).toBe(false);
    });

    it("a press that rebalances writes the changed siblings in the same step, as its own undo entry", () => {
      // x and y share a key: n's second press lands between them and rewrites the set (ADR 0006).
      const f = setup({ tasks: [top("x", "a"), top("y", "a"), top("m", "c"), top("n", "d")] });
      f.cmds.run("task.moveUp", { id: "n" });
      expect(taskIds(f, INBOX)).toEqual(["x", "y", "n", "m"]);
      f.cmds.run("task.moveUp", { id: "n" });
      expect(taskIds(f, INBOX)).toEqual(["x", "n", "y", "m"]);
      expect(f.engine.calls[1]!.length).toBeGreaterThan(1);
      f.cmds.undo();
      expect(taskIds(f, INBOX)).toEqual(["x", "y", "n", "m"]);
      expect(f.cmds.canUndo).toBe(true);
      f.cmds.undo();
      expect(taskIds(f, INBOX)).toEqual(["x", "y", "m", "n"]);
    });

    it("offer one variant for the subject", () => {
      const f = three();
      select(f, "b");
      expect(f.cmds.variants("task.moveUp")).toEqual([{ id: "b" }]);
      expect(f.cmds.variants("task.moveDown")).toEqual([{ id: "b" }]);
      expect(f.cmds.keyFor("task.moveUp", { id: "b" })).toBe("alt+ArrowUp");
    });
  });

  describe("task.shift (A16)", () => {
    const zone = deviceZone();
    const DAY = "2026-11-18";
    const timed = (day: string, from: number, to: number): Schedule => ({
      kind: "timed",
      startAt: atWallTime(parseIsoDate(day), from, zone),
      endAt: atWallTime(parseIsoDate(day), to, zone),
      tz: zone,
    });
    const withSchedule = (s: Schedule) => setup({ tasks: [task("a", { listId: INBOX, sortKey: "a", status: T, ...scheduleFields(s) })] });
    const now = (f: Fakes) => scheduleOf(f.engine.tasks.get("a")!);

    it("the four bindings move a timed task by a quarter hour or a day, one UPDATE each", () => {
      const f = withSchedule(timed(DAY, 600, 660));
      select(f, "a");
      expect(press(f, "ArrowDown", { shiftKey: true }).handled).toBe(true);
      expect(sameSchedule(now(f), timed(DAY, 615, 675))).toBe(true);
      expect(press(f, "ArrowUp", { shiftKey: true }).handled).toBe(true);
      expect(sameSchedule(now(f), timed(DAY, 600, 660))).toBe(true);
      expect(press(f, "ArrowRight", { shiftKey: true }).handled).toBe(true);
      expect(sameSchedule(now(f), timed("2026-11-19", 600, 660))).toBe(true);
      expect(press(f, "ArrowLeft", { shiftKey: true }).handled).toBe(true);
      expect(sameSchedule(now(f), timed(DAY, 600, 660))).toBe(true);
      expect(f.engine.calls).toHaveLength(4);
      for (const step of f.engine.calls) expect(step).toHaveLength(1);
      const cmd = commandDefs.find((c) => c.id === "task.shift")!;
      expect(cmd.run(f.ctx as unknown as CommandContext, { id: "a", minutes: 15 } as never)).toMatchObject({ kind: "data", coalesce: "shift:a" });
    });

    it("a run of presses is one undo step back to the original schedule", () => {
      const f = withSchedule(timed(DAY, 600, 660));
      select(f, "a");
      // The second ArrowDown is the held key's auto-repeat.
      for (const [k, repeat] of [["ArrowDown", false], ["ArrowDown", true], ["ArrowRight", false], ["ArrowUp", false]] as const) {
        expect(press(f, k, { shiftKey: true, repeat }).handled).toBe(true);
      }
      expect(sameSchedule(now(f), timed("2026-11-19", 615, 675))).toBe(true);
      f.cmds.undo();
      expect(sameSchedule(now(f), timed(DAY, 600, 660))).toBe(true);
      expect(f.cmds.canUndo).toBe(false);
    });

    it("moves an all-day task by days; minutes there are unavailable", () => {
      const f = withSchedule({ kind: "allDay", start: DAY, end: DAY });
      expect(f.cmds.available("task.shift", { id: "a", minutes: 15 })).toBe(false);
      expect(f.cmds.run("task.shift", { id: "a", days: 1 })).toBe("ran");
      expect(now(f)).toEqual({ kind: "allDay", start: "2026-11-19", end: "2026-11-19" });
    });

    it("is unavailable past midnight, for an unscheduled, missing or trashed task, and with no arguments", () => {
      const late = setup({ tasks: [task("a", { listId: INBOX, sortKey: "a", status: T, ...scheduleFields({ kind: "timed", startAt: atWallTime(parseIsoDate(DAY), 1425, zone), endAt: atWallTime(parseIsoDate("2026-11-19"), 0, zone), tz: zone }) })] });
      expect(late.cmds.available("task.shift", { id: "a", minutes: 15 })).toBe(false);
      expect(late.cmds.available("task.shift", { id: "a", minutes: -15 })).toBe(true);
      const early = withSchedule(timed(DAY, 0, 60));
      expect(early.cmds.available("task.shift", { id: "a", minutes: -15 })).toBe(false);
      const f = setup({ tasks: [top("a", "a"), top("t", "b", { deletedAt: ts(2), ...scheduleFields(timed(DAY, 600, 660)) })] });
      expect(f.cmds.available("task.shift", { id: "a", days: 1 })).toBe(false);
      expect(f.cmds.available("task.shift", { id: "t", days: 1 })).toBe(false);
      expect(f.cmds.available("task.shift", { id: "nope", days: 1 })).toBe(false);
      const loose = early.cmds as unknown as { available(id: CommandId, a?: unknown): boolean };
      expect(loose.available("task.shift")).toBe(false);
      expect(early.cmds.available("task.shift", { id: "a" })).toBe(false);
      expect(early.cmds.variants("task.shift")).toEqual([]);
    });

    it("titles follow the direction", () => {
      const { cmds } = setup();
      expect(cmds.title("task.shift", { id: "a", minutes: -15 })).toBe("Move 15 minutes earlier");
      expect(cmds.title("task.shift", { id: "a", minutes: 15 })).toBe("Move 15 minutes later");
      expect(cmds.title("task.shift", { id: "a", days: -1 })).toBe("Move to the previous day");
      expect(cmds.title("task.shift", { id: "a", days: 1 })).toBe("Move to the next day");
      expect(sheet(cmds, "task.shift").map((k) => k.title)).toEqual([
        "Move 15 minutes earlier",
        "Move 15 minutes later",
        "Move to the previous day",
        "Move to the next day",
      ]);
    });
  });

  describe("task.create with an id (A20)", () => {
    const ID = "0192f0c0-0000-7000-8000-000000000001";

    it("the CREATE carries the id; undo hard-deletes it", () => {
      const f = setup();
      expect(f.cmds.run("task.create", { id: ID, title: "Call" })).toBe("ran");
      expect(f.engine.calls[0]![0]).toMatchObject({ op: Op.CREATE, id: ID });
      expect(f.engine.tasks.get(ID)!.title).toBe("Call");
      f.cmds.undo();
      expect(f.engine.tasks.has(ID)).toBe(false);
    });

    it("is unavailable for an id the store holds, live or trashed", () => {
      const f = setup({ tasks: [top(ID, "a"), top("gone", "b", { deletedAt: ts(2) })] });
      expect(f.cmds.available("task.create", { id: ID, title: "Call" })).toBe(false);
      expect(f.cmds.available("task.create", { id: "gone", title: "Call" })).toBe(false);
      expect(f.cmds.run("task.create", { id: ID, title: "Call" })).toBe("unavailable");
      expect(f.cmds.available("task.create", { title: "Call" })).toBe(true);
    });
  });

  describe("calendar.goToDate (A19)", () => {
    const deferred = () => {
      let resolve!: (d: number | undefined) => void;
      const p = new Promise<number | undefined>((r) => (resolve = r));
      return { p, resolve };
    };

    it("is titled Go to date…, bound to g d and available everywhere", () => {
      const f = setup();
      expect(f.cmds.title("calendar.goToDate")).toBe("Go to date…");
      expect(f.cmds.meta("calendar.goToDate").shortcut).toBe("g d");
      f.ctx.ui.route.mockReturnValue({ name: "settings" });
      expect(f.cmds.available("calendar.goToDate")).toBe(true);
    });

    it("goes home and shows the calendar pane before it asks, then scrolls there and focuses the calendar", async () => {
      const f = setup();
      f.ctx.calendar.attach({ scrollTo() {} });
      f.ctx.ui.route.mockReturnValue({ name: "settings" });
      f.ctx.ui.layout.mockReturnValue({ narrow: true, pane: "lists" });
      const d = deferred();
      f.ctx.ui.pickDate.mockReturnValue(d.p);
      const out = f.cmds.run("calendar.goToDate");
      expect(f.ctx.ui.navigate).toHaveBeenCalledWith({ name: "home" });
      expect(f.ctx.ui.showPane).toHaveBeenCalledWith("calendar");
      expect(f.ctx.ui.navigate.mock.invocationCallOrder[0]!).toBeLessThan(f.ctx.ui.showPane.mock.invocationCallOrder[0]!);
      expect(f.ctx.ui.showPane.mock.invocationCallOrder[0]!).toBeLessThan(f.ctx.ui.pickDate.mock.invocationCallOrder[0]!);
      expect(f.ctx.ui.pickDate).toHaveBeenCalledWith({ title: "Go to date" });
      expect(f.ctx.calendar.scrolls).toEqual([]);
      d.resolve(20000);
      expect(await done(out)).toEqual({ ok: true });
      expect(f.ctx.calendar.scrolls).toEqual([{ day: 20000 }]);
      expect(f.ctx.ui.focus).toHaveBeenCalledWith({ kind: "calendar" });
      expect(f.engine.calls).toHaveLength(0);
      expect(f.cmds.canUndo).toBe(false);
    });

    it("cancelled: nothing scrolled or focused", async () => {
      const f = setup();
      f.ctx.calendar.attach({ scrollTo() {} });
      expect(await done(f.cmds.run("calendar.goToDate"))).toEqual({ ok: false, error: "cancelled" });
      expect(f.ctx.ui.navigate).not.toHaveBeenCalled();
      expect(f.ctx.ui.showPane).not.toHaveBeenCalled();
      expect(f.ctx.calendar.scrolls).toEqual([]);
      expect(f.ctx.ui.focus).not.toHaveBeenCalled();
    });

    it("with a day (the month label's dropdown, UX polish 4): goes home, shows the calendar pane, scrolls there and focuses the calendar, no dialog", () => {
      const f = setup();
      f.ctx.calendar.attach({ scrollTo() {} });
      f.ctx.ui.route.mockReturnValue({ name: "settings" });
      f.ctx.ui.layout.mockReturnValue({ narrow: true, pane: "lists" });
      expect(f.cmds.available("calendar.goToDate", { day: 20000 })).toBe(true);
      expect(f.cmds.run("calendar.goToDate", { day: 20000 })).toBe("ran");
      expect(f.ctx.ui.navigate).toHaveBeenCalledWith({ name: "home" });
      expect(f.ctx.ui.showPane).toHaveBeenCalledWith("calendar");
      expect(f.ctx.calendar.scrolls).toEqual([{ day: 20000 }]);
      expect(f.ctx.ui.focus).toHaveBeenCalledWith({ kind: "calendar" });
      expect(f.ctx.ui.pickDate).not.toHaveBeenCalled();
      expect(f.engine.calls).toHaveLength(0);
      expect(f.cmds.canUndo).toBe(false);
    });

    it("a day that is not a whole epoch day does nothing", () => {
      const f = setup();
      f.ctx.calendar.attach({ scrollTo() {} });
      for (const day of [20000.5, Number.NaN, Infinity]) expect(f.cmds.run("calendar.goToDate", { day })).toBe("unavailable");
      expect(f.ctx.calendar.scrolls).toEqual([]);
      expect(f.ctx.ui.focus).not.toHaveBeenCalled();
      expect(f.ctx.ui.pickDate).not.toHaveBeenCalled();
    });

    it("g then d runs it, not the Day view", () => {
      const f = setup();
      expect(press(f, "g", { timeStamp: 100 }).handled).toBe(true);
      expect(press(f, "d", { timeStamp: 200 }).handled).toBe(true);
      expect(f.ctx.ui.pickDate).toHaveBeenCalledTimes(1);
      expect(f.ctx.calendar.view).toBe("week");
    });
  });

  describe("calendar.newTask (A20)", () => {
    it("focuses the calendar's keyboard draft, showing the calendar pane when narrow", () => {
      const f = setup();
      expect(f.cmds.title("calendar.newTask")).toBe("New task in calendar");
      expect(f.cmds.meta("calendar.newTask").shortcut).toBe("shift+c");
      expect(press(f, "C", { shiftKey: true }).handled).toBe(true);
      expect(f.ctx.ui.showPane).not.toHaveBeenCalled();
      expect(f.ctx.ui.focus).toHaveBeenLastCalledWith({ kind: "calendarDraft" });
      f.ctx.ui.layout.mockReturnValue({ narrow: true, pane: "lists" });
      f.cmds.run("calendar.newTask");
      expect(f.ctx.ui.showPane).toHaveBeenCalledWith("calendar");
      expect(f.engine.calls).toHaveLength(0);
    });

    it("is unavailable off home and without an Inbox", () => {
      const f = setup();
      f.ctx.ui.route.mockReturnValue({ name: "settings" });
      expect(f.cmds.available("calendar.newTask")).toBe(false);
      expect(setup({ inbox: false }).cmds.available("calendar.newTask")).toBe(false);
    });
  });
});

const liveTopLevelIds = (f: Fakes) => ids(f.engine.tasksIn(INBOX).filter((t) => !t.deletedAt && !t.parentTaskId));

describe("M5a: the panels, the backlog toggle and the trash commands", () => {
  const BL = TaskStatus.BACKLOG;
  const press = (f: Fakes, k: string, over: Partial<KeyEventLike> = {}) => {
    const preventDefault = vi.fn();
    const handled = f.cmds.handleKey({ key: k, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, target: null, preventDefault, ...over });
    return { handled, prevented: preventDefault.mock.calls.length > 0 };
  };
  const select = (f: Fakes, id: string) => f.ctx.ui.setSelection({ id, surface: "sidebar", key: `t:${id}` });
  const allDay = { scheduleKind: ScheduleKind.ALL_DAY, startDate: "2026-11-16", endDate: "2026-11-16" };
  const statusOf = (f: Fakes, id: string) => f.engine.tasks.get(id)!.status;
  const undoDepth = (f: Fakes) => {
    let n = 0;
    while (f.cmds.canUndo) {
      f.cmds.undo();
      n++;
    }
    return n;
  };

  describe("nav.backlog / nav.trash (A2)", () => {
    it("toggle the panel on home and focus its header; titles follow", () => {
      const f = setup();
      expect(f.cmds.title("nav.backlog")).toBe("Go to backlog");
      expect(f.cmds.title("nav.trash")).toBe("Go to trash");
      expect(f.cmds.run("nav.backlog")).toBe("ran");
      expect(f.ctx.ui.showPanel).toHaveBeenLastCalledWith("backlog");
      expect(f.ctx.ui.focus).toHaveBeenLastCalledWith({ kind: "panel" });
      expect(f.cmds.title("nav.backlog")).toBe("Close backlog");
      expect(f.cmds.title("nav.trash")).toBe("Go to trash");
      // The trash replaces the backlog; then closing the trash brings the lists back.
      f.cmds.run("nav.trash");
      expect(f.ctx.ui.showPanel).toHaveBeenLastCalledWith("trash");
      expect(f.cmds.title("nav.trash")).toBe("Close trash");
      f.cmds.run("nav.trash");
      expect(f.ctx.ui.showPanel).toHaveBeenLastCalledWith("lists");
      expect(f.ctx.ui.focus).toHaveBeenLastCalledWith({ kind: "panel" });
      expect(f.ctx.ui.navigate).not.toHaveBeenCalled();
      expect(f.engine.calls).toHaveLength(0);
      expect(f.cmds.canUndo).toBe(false);
    });

    it("from settings: home first, then the panel (open, never a close)", () => {
      const f = setup();
      f.ctx.ui.route.mockReturnValue({ name: "settings" });
      f.ctx.ui.shown = "backlog";
      expect(f.cmds.title("nav.backlog")).toBe("Go to backlog");
      f.cmds.run("nav.backlog");
      expect(f.ctx.ui.navigate).toHaveBeenCalledWith({ name: "home" });
      expect(f.ctx.ui.navigate.mock.invocationCallOrder[0]!).toBeLessThan(f.ctx.ui.showPanel.mock.invocationCallOrder[0]!);
      expect(f.ctx.ui.showPanel).toHaveBeenLastCalledWith("backlog");
    });

    it("narrow on the calendar pane: shows the lists pane and opens the panel, also when it is the one set", () => {
      const f = setup();
      f.ctx.ui.layout.mockReturnValue({ narrow: true, pane: "calendar" });
      f.ctx.ui.shown = "backlog";
      expect(f.cmds.title("nav.backlog")).toBe("Go to backlog");
      f.cmds.run("nav.backlog");
      expect(f.ctx.ui.showPane).toHaveBeenCalledWith("lists");
      expect(f.ctx.ui.showPanel).toHaveBeenLastCalledWith("backlog");
      f.ctx.ui.layout.mockReturnValue({ narrow: true, pane: "lists" });
      expect(f.cmds.title("nav.backlog")).toBe("Close backlog");
      f.cmds.run("nav.backlog");
      expect(f.ctx.ui.showPanel).toHaveBeenLastCalledWith("lists");
    });

    it("g b and g t; unavailable without an Inbox", () => {
      const f = setup();
      expect(f.cmds.meta("nav.backlog").shortcut).toBe("g b");
      expect(f.cmds.meta("nav.trash").shortcut).toBe("g t");
      expect(press(f, "g", { timeStamp: 0 }).handled).toBe(true);
      expect(press(f, "b", { timeStamp: 100 }).handled).toBe(true);
      expect(f.ctx.ui.shown).toBe("backlog");
      press(f, "g", { timeStamp: 200 });
      press(f, "t", { timeStamp: 300 });
      expect(f.ctx.ui.shown).toBe("trash");
      const g = setup({ inbox: false });
      expect(g.cmds.available("nav.backlog")).toBe(false);
      expect(g.cmds.available("nav.trash")).toBe(false);
    });
  });

  describe("task.toggleBacklog (A14)", () => {
    const tree = () =>
      setup({
        tasks: [
          top("p", "a", allDay),
          sub("c1", "p", "a", allDay),
          sub("c2", "p", "b", { status: DONE }),
          sub("c3", "p", "c", { deletedAt: ts(4) }),
          sub("c1a", "c1", "a"),
          top("q", "b"),
        ],
      });

    it("into: the task and its live open subtree become backlog, schedules cleared, one step restored by one undo", () => {
      const f = tree();
      expect(f.cmds.title("task.toggleBacklog", { id: "p" })).toBe("Move to backlog");
      expect(f.cmds.run("task.toggleBacklog", { id: "p" })).toBe("ran");
      expect(f.engine.calls).toHaveLength(1);
      expect(["p", "c1", "c1a", "c2", "c3"].map((id) => statusOf(f, id))).toEqual([BL, BL, BL, DONE, T]);
      expect(f.engine.tasks.get("p")!.scheduleKind).toBe(ScheduleKind.NONE);
      expect(f.engine.tasks.get("c1")!.scheduleKind).toBe(ScheduleKind.NONE);
      expect(f.ctx.ui.notify).toHaveBeenLastCalledWith({ message: "Moved to backlog", action: { label: "Undo", command: "app.undo" } });
      expect(f.cmds.title("task.toggleBacklog", { id: "p" })).toBe("Move out of backlog");
      expect(undoDepth(f)).toBe(1);
      expect(["p", "c1", "c1a", "c2"].map((id) => statusOf(f, id))).toEqual([T, T, T, DONE]);
      expect(sameSchedule(scheduleOf(f.engine.tasks.get("p")!), { kind: "allDay", start: "2026-11-16", end: "2026-11-16" })).toBe(true);
      expect(f.engine.tasks.get("c1")!.startDate).toBe("2026-11-16");
    });

    it("out: a backlog task whose parent is not backlog and its backlog subtree become to-do", () => {
      const f = setup({ tasks: [top("p", "a", { status: BL }), sub("c", "p", "a", { status: BL }), sub("d", "p", "b", { status: DONE }), top("q", "b"), sub("alone", "q", "a", { status: BL })] });
      expect(f.cmds.title("task.toggleBacklog", { id: "p" })).toBe("Move out of backlog");
      f.cmds.run("task.toggleBacklog", { id: "p" });
      expect(["p", "c", "d"].map((id) => statusOf(f, id))).toEqual([T, T, DONE]);
      expect(f.ctx.ui.notify).toHaveBeenLastCalledWith({ message: "Moved out of backlog", action: { label: "Undo", command: "app.undo" } });
      // A backlog subtask under a to-do parent comes out alone.
      expect(f.cmds.run("task.toggleBacklog", { id: "alone" })).toBe("ran");
      expect(statusOf(f, "alone")).toBe(T);
    });

    it("unavailable for a done task, a backlog subtask under a backlog parent, a trashed or missing task", () => {
      const f = setup({ tasks: [top("d", "a", { status: DONE }), top("p", "b", { status: BL }), sub("c", "p", "a", { status: BL }), top("gone", "c", { deletedAt: ts(3) })] });
      for (const id of ["d", "c", "gone", "nope"]) expect(f.cmds.available("task.toggleBacklog", { id }), id).toBe(false);
      expect(f.cmds.available("task.toggleBacklog", { id: "p" })).toBe(true);
    });

    it("b on the subject moves it in and out; with no subject it is not handled", () => {
      const f = tree();
      expect(press(f, "b")).toEqual({ handled: false, prevented: false });
      select(f, "q");
      expect(press(f, "b")).toEqual({ handled: true, prevented: true });
      expect(statusOf(f, "q")).toBe(BL);
      expect(press(f, "b").handled).toBe(true);
      expect(statusOf(f, "q")).toBe(T);
      expect(f.cmds.variants("task.toggleBacklog")).toEqual([{ id: "q" }]);
      expect(sheet(f.cmds, "task.toggleBacklog")).toEqual([{ shortcut: "b", title: "Move to backlog" }]);
      f.ctx.ui.setSelection(null);
      expect(sheet(f.cmds, "task.toggleBacklog")).toEqual([{ shortcut: "b", title: "Move to or out of backlog" }]);
    });
  });

  describe("task.create in the backlog (A16, C2)", () => {
    it("backlog: true creates a backlog task; with a schedule it is unavailable", () => {
      const f = setup();
      expect(f.cmds.run("task.create", { title: "Later", backlog: true })).toBe("ran");
      expect([...f.engine.tasks.values()][0]!.status).toBe(BL);
      const s: Schedule = { kind: "allDay", start: "2026-11-16", end: "2026-11-16" };
      expect(f.cmds.available("task.create", { title: "Later", backlog: true, schedule: s })).toBe(false);
      expect(f.cmds.available("task.create", { title: "Later", schedule: s })).toBe(true);
    });

    it("a schedule is refused by the derived status: under a backlog parent too, not only with backlog: true", () => {
      const f = setup({ tasks: [top("bp", "a", { status: BL }), sub("dp", "bp", "a", { status: DONE }), top("tp", "b")] });
      const s: Schedule = { kind: "allDay", start: "2026-11-16", end: "2026-11-16" };
      expect(f.cmds.available("task.create", { title: "x", parentId: "bp", schedule: s })).toBe(false);
      expect(f.cmds.available("task.create", { title: "x", parentId: "dp", schedule: s })).toBe(false);
      expect(f.cmds.available("task.create", { title: "x", parentId: "tp", schedule: s })).toBe(true);
      expect(f.cmds.available("task.create", { title: "x", parentId: "bp" })).toBe(true);
    });

    it("a subtask of a backlog parent is backlog; of a to-do parent to-do", () => {
      const f = setup({ tasks: [top("bp", "a", { status: BL }), top("tp", "b")] });
      f.cmds.run("task.create", { id: "n1", title: "x", parentId: "bp" });
      f.cmds.run("task.create", { id: "n2", title: "y", parentId: "tp" });
      expect(statusOf(f, "n1")).toBe(BL);
      expect(statusOf(f, "n2")).toBe(T);
    });

    it("under a done parent whose parent is backlog: the parent reopens as backlog and the child is backlog, one step", () => {
      const f = setup({ tasks: [top("bp", "a", { status: BL }), sub("dp", "bp", "a", { status: DONE })] });
      f.cmds.run("task.create", { id: "n", title: "x", parentId: "dp" });
      expect(f.engine.calls).toHaveLength(1);
      expect(statusOf(f, "dp")).toBe(BL);
      expect(statusOf(f, "n")).toBe(BL);
      f.cmds.undo();
      expect(statusOf(f, "dp")).toBe(DONE);
      expect(f.engine.tasks.has("n")).toBe(false);
    });
  });

  describe("leaving the backlog by a date (A15)", () => {
    const day = (d: string): Schedule => ({ kind: "allDay", start: d, end: d });

    it("task.setSchedule of a backlog parent takes its backlog subtree out; a second change of the session coalesces; one undo restores all", () => {
      const f = setup({ tasks: [top("p", "a", { status: BL }), sub("c", "p", "a", { status: BL }), sub("cc", "c", "a", { status: BL }), sub("d", "p", "b", { status: DONE })] });
      f.cmds.run("task.setSchedule", { id: "p", schedule: day("2026-11-16"), session: "s" });
      expect(["p", "c", "cc", "d"].map((id) => statusOf(f, id))).toEqual([T, T, T, DONE]);
      expect(f.engine.calls[0]!.map((m) => m.id)).toEqual(["p", "c", "cc"]);
      f.cmds.run("task.setSchedule", { id: "p", schedule: day("2026-11-17"), session: "s" });
      expect(f.engine.calls).toHaveLength(2);
      expect(f.engine.tasks.get("p")!.startDate).toBe("2026-11-17");
      expect(undoDepth(f)).toBe(1);
      expect(["p", "c", "cc"].map((id) => statusOf(f, id))).toEqual([BL, BL, BL]);
      expect(scheduleOf(f.engine.tasks.get("p")!).kind).toBe("none");
    });

    it("C4: no date for a backlog subtask of a backlog parent (its parent leaves first); a backlog subtask of a to-do parent may take one", () => {
      const f = setup({ tasks: [top("bp", "a", { status: BL }), sub("c", "bp", "a", { status: BL }), top("tp", "b"), sub("alone", "tp", "a", { status: BL })], now: new Date("2026-11-17T12:00:00Z") });
      expect(f.cmds.available("task.setSchedule", { id: "c", schedule: day("2026-11-16"), session: "s" })).toBe(false);
      expect(f.cmds.run("task.setSchedule", { id: "c", schedule: day("2026-11-16"), session: "s" })).toBe("unavailable");
      for (const preset of ["today", "tomorrow", "nextWeek", "clear"] as const) expect(f.cmds.available("task.schedulePreset", { id: "c", preset }), preset).toBe(false);
      expect(f.engine.calls).toHaveLength(0);
      expect(f.cmds.available("task.setSchedule", { id: "alone", schedule: day("2026-11-16"), session: "s" })).toBe(true);
      expect(f.cmds.available("task.schedulePreset", { id: "bp", preset: "today" })).toBe(true);
    });

    it("task.schedulePreset of a backlog parent takes its backlog subtree out in the same step", () => {
      const f = setup({ tasks: [top("p", "a", { status: BL }), sub("c", "p", "a", { status: BL })], now: new Date("2026-11-17T12:00:00Z") });
      f.cmds.run("task.schedulePreset", { id: "p", preset: "today" });
      expect(f.engine.calls).toHaveLength(1);
      expect([statusOf(f, "p"), statusOf(f, "c")]).toEqual([T, T]);
      // Removing a date leaves nothing: a to-do task, no subtree change.
      f.cmds.run("task.schedulePreset", { id: "p", preset: "clear" });
      expect(f.engine.calls[1]!.map((m) => m.id)).toEqual(["p"]);
    });
  });

  describe("other task commands and the backlog", () => {
    it("task.indent / task.outdent are unavailable for a backlog task (A13)", () => {
      const f = setup({ tasks: [top("a", "a", { status: BL }), top("b", "b", { status: BL }), sub("c", "a", "a", { status: BL })] });
      expect(f.cmds.available("task.indent", { id: "b" })).toBe(false);
      expect(f.cmds.available("task.outdent", { id: "c" })).toBe(false);
    });

    it("task.toggleDone reopens as backlog while the backlog panel shows (C1), as to-do elsewhere", () => {
      const f = setup({ tasks: [top("a", "a", { status: DONE }), top("b", "b", { status: DONE }), top("dated", "c", { status: DONE, ...allDay })] });
      f.cmds.run("task.toggleDone", { id: "a" });
      expect(statusOf(f, "a")).toBe(T);
      f.ctx.ui.shown = "backlog";
      f.cmds.run("task.toggleDone", { id: "b" });
      expect(statusOf(f, "b")).toBe(BL);
      // An undated subtask of an open to-do parent reopens as to-do (C1 completed).
      f.engine.tasks.set("p", top("p", "d"));
      f.engine.tasks.set("s", sub("s", "p", "a", { status: DONE }));
      f.cmds.run("task.toggleDone", { id: "s" });
      expect(statusOf(f, "s")).toBe(T);
      // A dated task (unchecked in the calendar) keeps its day: it reopens as to-do.
      f.cmds.run("task.toggleDone", { id: "dated" });
      expect(statusOf(f, "dated")).toBe(T);
      expect(f.engine.tasks.get("dated")!.startDate).toBe("2026-11-16");
    });

    it("task.move into a done parent whose parent is backlog: the parent and the moved subtree become backlog (C2)", () => {
      const f = setup({ tasks: [top("bp", "a", { status: BL }), sub("dp", "bp", "a", { status: DONE }), top("m", "b", allDay), sub("mc", "m", "a")] });
      expect(f.cmds.run("task.move", { id: "m", listId: INBOX, parentId: "dp", index: 0 })).toBe("ran");
      expect(f.engine.calls).toHaveLength(1);
      expect(["dp", "m", "mc"].map((id) => statusOf(f, id))).toEqual([BL, BL, BL]);
      expect(f.engine.tasks.get("m")!).toMatchObject({ parentTaskId: "dp", scheduleKind: ScheduleKind.NONE });
      f.cmds.undo();
      expect(["dp", "m", "mc"].map((id) => statusOf(f, id))).toEqual([DONE, T, T]);
      expect(f.engine.tasks.get("m")!).toMatchObject({ parentTaskId: "", scheduleKind: ScheduleKind.ALL_DAY });
    });
  });

  describe("trash commands (A21-A23, ADR 0016)", () => {
    const gone = (at: number, batch: string) => ({ deletedAt: ts(at), trashBatchId: batch });
    const trash = () =>
      setup({
        lists: [list("work", { name: "Work", ...gone(50, "bl") }), list("sub", { name: "Sub", parentId: "work", ...gone(50, "bl") })],
        tasks: [
          task("w1", { listId: "work", status: T, ...gone(50, "bl") }),
          task("w2", { listId: "sub", status: T, ...gone(50, "bl") }),
          task("w3", { listId: "work", status: T, ...gone(50, "bl") }),
          task("old", { listId: "sub", title: "Old", status: T, ...gone(40, "bt") }),
          top("p", "a", { title: "Parent", status: DONE }),
          sub("s1", "p", "a", { title: "Buy milk", ...gone(60, "bs") }),
          sub("s1a", "s1", "a", gone(60, "bs")),
          task("orphan", { listId: "vanished", status: T, ...gone(30, "bx") }),
        ],
        tags: [tg("urgent", "urgent", gone(70, "bg"))],
      });
    const WORK = { kind: "list" as const, id: "work", batch: "bl" };
    const OLD = { kind: "task" as const, id: "old", batch: "bt" };
    const MILK = { kind: "task" as const, id: "s1", batch: "bs" };
    const URGENT = { kind: "tag" as const, id: "urgent", batch: "bg" };

    it("trash.restore: available for a root whose container is live; refused for a nested root, a non-root, a missing container", () => {
      const f = trash();
      expect(f.cmds.title("trash.restore", WORK)).toBe("Restore");
      expect(f.cmds.available("trash.restore", WORK)).toBe(true);
      expect(f.cmds.available("trash.restore", URGENT)).toBe(true);
      expect(f.cmds.available("trash.restore", OLD)).toBe(false);
      expect(f.cmds.available("trash.restore", { kind: "list", id: "sub", batch: "bl" })).toBe(false);
      expect(f.cmds.available("trash.restore", { kind: "task", id: "orphan", batch: "bx" })).toBe(false);
    });

    it("trash.restore: one RESTORE with the batch, the notice, undone by one undo", () => {
      const f = trash();
      expect(f.cmds.run("trash.restore", WORK)).toBe("ran");
      expect(f.engine.calls).toEqual([[expect.objectContaining({ op: Op.RESTORE, entity: EntityKind.LIST, id: "work", trashBatchId: "bl" })]]);
      expect(f.engine.lists.get("work")!.deletedAt).toBeUndefined();
      expect(f.ctx.ui.notify).toHaveBeenLastCalledWith({ message: "List restored", action: { label: "Undo", command: "app.undo" } });
      f.cmds.undo();
      expect(f.engine.calls[1]).toEqual([expect.objectContaining({ op: Op.DELETE, entity: EntityKind.LIST, id: "work" })]);
      expect(f.engine.lists.get("work")!.deletedAt).toBeDefined();
      f.cmds.run("trash.restore", URGENT);
      expect(f.ctx.ui.notify).toHaveBeenLastCalledWith({ message: "Tag restored", action: { label: "Undo", command: "app.undo" } });
    });

    it("trash.restore of a goal: one RESTORE of its batch, its check-ins back with it, \"Goal restored\", undone by one undo (goals spec §4.4)", () => {
      const f = setup({ goals: [goal("run", { title: "Run", ...gone(80, "bo") })], goalCheckins: [goalCheckin("c1", "run", gone(80, "bo"))] });
      const RUN = { kind: "goal" as const, id: "run", batch: "bo" };
      expect(f.cmds.available("trash.restore", RUN)).toBe(true);
      expect(f.cmds.run("trash.restore", RUN)).toBe("ran");
      expect(f.engine.calls).toEqual([[expect.objectContaining({ op: Op.RESTORE, entity: EntityKind.GOAL, id: "run", trashBatchId: "bo" })]]);
      expect(f.engine.goals.get("run")?.title).toBe("Run");
      expect(f.engine.checkinsOf("run").map((c) => c.id)).toEqual(["c1"]);
      expect(f.ctx.ui.notify).toHaveBeenLastCalledWith({ message: "Goal restored", action: { label: "Undo", command: "app.undo" } });
      f.cmds.undo();
      expect(f.engine.calls[1]).toEqual([expect.objectContaining({ op: Op.DELETE, entity: EntityKind.GOAL, id: "run" })]);
      expect(f.engine.goals.has("run")).toBe(false);
    });

    it("trash.restore of an open task under a done parent reopens the parent in the same step", () => {
      const f = trash();
      f.cmds.run("trash.restore", MILK);
      expect(f.engine.calls).toHaveLength(1);
      expect(f.engine.calls[0]!.map((m) => [m.op, m.id])).toEqual([
        [Op.RESTORE, "s1"],
        [Op.UPDATE, "p"],
      ]);
      expect(statusOf(f, "p")).toBe(T);
      expect(f.ctx.ui.notify).toHaveBeenLastCalledWith({ message: "Task restored", action: { label: "Undo", command: "app.undo" } });
      expect(undoDepth(f)).toBe(1);
      expect(statusOf(f, "p")).toBe(DONE);
      expect(f.engine.tasks.get("s1")!.deletedAt).toBeDefined();
    });

    it("undo of a restore into the backlog brings the restored subtree's statuses and dates back (C2, ADR 0016)", () => {
      const f = setup({ tasks: [top("p", "a"), sub("s", "p", "a"), sub("c1", "s", "a", allDay), sub("c2", "s", "b", allDay)] });
      f.cmds.run("task.delete", { id: "s" });
      // The server cascades the delete to the live subtree, in the same batch.
      const batch = f.engine.tasks.get("s")!.trashBatchId;
      for (const id of ["c1", "c2"]) f.engine.tasks.set(id, { ...f.engine.tasks.get(id)!, deletedAt: ts(9), trashBatchId: batch });
      f.cmds.run("task.toggleBacklog", { id: "p" });
      expect(f.cmds.run("trash.restore", { kind: "task", id: "s", batch })).toBe("ran");
      expect(["s", "c1", "c2"].map((id) => statusOf(f, id))).toEqual([BL, BL, BL]);
      expect(f.engine.tasks.get("c1")!.scheduleKind).toBe(ScheduleKind.NONE);
      f.cmds.undo();
      expect(f.engine.calls.at(-1)!.map((m) => [m.op, m.id])).toEqual([
        [Op.UPDATE, "c2"],
        [Op.UPDATE, "c1"],
        [Op.UPDATE, "s"],
        [Op.DELETE, "s"],
      ]);
      expect(["s", "c1", "c2"].map((id) => statusOf(f, id))).toEqual([T, T, T]);
      for (const id of ["c1", "c2"]) expect(f.engine.tasks.get(id)!).toMatchObject({ scheduleKind: ScheduleKind.ALL_DAY, startDate: "2026-11-16", endDate: "2026-11-16" });
    });

    it("trash.purge asks first: cancelled sends nothing", async () => {
      const f = trash();
      f.ctx.ui.confirm.mockResolvedValue(false);
      expect(await done(f.cmds.run("trash.purge", WORK))).toEqual({ ok: false, error: "cancelled" });
      expect(f.ctx.ui.confirm).toHaveBeenCalledWith({
        title: "Delete “Work” forever?",
        body: "It holds 1 list and 3 tasks. Items deleted from it before go too. This cannot be undone.",
        confirmLabel: "Delete forever",
        danger: true,
      });
      expect(f.engine.calls).toHaveLength(0);
    });

    it("trash.purge confirmed: one batch PURGE, no undo entry, an earlier redo kept", async () => {
      const f = trash();
      f.cmds.run("task.rename", { id: "p", title: "Renamed" });
      f.cmds.undo();
      expect(f.cmds.canRedo).toBe(true);
      expect(await done(f.cmds.run("trash.purge", MILK))).toEqual({ ok: true });
      expect(f.ctx.ui.confirm).toHaveBeenLastCalledWith(expect.objectContaining({ title: "Delete “Buy milk” forever?", body: "It has 1 subtask. This cannot be undone." }));
      expect(f.engine.calls.at(-1)).toEqual([expect.objectContaining({ op: Op.PURGE, entity: EntityKind.TASK, id: "s1", trashBatchId: "bs" })]);
      expect(f.cmds.canUndo).toBe(false);
      expect(f.cmds.canRedo).toBe(true);
      expect(f.cmds.meta("trash.purge").danger).toBe(true);
      expect(f.cmds.meta("trash.purgeNow")).toMatchObject({ internal: true, danger: true });
    });

    it("trash.purge of a nested entry is allowed (only its restore is not); a tag has no holds line; a non-root is unavailable", async () => {
      const f = trash();
      expect(f.cmds.available("trash.purge", OLD)).toBe(true);
      await done(f.cmds.run("trash.purge", URGENT));
      expect(f.ctx.ui.confirm).toHaveBeenLastCalledWith(expect.objectContaining({ title: "Delete “urgent” forever?", body: "This cannot be undone." }));
      expect(f.cmds.available("trash.purge", { kind: "list", id: "sub", batch: "bl" })).toBe(false);
      expect(f.cmds.available("trash.purgeNow", { kind: "list", id: "sub", batch: "bl" })).toBe(false);
    });

    it("trash.empty: one PURGE per top root, nested and hidden entries skipped, after a confirm counting the listed entries; no undo entry", async () => {
      const f = trash();
      expect(f.cmds.title("trash.empty")).toBe("Empty trash");
      expect(await done(f.cmds.run("trash.empty"))).toEqual({ ok: true });
      // Listed: Work, Old (nested), Buy milk, urgent; the orphan's container is missing (hidden).
      expect(f.ctx.ui.confirm).toHaveBeenCalledWith({ title: "Empty the trash?", body: "4 items are deleted forever. This cannot be undone.", confirmLabel: "Empty trash", danger: true });
      expect(f.engine.calls).toHaveLength(1);
      expect(f.engine.calls[0]!.map((m) => [m.op, m.id, m.trashBatchId])).toEqual([
        [Op.PURGE, "urgent", "bg"],
        [Op.PURGE, "s1", "bs"],
        [Op.PURGE, "work", "bl"],
      ]);
      expect(f.cmds.canUndo).toBe(false);
      expect(f.cmds.meta("trash.emptyNow")).toMatchObject({ internal: true, danger: true });
    });

    it("trash.empty: one entry reads 'item is'; cancelled sends nothing; unavailable on an empty trash", async () => {
      const f = setup({ tags: [tg("g", "g", gone(1, "b"))] });
      f.ctx.ui.confirm.mockResolvedValue(false);
      expect(await done(f.cmds.run("trash.empty"))).toEqual({ ok: false, error: "cancelled" });
      expect(f.ctx.ui.confirm).toHaveBeenCalledWith(expect.objectContaining({ body: "1 item is deleted forever. This cannot be undone." }));
      expect(f.engine.calls).toHaveLength(0);
      expect(setup().cmds.available("trash.empty")).toBe(false);
      expect(setup().cmds.available("trash.emptyNow")).toBe(false);
    });

    it("the trash commands have no variants; restore and purge refuse no arguments (the palette's rule)", () => {
      const f = trash();
      const loose = f.cmds as unknown as { available(id: CommandId, a?: unknown): boolean };
      for (const id of ["trash.restore", "trash.purge", "trash.purgeNow"] as const) {
        expect(f.cmds.variants(id), id).toBeUndefined();
        expect(loose.available(id), id).toBe(false);
      }
    });
  });
});

describe("M5b: occurrences of repeating tasks and the repeat commands (spec §5.1)", () => {
  // Monday 16 Nov 2026, noon UTC: the same date in every device zone the tests run in.
  const NOW = new Date("2026-11-16T12:00:00Z");
  const WEEKLY = "FREQ=WEEKLY;BYDAY=MO";
  const day = (d: string): Schedule => ({ kind: "allDay", start: d, end: d });
  const press = (f: Fakes, k: string, over: Partial<KeyEventLike> = {}) =>
    f.cmds.handleKey({ key: k, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, target: null, preventDefault: () => {}, ...over });
  /** The weekly stand-up on Mondays from 16 Nov (current), so 23 and 30 Nov are virtual occurrences. */
  const series = (rrule = WEEKLY, over: Partial<Task> = {}) => repeating("w", rrule, "2026-11-16", { listId: INBOX, sortKey: "m", title: "Stand-up", ...over });
  const on = (tasks: Task[], o: { tags?: Tag[]; taskTags?: TaskTag[] } = {}) => setup({ tasks, now: NOW, ...o });
  const w = (f: Fakes) => f.engine.tasks.get("w")!;
  /** The live tasks other than the series (the copies). */
  const copies = (f: Fakes) => [...f.engine.tasks.values()].filter((t) => t.id !== "w" && !t.parentTaskId && !t.deletedAt);
  const onCalendar = (f: Fakes, occurrence?: string) => f.ctx.ui.setSelection({ id: "w", surface: "calendar", ...(occurrence ? { occurrence } : {}) });
  const undoNotice = (message: string) => ({ message, action: { label: "Undo", command: "app.undo" } });

  it("registers the new commands in the spec's order, the internal one flagged", () => {
    const f = setup();
    const at = (id: CommandId) => f.cmds.ids().indexOf(id);
    expect(at("task.deleteRepeat")).toBe(at("task.delete") + 1);
    // M5c's task.setReminders sits after task.setRepeat.
    expect([at("task.setRepeat"), at("task.skipOccurrence"), at("task.detachOccurrence")]).toEqual([1, 3, 4].map((n) => at("task.schedulePreset") + n));
    expect(f.cmds.meta("task.deleteRepeat")).toMatchObject({ internal: true, danger: true });
    expect(f.cmds.title("task.skipOccurrence", { id: "w" })).toBe("Skip this occurrence");
    expect(f.cmds.title("task.detachOccurrence", { id: "w" })).toBe("Edit this occurrence separately");
    expect(f.cmds.keywords("task.setRepeat")).toEqual(["repeat", "recurring", "every", "daily", "weekly", "monthly", "yearly"]);
  });

  describe("task.toggleDone (A16, A21, A22)", () => {
    it("x on a selected virtual occurrence: a done copy and an exdate, the selection on the copy, the notice; one undo removes both", () => {
      const f = on([series()], { tags: [tg(G1, "g")], taskTags: [taskTag("w", G1)] });
      onCalendar(f, "2026-11-23");
      expect(f.cmds.keyFor("task.toggleDone", { id: "w", occurrence: "2026-11-23" })).toBe("x");
      expect(press(f, "x")).toBe(true);
      const [copy, ...more] = copies(f);
      expect(more).toEqual([]);
      expect(copy).toMatchObject({ status: DONE, startDate: "2026-11-23", rrule: "", title: "Stand-up" });
      expect(tagIdsOf(f, copy!.id)).toEqual([G1]);
      expect(w(f)).toMatchObject({ startDate: "2026-11-16", exdates: ["2026-11-23"], status: T });
      expect(f.ctx.ui.select).toHaveBeenCalledWith({ id: copy!.id });
      expect(f.ctx.ui.selection()).toEqual({ id: copy!.id, surface: "calendar", items: [{ id: copy!.id, surface: "calendar" }] });
      expect(f.ctx.ui.notify).toHaveBeenLastCalledWith(undoNotice("Completed · next Mon 30 Nov"));
      expect(f.engine.calls).toHaveLength(1);
      f.cmds.undo();
      expect(f.engine.tasks.has(copy!.id)).toBe(false);
      expect(w(f).exdates).toEqual([]);
      expect(f.cmds.canUndo).toBe(false);
    });

    it("x on a selected sidebar series: its current occurrence completes and the series advances; the selection stays", () => {
      const f = on([series()]);
      f.ctx.ui.setSelection({ id: "w", surface: "sidebar", key: "t:w" });
      expect(press(f, "x")).toBe(true);
      expect(copies(f)).toMatchObject([{ status: DONE, startDate: "2026-11-16" }]);
      expect(w(f)).toMatchObject({ startDate: "2026-11-23", status: T, rrule: WEEKLY });
      expect(f.ctx.ui.select).not.toHaveBeenCalled();
      expect(f.ctx.ui.notify).toHaveBeenLastCalledWith(undoNotice("Completed · next Mon 23 Nov"));
      f.cmds.undo();
      expect(copies(f)).toEqual([]);
      expect(w(f).startDate).toBe("2026-11-16");
    });

    it("the selected current card (its occurrence, or none for a completion-mode series) moves the selection to the copy", () => {
      const f = on([series()]);
      onCalendar(f, "2026-11-16");
      press(f, "x");
      expect(f.ctx.ui.select).toHaveBeenCalledWith({ id: copies(f)[0]!.id });
      const g = on([series("FREQ=WEEKLY", { repeatMode: RepeatMode.COMPLETION })]);
      onCalendar(g);
      press(g, "x");
      expect(g.ctx.ui.select).toHaveBeenCalledWith({ id: copies(g)[0]!.id });
      expect(w(g).startDate).toBe("2026-11-23");
    });

    it("tells the app the series and the done copy; without a copy, the series alone", () => {
      const f = on([series()]);
      onCalendar(f, "2026-11-16");
      f.cmds.run("task.toggleDone", { id: "w" });
      const [copy] = copies(f);
      expect(f.ctx.ui.completed).toHaveBeenCalledTimes(1);
      expect(f.ctx.ui.completed).toHaveBeenCalledWith({ ids: ["w", copy!.id] });

      const g = on([series(`${WEEKLY};COUNT=1`)]);
      onCalendar(g, "2026-11-16");
      g.cmds.run("task.toggleDone", { id: "w" });
      expect(g.ctx.ui.completed).toHaveBeenCalledWith({ ids: ["w"] });
    });

    it("a stale occurrence does not call it", () => {
      const f = on([series()]);
      f.cmds.run("task.toggleDone", { id: "w", occurrence: "2026-11-17" });
      expect(f.ctx.ui.completed).not.toHaveBeenCalled();
    });

    it("the last occurrence completes the task as any task; the notice says the series ended", () => {
      const f = on([series(`${WEEKLY};COUNT=1`)]);
      onCalendar(f, "2026-11-16");
      expect(f.cmds.run("task.toggleDone", { id: "w" })).toBe("ran");
      expect(w(f).status).toBe(DONE);
      expect(copies(f)).toEqual([]);
      expect(f.ctx.ui.select).not.toHaveBeenCalled();
      expect(f.ctx.ui.notify).toHaveBeenLastCalledWith(undoNotice("Completed · the series ended"));
      // Done, it is no series any more: x reopens it as before.
      expect(f.cmds.title("task.toggleDone", { id: "w" })).toBe("Mark as not done");
    });

    it("a stale occurrence is unavailable; a stale selected occurrence leaves the subject the series", () => {
      const f = on([series()]);
      for (const occurrence of ["2026-11-17", "2026-11-09", "not a date"]) expect(f.cmds.available("task.toggleDone", { id: "w", occurrence }), occurrence).toBe(false);
      expect(on([top("a", "a")]).cmds.available("task.toggleDone", { id: "a", occurrence: "2026-11-16" })).toBe(false);
      onCalendar(f, "2026-11-17");
      expect(f.cmds.variants("task.toggleDone")).toEqual([{ id: "w" }]);
      onCalendar(f, "2026-11-30");
      expect(f.cmds.variants("task.toggleDone")).toEqual([{ id: "w", occurrence: "2026-11-30" }]);
      // Commands that take no occurrence get the id alone.
      expect(f.cmds.variants("task.pickList")).toEqual([{ id: "w" }]);
    });
  });

  describe("a schedule change of an occurrence detaches it (A14)", () => {
    it("task.setSchedule with an occurrence: a to-do copy there and an exdate; each call its own step, also in one session", () => {
      const f = on([series()]);
      onCalendar(f, "2026-11-23");
      expect(f.cmds.run("task.setSchedule", { id: "w", occurrence: "2026-11-23", schedule: day("2026-11-25"), session: "s" })).toBe("ran");
      const [copy] = copies(f);
      expect(copy).toMatchObject({ status: T, startDate: "2026-11-25", rrule: "" });
      expect(w(f)).toMatchObject({ startDate: "2026-11-16", exdates: ["2026-11-23"] });
      expect(f.ctx.ui.select).toHaveBeenLastCalledWith({ id: copy!.id });
      expect(f.cmds.run("task.setSchedule", { id: "w", occurrence: "2026-11-30", schedule: day("2026-12-02"), session: "s" })).toBe("ran");
      expect(w(f).exdates).toEqual(["2026-11-23", "2026-11-30"]);
      f.cmds.undo();
      expect(w(f).exdates).toEqual(["2026-11-23"]);
      expect(copies(f).map((t) => t.startDate)).toEqual(["2026-11-25"]);
      f.cmds.undo();
      expect(copies(f)).toEqual([]);
      expect(f.cmds.canUndo).toBe(false);
    });

    it("the current occurrence: the copy and the series' advance; unavailable for no date, the same schedule or a stale occurrence", () => {
      const f = on([series()]);
      expect(f.cmds.run("task.setSchedule", { id: "w", occurrence: "2026-11-16", schedule: day("2026-11-17"), session: "s" })).toBe("ran");
      expect(copies(f)).toMatchObject([{ startDate: "2026-11-17", status: T }]);
      expect(w(f).startDate).toBe("2026-11-23");
      expect(f.ctx.ui.select).not.toHaveBeenCalled();
      expect(f.cmds.available("task.setSchedule", { id: "w", occurrence: "2026-11-30", schedule: { kind: "none" }, session: "s" })).toBe(false);
      expect(f.cmds.available("task.setSchedule", { id: "w", occurrence: "2026-11-30", schedule: day("2026-11-30"), session: "s" })).toBe(false);
      expect(f.cmds.available("task.setSchedule", { id: "w", occurrence: "2026-11-16", schedule: day("2026-11-18"), session: "s" })).toBe(false);
    });

    it("the last occurrence takes the change itself and drops its repeat; the selection names the task", () => {
      const f = on([series(`${WEEKLY};COUNT=1`)]);
      onCalendar(f, "2026-11-16");
      expect(f.cmds.run("task.setSchedule", { id: "w", occurrence: "2026-11-16", schedule: day("2026-11-18"), session: "s" })).toBe("ran");
      expect(copies(f)).toEqual([]);
      expect(w(f)).toMatchObject({ startDate: "2026-11-18", rrule: "" });
      expect(f.ctx.ui.select).toHaveBeenLastCalledWith({ id: "w" });
    });

    it("without an occurrence the series' start moves and the rule stays (A37); no date clears the repeat, undo brings it back (A5)", () => {
      const f = on([series()]);
      expect(f.cmds.run("task.setSchedule", { id: "w", schedule: day("2026-11-17"), session: "s" })).toBe("ran");
      expect(w(f)).toMatchObject({ startDate: "2026-11-17", rrule: WEEKLY });
      expect(copies(f)).toEqual([]);
      expect(f.cmds.run("task.setSchedule", { id: "w", schedule: { kind: "none" }, session: "t" })).toBe("ran");
      expect(w(f)).toMatchObject({ scheduleKind: ScheduleKind.NONE, rrule: "" });
      f.cmds.undo();
      expect(w(f)).toMatchObject({ startDate: "2026-11-17", rrule: WEEKLY });
    });

    it("shift+ArrowRight three times on a selected occurrence: the detach is one undo entry, the moves of the copy a second", () => {
      const f = on([series()]);
      onCalendar(f, "2026-11-23");
      for (let i = 0; i < 3; i++) expect(press(f, "ArrowRight", { shiftKey: true, repeat: i > 0 }), `press ${i}`).toBe(true);
      expect(copies(f).map((t) => t.startDate)).toEqual(["2026-11-26"]);
      expect(w(f)).toMatchObject({ startDate: "2026-11-16", exdates: ["2026-11-23"] });
      f.cmds.undo();
      expect(copies(f).map((t) => t.startDate)).toEqual(["2026-11-24"]);
      f.cmds.undo();
      expect(copies(f)).toEqual([]);
      expect(w(f).exdates).toEqual([]);
      expect(f.cmds.canUndo).toBe(false);
    });

    it("task.schedulePreset with an occurrence detaches to the preset's date; Remove date there is unavailable", () => {
      const f = on([series()]);
      onCalendar(f, "2026-11-30");
      const rows = (f.cmds.variants("task.schedulePreset") ?? []).filter((a) => f.cmds.available("task.schedulePreset", a as never));
      expect(rows).toEqual([
        { id: "w", preset: "today", occurrence: "2026-11-30" },
        { id: "w", preset: "tomorrow", occurrence: "2026-11-30" },
        { id: "w", preset: "nextWeek", occurrence: "2026-11-30" },
      ]);
      expect(f.cmds.available("task.schedulePreset", { id: "w", preset: "clear", occurrence: "2026-11-30" })).toBe(false);
      expect(f.cmds.run("task.schedulePreset", { id: "w", preset: "tomorrow", occurrence: "2026-11-30" })).toBe("ran");
      expect(copies(f)).toMatchObject([{ startDate: "2026-11-17", status: T }]);
      expect(w(f).exdates).toEqual(["2026-11-30"]);
      expect(f.ctx.ui.select).toHaveBeenLastCalledWith({ id: copies(f)[0]!.id });
    });
  });

  describe("task.delete on a series asks the scope (A18, A20)", () => {
    const ASK = {
      title: "Delete “Stand-up”?",
      body: "This task repeats.",
      choices: [
        { value: "this", label: "Only this recurrence" },
        { value: "future", label: "All future recurrences" },
        { value: "unfinished", label: "All unfinished recurrences", danger: true },
      ],
    };
    const ask = async (f: Fakes, answer: string | undefined, occurrence?: string) => {
      f.ctx.ui.answer = answer;
      return await done(f.cmds.run("task.delete", { id: "w", ...(occurrence ? { occurrence } : {}) }));
    };

    it("asks the three choices in order; cancel does nothing", async () => {
      const f = on([series()]);
      expect(await ask(f, undefined, "2026-11-23")).toEqual({ ok: false, error: "cancelled" });
      expect(f.ctx.ui.ask).toHaveBeenCalledWith(ASK);
      expect(f.engine.calls).toHaveLength(0);
    });

    it("Backspace on a selected occurrence asks with that occurrence", async () => {
      const f = on([series()]);
      onCalendar(f, "2026-11-23");
      f.ctx.ui.answer = "this";
      expect(press(f, "Backspace")).toBe(true);
      await vi.waitFor(() => expect(w(f).exdates).toEqual(["2026-11-23"]));
    });

    it("Only this recurrence: a virtual one is exdated, the current one advances; the notice", async () => {
      const f = on([series()]);
      onCalendar(f, "2026-11-23");
      expect(await ask(f, "this", "2026-11-23")).toEqual({ ok: true });
      expect(w(f)).toMatchObject({ exdates: ["2026-11-23"], startDate: "2026-11-16" });
      expect(f.ctx.ui.notify).toHaveBeenLastCalledWith(undoNotice("Occurrence deleted"));
      // C9: the series' current card, with its occurrence (a press on it would select the same).
      expect(f.ctx.ui.select).toHaveBeenLastCalledWith({ id: "w", occurrence: "2026-11-16" });
      expect(await ask(f, "this")).toEqual({ ok: true });
      expect(w(f)).toMatchObject({ startDate: "2026-11-30", exdates: [] });
      expect(f.ctx.ui.select).toHaveBeenLastCalledWith({ id: "w", occurrence: "2026-11-30" });
      f.cmds.undo();
      f.cmds.undo();
      expect(w(f)).toMatchObject({ startDate: "2026-11-16", exdates: [] });
      expect(copies(f)).toEqual([]);
    });

    it("All future recurrences: the rule ends before a virtual one; at the current one the task is trashed", async () => {
      const f = on([series(`${WEEKLY};COUNT=5`)]);
      expect(await ask(f, "future", "2026-11-30")).toEqual({ ok: true });
      expect(w(f).rrule).toBe(`${WEEKLY};UNTIL=20261129`);
      expect(f.ctx.ui.notify).toHaveBeenLastCalledWith(undoNotice("Repeat ends before Mon 30 Nov"));
      f.cmds.undo();
      expect(w(f).rrule).toBe(`${WEEKLY};COUNT=5`);
      expect(await ask(f, "future", "2026-11-16")).toEqual({ ok: true });
      expect(w(f).deletedAt).toBeDefined();
      expect(f.ctx.ui.notify).toHaveBeenLastCalledWith(undoNotice("Task deleted"));
    });

    it("All unfinished recurrences trashes the task, also from a virtual occurrence; undo restores it", async () => {
      const f = on([series()]);
      expect(await ask(f, "unfinished", "2026-11-30")).toEqual({ ok: true });
      expect(w(f).deletedAt).toBeDefined();
      expect(f.ctx.ui.notify).toHaveBeenLastCalledWith(undoNotice("Task deleted"));
      f.cmds.undo();
      expect(w(f).deletedAt).toBeUndefined();
    });

    it("a stale occurrence is unavailable; a task that does not repeat is deleted at once, without the question", () => {
      const f = on([series(), top("a", "a")]);
      expect(f.cmds.available("task.delete", { id: "w", occurrence: "2026-11-24" })).toBe(false);
      expect(f.cmds.run("task.delete", { id: "a" })).toBe("ran");
      expect(f.engine.tasks.get("a")!.deletedAt).toBeDefined();
      expect(f.ctx.ui.ask).not.toHaveBeenCalled();
    });

    it("task.deleteRepeat: one UPDATE with UNTIL at a virtual occurrence; Only this at the last occurrence trashes the task", () => {
      const f = on([series()]);
      expect(f.cmds.run("task.deleteRepeat", { id: "w", occurrence: "2026-11-23", scope: "future" })).toBe("ran");
      expect(f.engine.calls.at(-1)!.map((m) => [m.op, m.mask?.paths])).toEqual([[Op.UPDATE, ["rrule", "repeat_mode"]]]);
      expect(w(f).rrule).toBe(`${WEEKLY};UNTIL=20261122`);
      const g = on([series(`${WEEKLY};COUNT=1`)]);
      expect(g.cmds.run("task.deleteRepeat", { id: "w", scope: "this" })).toBe("ran");
      expect(w(g).deletedAt).toBeDefined();
      expect(g.cmds.available("task.deleteRepeat", { id: "w", scope: "nope" as "this" })).toBe(false);
      expect(g.cmds.variants("task.deleteRepeat")).toBeUndefined();
    });
  });

  describe("task.skipOccurrence and task.detachOccurrence (A14, A15, A19)", () => {
    it("skip in completion mode moves a calendar selection to the series without an occurrence (its cards carry none, C9)", () => {
      const f = on([series("FREQ=DAILY", { repeatMode: RepeatMode.COMPLETION })]);
      onCalendar(f);
      expect(f.cmds.run("task.skipOccurrence", { id: "w" })).toBe("ran");
      expect(f.ctx.ui.select).toHaveBeenLastCalledWith({ id: "w" });
    });

    it("skip: an exdate for a virtual one (the selection back on the series), the advance for the current one, the notice", () => {
      const f = on([series()]);
      onCalendar(f, "2026-11-23");
      expect(f.cmds.variants("task.skipOccurrence")).toEqual([{ id: "w", occurrence: "2026-11-23" }]);
      expect(f.cmds.run("task.skipOccurrence", { id: "w", occurrence: "2026-11-23" })).toBe("ran");
      expect(w(f).exdates).toEqual(["2026-11-23"]);
      expect(f.ctx.ui.notify).toHaveBeenLastCalledWith(undoNotice("Skipped · next Mon 30 Nov"));
      expect(f.ctx.ui.select).toHaveBeenLastCalledWith({ id: "w", occurrence: "2026-11-16" });
      expect(f.cmds.run("task.skipOccurrence", { id: "w" })).toBe("ran");
      expect(w(f)).toMatchObject({ startDate: "2026-11-30", exdates: [] });
      expect(f.ctx.ui.select).toHaveBeenLastCalledWith({ id: "w", occurrence: "2026-11-30" });
      expect(f.ctx.ui.notify).toHaveBeenLastCalledWith(undoNotice("Skipped · next Mon 30 Nov"));
    });

    it("completion mode: skip and Only this of a current occurrence ahead of today step from it, not from today (never backward)", async () => {
      // Just completed: the current occurrence is 19 Nov, today is 16 Nov. From today it would be 18 Nov.
      const f = on([series("FREQ=DAILY;INTERVAL=2", { repeatMode: RepeatMode.COMPLETION, startDate: "2026-11-19", endDate: "2026-11-19" })]);
      expect(f.cmds.run("task.skipOccurrence", { id: "w" })).toBe("ran");
      expect(w(f).startDate).toBe("2026-11-21");
      expect(f.ctx.ui.notify).toHaveBeenLastCalledWith(undoNotice("Skipped · next Sat 21 Nov"));
      f.ctx.ui.answer = "this";
      expect(await done(f.cmds.run("task.delete", { id: "w" }))).toEqual({ ok: true });
      expect(w(f).startDate).toBe("2026-11-23");
      expect(copies(f)).toEqual([]);
    });

    it("notices name a timed occurrence's date on the device's clock, not the series' (a 09:00 Tokyo series seen from New York)", async () => {
      const resolved = vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({ timeZone: "America/New_York" } as Intl.ResolvedDateTimeFormatOptions);
      try {
        const startAt = atWallTime(parseIsoDate("2026-11-17"), 9 * 60, "Asia/Tokyo"); // Tue 09:00 Tokyo = Mon 19:00 New York
        const tokyo = () => on([repeating("w", "FREQ=WEEKLY;BYDAY=TU", { kind: "timed", startAt, endAt: startAt.add({ hours: 1 }), tz: "Asia/Tokyo" }, { listId: INBOX, sortKey: "m", title: "Call" })]);
        const f = tokyo();
        expect(f.cmds.run("task.skipOccurrence", { id: "w" })).toBe("ran");
        expect(f.ctx.ui.notify).toHaveBeenLastCalledWith(undoNotice("Skipped · next Mon 23 Nov"));
        const g = tokyo();
        expect(g.cmds.run("task.toggleDone", { id: "w", occurrence: "2026-11-24" })).toBe("ran");
        expect(g.ctx.ui.notify).toHaveBeenLastCalledWith(undoNotice("Completed · next Mon 30 Nov"));
        const h = tokyo();
        expect(h.cmds.run("task.deleteRepeat", { id: "w", occurrence: "2026-12-01", scope: "future" })).toBe("ran");
        expect(h.ctx.ui.notify).toHaveBeenLastCalledWith(undoNotice("Repeat ends before Mon 30 Nov"));
      } finally {
        resolved.mockRestore();
      }
    });

    it("skip is unavailable at the last occurrence and for a task that does not repeat", () => {
      expect(on([series(`${WEEKLY};COUNT=1`)]).cmds.available("task.skipOccurrence", { id: "w" })).toBe(false);
      expect(on([top("a", "a")]).cmds.available("task.skipOccurrence", { id: "a" })).toBe(false);
    });

    it("detach: a to-do copy of the occurrence, opened in the editor and selected; narrow opens it full screen", () => {
      const f = on([series()]);
      expect(f.cmds.run("task.detachOccurrence", { id: "w", occurrence: "2026-11-23" })).toBe("ran");
      const [copy] = copies(f);
      expect(copy).toMatchObject({ status: T, startDate: "2026-11-23", rrule: "" });
      expect(w(f).exdates).toEqual(["2026-11-23"]);
      expect(f.ctx.ui.openEditor).toHaveBeenLastCalledWith({ id: copy!.id, mode: "compact" });
      expect(f.ctx.ui.select).toHaveBeenLastCalledWith({ id: copy!.id });
      f.ctx.ui.layout.mockReturnValue({ narrow: true, pane: "calendar" });
      f.cmds.run("task.detachOccurrence", { id: "w", occurrence: "2026-11-30" });
      expect(f.ctx.ui.openEditor).toHaveBeenLastCalledWith({ id: expect.not.stringMatching(copy!.id), mode: "full" });
      expect(f.cmds.available("task.detachOccurrence", { id: "w", occurrence: "2026-11-30" })).toBe(false);
      expect(on([top("a", "a")]).cmds.available("task.detachOccurrence", { id: "a" })).toBe(false);
    });
  });

  describe("task.open and the editor's occurrence", () => {
    it("task.open passes the occurrence; Enter on a selected occurrence carries it; a stale one is unavailable; Expand keeps it", () => {
      const f = on([series()]);
      expect(f.cmds.run("task.open", { id: "w", occurrence: "2026-11-23" })).toBe("ran");
      expect(f.ctx.ui.openEditor).toHaveBeenLastCalledWith({ id: "w", mode: "compact", occurrence: "2026-11-23" });
      expect(f.cmds.available("task.open", { id: "w", occurrence: "2026-11-24" })).toBe(false);
      f.cmds.run("task.expandEditor");
      expect(f.ctx.ui.openEditor).toHaveBeenLastCalledWith({ id: "w", mode: "full", occurrence: "2026-11-23" });
      f.ctx.ui.closeEditor();
      onCalendar(f, "2026-11-30");
      expect(press(f, "Enter")).toBe(true);
      expect(f.ctx.ui.openEditor).toHaveBeenLastCalledWith({ id: "w", mode: "compact", occurrence: "2026-11-30" });
    });

    it("the editor's occurrence is the subject when nothing is selected", () => {
      const f = on([series()]);
      f.ctx.ui.openEditor({ id: "w", mode: "compact", occurrence: "2026-11-23" });
      expect(f.cmds.variants("task.toggleDone")).toEqual([{ id: "w", occurrence: "2026-11-23" }]);
      expect(f.cmds.variants("task.delete")).toEqual([{ id: "w", occurrence: "2026-11-23" }]);
    });
  });

  describe("task.setRepeat (A7, A8, A23, A27)", () => {
    const rows = (f: Fakes) => (f.cmds.variants("task.setRepeat") ?? []).filter((a) => f.cmds.available("task.setRepeat", a as never)).map((a) => f.cmds.title("task.setRepeat", a as never));

    it("variants and titles for a dated and an undated subject; Don't repeat only when it repeats", () => {
      const dated = on([top("a", "a", scheduleFields(day("2026-11-18")))]);
      dated.ctx.ui.setSelection({ id: "a", surface: "sidebar" });
      expect(dated.cmds.variants("task.setRepeat")).toEqual([
        { id: "a", rrule: "FREQ=DAILY" },
        { id: "a", rrule: "FREQ=WEEKLY;BYDAY=WE" },
        { id: "a", rrule: "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR" },
        { id: "a", rrule: "FREQ=MONTHLY;BYMONTHDAY=18" },
        { id: "a", rrule: "FREQ=YEARLY;BYMONTHDAY=18;BYMONTH=11" },
      ]);
      expect(rows(dated)).toEqual(["Repeat: Daily", "Repeat: Weekly", "Repeat: Every weekday", "Repeat: Monthly", "Repeat: Yearly"]);
      const undated = on([top("a", "a")]);
      undated.ctx.ui.setSelection({ id: "a", surface: "sidebar" });
      expect(rows(undated)).toEqual(["Repeat: Daily", "Repeat: Weekly", "Repeat: Every weekday", "Repeat: Monthly", "Repeat: Yearly"]);
      const rep = on([series()]);
      onCalendar(rep, "2026-11-23");
      expect(rows(rep)).toEqual(["Repeat: Daily", "Repeat: Every weekday", "Repeat: Monthly", "Repeat: Yearly", "Don't repeat"]);
      expect(rep.cmds.title("task.setRepeat", { id: "w", rrule: "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH" })).toBe("Repeat: Every 2 weeks");
      expect(on([]).cmds.variants("task.setRepeat")).toEqual([]);
    });

    it("an undated task is dated today in the same step; Don't repeat clears; the start snaps to the rule (A7)", () => {
      const f = on([top("a", "a"), top("b", "b", scheduleFields(day("2026-11-17")))]);
      expect(f.cmds.run("task.setRepeat", { id: "a", rrule: "FREQ=DAILY" })).toBe("ran");
      expect(f.engine.tasks.get("a")).toMatchObject({ startDate: "2026-11-16", rrule: "FREQ=DAILY", repeatMode: RepeatMode.DUE });
      expect(f.cmds.run("task.setRepeat", { id: "a", rrule: "" })).toBe("ran");
      expect(f.engine.tasks.get("a")).toMatchObject({ startDate: "2026-11-16", rrule: "" });
      expect(f.cmds.run("task.setRepeat", { id: "b", rrule: "FREQ=WEEKLY;BYDAY=MO,WE" })).toBe("ran");
      expect(f.engine.tasks.get("b")!.startDate).toBe("2026-11-18");
    });

    it("unavailable for a done or trashed task, an unchanged rule, completion mode with BY parts, a bad rule; a subtask repeats (ADR 0068)", () => {
      const f = on([series(), top("p", "p"), sub("s", "p", "a"), top("d", "d", { status: DONE }), top("x", "x", { deletedAt: ts(1) })]);
      for (const id of ["d", "x", "nope"]) expect(f.cmds.available("task.setRepeat", { id, rrule: "FREQ=DAILY" }), id).toBe(false);
      expect(f.cmds.available("task.setRepeat", { id: "s", rrule: "FREQ=DAILY" })).toBe(true);
      expect(f.cmds.available("task.setRepeat", { id: "w", rrule: WEEKLY })).toBe(false);
      expect(f.cmds.available("task.setRepeat", { id: "w", rrule: WEEKLY, mode: "completion" })).toBe(false);
      expect(f.cmds.available("task.setRepeat", { id: "w", rrule: "FREQ=WEEKLY", mode: "completion" })).toBe(true);
      expect(f.cmds.available("task.setRepeat", { id: "w", rrule: "FREQ=DAILY;INTERVAL=1" })).toBe(false);
      expect(f.cmds.available("task.setRepeat", { id: "p", rrule: "" })).toBe(false);
    });

    it("an omitted mode keeps the task's own", () => {
      const f = on([series("FREQ=DAILY", { repeatMode: RepeatMode.COMPLETION })]);
      expect(f.cmds.available("task.setRepeat", { id: "w", rrule: WEEKLY })).toBe(false);
      expect(f.cmds.run("task.setRepeat", { id: "w", rrule: "FREQ=DAILY;INTERVAL=2" })).toBe("ran");
      expect(w(f).repeatMode).toBe(RepeatMode.COMPLETION);
    });

    it("two calls with one session are one undo step (repeat:<id>:<session>)", () => {
      const f = on([top("a", "a")]);
      f.cmds.run("task.setRepeat", { id: "a", rrule: "FREQ=DAILY", session: "p" });
      f.cmds.run("task.setRepeat", { id: "a", rrule: "FREQ=DAILY;INTERVAL=2", session: "p" });
      expect(f.engine.tasks.get("a")!.rrule).toBe("FREQ=DAILY;INTERVAL=2");
      f.cmds.undo();
      expect(f.engine.tasks.get("a")).toMatchObject({ rrule: "", startDate: "" });
      expect(f.cmds.canUndo).toBe(false);
      const cmd = commandDefs.find((c) => c.id === "task.setRepeat")!;
      expect(cmd.run(f.ctx as unknown as CommandContext, { id: "a", rrule: "FREQ=WEEKLY", session: "q" } as never)).toMatchObject({ coalesce: "repeat:a:q" });
      expect(cmd.run(f.ctx as unknown as CommandContext, { id: "a", rrule: "FREQ=WEEKLY" } as never)).not.toHaveProperty("coalesce");
    });

    it("a backlog task is dated and taken out of the backlog with its backlog subtree, one step", () => {
      const B = TaskStatus.BACKLOG;
      const f = on([top("p", "p", { status: B }), sub("s", "p", "a", { status: B })]);
      expect(f.cmds.run("task.setRepeat", { id: "p", rrule: "FREQ=DAILY" })).toBe("ran");
      expect(f.engine.tasks.get("p")).toMatchObject({ status: T, startDate: "2026-11-16", rrule: "FREQ=DAILY" });
      expect(f.engine.tasks.get("s")!.status).toBe(T);
      f.cmds.undo();
      expect([f.engine.tasks.get("p")!.status, f.engine.tasks.get("s")!.status]).toEqual([B, B]);
    });
  });

  describe("redo of the repeat steps (⇧⌘Z through the runner)", () => {
    const G = "0193a1b2-c3d4-7e5f-8a9b-000000000011";

    it("complete: the copy comes back by its id with its tag links, the series advances again, the done subtask reopens again", () => {
      const f = on([series(), sub("s1", "w", "a", { status: DONE })], { tags: [tg(G, "g")], taskTags: [taskTag("w", G)] });
      expect(f.cmds.run("task.toggleDone", { id: "w" })).toBe("ran");
      const [copy] = copies(f);
      const after = { series: { ...w(f) }, sub: f.engine.tasks.get("s1")!.status };
      expect(after).toMatchObject({ series: { startDate: "2026-11-23" }, sub: T });
      f.cmds.undo();
      expect(f.engine.tasks.has(copy!.id)).toBe(false);
      expect(w(f).startDate).toBe("2026-11-16");
      expect(f.engine.tasks.get("s1")!.status).toBe(DONE);
      f.cmds.redo();
      expect(copies(f).map((c) => c.id)).toEqual([copy!.id]);
      expect(f.engine.tasks.get(copy!.id)).toMatchObject({ status: DONE, startDate: "2026-11-16", title: "Stand-up", rrule: "" });
      expect(tagIdsOf(f, copy!.id)).toEqual([G]);
      expect(w(f)).toMatchObject({ startDate: "2026-11-23", rrule: WEEKLY, status: T });
      expect(f.engine.tasks.get("s1")!.status).toBe(T);
      expect(f.cmds.canRedo).toBe(false);
      f.cmds.undo(); // and back again: one step
      expect(copies(f)).toEqual([]);
      expect(w(f).startDate).toBe("2026-11-16");
    });

    it("skip and detach redo the advance / the exdate and the copy by its id", () => {
      const f = on([series(`${WEEKLY};COUNT=4`)]);
      f.cmds.run("task.skipOccurrence", { id: "w" });
      f.cmds.undo();
      expect(w(f)).toMatchObject({ startDate: "2026-11-16", rrule: `${WEEKLY};COUNT=4` });
      f.cmds.redo();
      expect(w(f)).toMatchObject({ startDate: "2026-11-23", rrule: `${WEEKLY};COUNT=3`, repeatMode: RepeatMode.DUE });
      f.cmds.run("task.detachOccurrence", { id: "w", occurrence: "2026-11-30" });
      const [copy] = copies(f);
      f.cmds.undo();
      expect(copies(f)).toEqual([]);
      expect(w(f).exdates).toEqual([]);
      f.cmds.redo();
      expect(copies(f).map((c) => [c.id, c.status, c.startDate])).toEqual([[copy!.id, T, "2026-11-30"]]);
      expect(w(f).exdates).toEqual(["2026-11-30"]);
    });

    it("a delete scope redoes: the rule's end, or the trash", async () => {
      const f = on([series(`${WEEKLY};COUNT=5`)]);
      expect(f.cmds.run("task.deleteRepeat", { id: "w", occurrence: "2026-11-30", scope: "future" })).toBe("ran");
      f.cmds.undo();
      expect(w(f).rrule).toBe(`${WEEKLY};COUNT=5`);
      f.cmds.redo();
      expect(w(f).rrule).toBe(`${WEEKLY};UNTIL=20261129`);
      f.ctx.ui.answer = "unfinished";
      expect(await done(f.cmds.run("task.delete", { id: "w", occurrence: "2026-11-23" }))).toEqual({ ok: true });
      f.cmds.undo();
      expect(w(f).deletedAt).toBeUndefined();
      f.cmds.redo();
      expect(w(f).deletedAt).toBeDefined();
    });

    it("a setRepeat session redoes as one step to its last rule", () => {
      const f = on([top("a", "a")]);
      f.cmds.run("task.setRepeat", { id: "a", rrule: "FREQ=DAILY", session: "p" });
      f.cmds.run("task.setRepeat", { id: "a", rrule: "FREQ=DAILY;INTERVAL=2", mode: "completion", session: "p" });
      f.cmds.undo();
      expect(f.engine.tasks.get("a")).toMatchObject({ rrule: "", startDate: "" });
      f.cmds.redo();
      expect(f.engine.tasks.get("a")).toMatchObject({ rrule: "FREQ=DAILY;INTERVAL=2", repeatMode: RepeatMode.COMPLETION, startDate: "2026-11-16" });
      expect(f.cmds.canRedo).toBe(false);
      f.cmds.undo();
      expect(f.engine.tasks.get("a")).toMatchObject({ rrule: "", startDate: "" });
      expect(f.cmds.canUndo).toBe(false);
    });
  });

  it("the repeat commands have no key bindings", () => {
    const f = on([series()]);
    for (const id of ["task.setRepeat", "task.skipOccurrence", "task.detachOccurrence", "task.deleteRepeat"] as const) expect(f.cmds.bindings(id), id).toEqual([]);
  });

  describe("repeating subtasks (ADR 0068, superseding A6)", () => {
    /** The parent p (a plain to-do) with a done checklist item d and the weekly subtask s (Mondays from 16 Nov). */
    const subSeries = (over: Partial<Task> = {}) => repeating("s", WEEKLY, "2026-11-16", { listId: INBOX, parentTaskId: "p", sortKey: "b", title: "Stretch", ...over });
    const s = (f: Fakes) => f.engine.tasks.get("s")!;
    const children = (f: Fakes) => f.engine.childrenOf("p").filter((t) => !t.deletedAt);

    it("task.setRepeat on a subtask makes it a series; task.indent and task.move nest a series, its rule kept", () => {
      const f = on([top("p", "p"), sub("a", "p", "a", scheduleFields(day("2026-11-17"))), series(WEEKLY, { sortKey: "q" })]);
      expect(f.cmds.run("task.setRepeat", { id: "a", rrule: "FREQ=DAILY" })).toBe("ran");
      expect(f.engine.tasks.get("a")).toMatchObject({ parentTaskId: "p", rrule: "FREQ=DAILY", startDate: "2026-11-17" });
      expect(seriesOf(f.engine.tasks.get("a")!)).toBeDefined();
      expect(f.cmds.available("task.indent", { id: "w" })).toBe(true);
      expect(f.cmds.run("task.move", { id: "w", listId: INBOX, parentId: "p", index: 0 })).toBe("ran");
      expect(w(f)).toMatchObject({ parentTaskId: "p", rrule: WEEKLY, startDate: "2026-11-16" });
    });

    it("a backlog subtask of a backlog parent takes no rule (a rule would date it, C4); under a to-do parent it does", () => {
      const B = TaskStatus.BACKLOG;
      const f = on([top("p", "p", { status: B }), sub("a", "p", "a", { status: B }), top("q", "q"), sub("b", "q", "a", { status: B })]);
      expect(f.cmds.available("task.setRepeat", { id: "a", rrule: "FREQ=DAILY" })).toBe(false);
      expect(f.cmds.run("task.setRepeat", { id: "b", rrule: "FREQ=DAILY" })).toBe("ran");
      expect(f.engine.tasks.get("b")).toMatchObject({ status: T, startDate: "2026-11-16", rrule: "FREQ=DAILY", parentTaskId: "q" });
    });

    it("x on a repeating subtask: a done copy under the same parent, after its siblings; the series advances; one undo", () => {
      const f = on([top("p", "p"), sub("d", "p", "a", { status: DONE }), subSeries(), sub("c", "p", "c")]);
      expect(f.cmds.run("task.toggleDone", { id: "s" })).toBe("ran");
      const copy = children(f).find((t) => !["d", "s", "c"].includes(t.id))!;
      expect(copy).toMatchObject({ parentTaskId: "p", listId: INBOX, status: DONE, startDate: "2026-11-16", rrule: "", title: "Stretch" });
      expect(children(f).map((t) => t.id)).toEqual(["d", "s", "c", copy.id]);
      expect(s(f)).toMatchObject({ parentTaskId: "p", startDate: "2026-11-23", status: T, rrule: WEEKLY });
      // The parent and its other subtasks are untouched.
      expect([f.engine.tasks.get("p")!.status, f.engine.tasks.get("d")!.status, f.engine.tasks.get("c")!.status]).toEqual([T, DONE, T]);
      f.cmds.undo();
      expect(children(f).map((t) => t.id)).toEqual(["d", "s", "c"]);
      expect(s(f).startDate).toBe("2026-11-16");
    });

    it("a virtual occurrence completes or detaches into a copy under the same parent (A16, A14)", () => {
      const f = on([top("p", "p"), subSeries()]);
      expect(f.cmds.run("task.toggleDone", { id: "s", occurrence: "2026-11-23" })).toBe("ran");
      expect(f.cmds.run("task.setSchedule", { id: "s", occurrence: "2026-11-30", schedule: day("2026-12-02"), session: "g" })).toBe("ran");
      const made = children(f).filter((t) => t.id !== "s");
      expect(made.map((t) => [t.parentTaskId, t.status, t.startDate, t.rrule])).toEqual([
        ["p", DONE, "2026-11-23", ""],
        ["p", T, "2026-12-02", ""],
      ]);
      expect(s(f)).toMatchObject({ startDate: "2026-11-16", exdates: ["2026-11-23", "2026-11-30"] });
    });

    it("completing the parent completes the repeating subtask as a plain one: its series ends, its rule stays (M2c); reopening it resumes", () => {
      const f = on([top("p", "p"), subSeries()]);
      expect(f.cmds.run("task.toggleDone", { id: "p" })).toBe("ran");
      expect(s(f)).toMatchObject({ status: DONE, startDate: "2026-11-16", rrule: WEEKLY });
      expect(seriesOf(s(f))).toBeUndefined();
      expect(children(f).map((t) => t.id)).toEqual(["s"]); // no copy
      expect(f.cmds.run("task.toggleDone", { id: "s" })).toBe("ran");
      expect(s(f)).toMatchObject({ status: T, startDate: "2026-11-16" });
      expect(seriesOf(s(f))).toBeDefined();
    });

    it("a repeating parent's advance reopens its done subtasks and leaves a repeating subtask's own rule and schedule (A16)", () => {
      const f = on([series(), sub("d", "w", "a", { status: DONE }), subSeries({ parentTaskId: "w", startDate: "2026-11-18", endDate: "2026-11-18", rrule: "FREQ=DAILY" })]);
      expect(f.cmds.run("task.toggleDone", { id: "w" })).toBe("ran");
      expect(w(f).startDate).toBe("2026-11-23");
      expect(f.engine.tasks.get("d")!.status).toBe(T);
      expect(s(f)).toMatchObject({ status: T, startDate: "2026-11-18", rrule: "FREQ=DAILY", parentTaskId: "w" });
    });
  });
});

describe("M5c: reminders, default reminders, notifications and the reveal (spec §6.3)", () => {
  // Monday 16 Nov 2026, noon UTC: the same date in every device zone the tests run in.
  const NOW = new Date("2026-11-16T12:00:00Z");
  const day = (d: string): Schedule => ({ kind: "allDay", start: d, end: d });
  const berlin = (d: string, from: number, to: number): Schedule => ({
    kind: "timed",
    startAt: atWallTime(parseIsoDate(d), from, "Europe/Berlin"),
    endAt: atWallTime(parseIsoDate(d), to, "Europe/Berlin"),
    tz: "Europe/Berlin",
  });
  /** The user's row: 24-hour clock (labels are deterministic), defaults timed "15 min before", all-day "The day before · 09:00". */
  const row = (over: Partial<UserSettings> = {}) =>
    settings("s1", USER, { timeFormat: TimeFormat.H24, defaultRemindersTimed: reminders("b15"), defaultRemindersAllDay: reminders("d1m540"), ...over });
  const on = (tasks: Task[], o: { settings?: UserSettings[] } = {}) => setup({ tasks, now: NOW, settings: o.settings ?? [row()] });
  const series = (over: Partial<Task> = {}) => repeating("w", "FREQ=WEEKLY;BYDAY=MO", "2026-11-16", { listId: INBOX, sortKey: "m", title: "Stand-up", ...over });
  const codes = (t: Task | undefined) => remindersOf(t?.reminders ?? []).map(reminderCode);
  const paths = (f: Fakes, call: number, i = 0) => f.engine.calls[call]![i]!.mask?.paths;
  const timedAt = (over: Partial<Task> = {}) => top("a", "a", { ...scheduleFields(berlin("2026-11-18", 600, 660)), ...over });
  const allDayAt = (over: Partial<Task> = {}) => top("a", "a", { ...scheduleFields(day("2026-11-18")), ...over });

  it("registers the new commands in the spec's order; task.reveal internal; titles", () => {
    const f = setup();
    const at = (id: CommandId) => f.cmds.ids().indexOf(id);
    expect(at("task.setReminders")).toBe(at("task.setRepeat") + 1);
    expect(at("task.reveal")).toBe(at("task.open") + 1);
    expect(["settings.defaultReminders", "settings.timeZone", "notifications.enable", "notifications.disable"].map((id) => at(id as CommandId))).toEqual(
      [1, 2, 3, 4].map((n) => at("settings.defaultDuration") + n),
    );
    expect(f.cmds.meta("task.reveal")).toMatchObject({ internal: true });
    expect(f.cmds.title("task.setReminders", { id: "a", reminders: [] })).toBe("Set reminders");
    expect(f.cmds.title("task.reveal", { id: "a" })).toBe("Open task");
    expect(f.cmds.title("notifications.enable")).toBe("Turn on notifications in this browser");
    expect(f.cmds.title("notifications.disable")).toBe("Turn off notifications in this browser");
    expect(f.cmds.keywords("settings.defaultReminders")).toEqual(["reminder", "notification", "alert", "default"]);
    expect(f.cmds.keywords("settings.timeZone")).toEqual(["time zone", "timezone", "reminder"]);
    // No new keys: the cheat sheet is unchanged (the registry test lists every key).
    for (const id of ["task.setReminders", "task.reveal", "settings.defaultReminders", "settings.timeZone", "notifications.enable", "notifications.disable"] as const) {
      expect(f.cmds.bindings(id), id).toEqual([]);
    }
  });

  describe("task.setReminders (A27)", () => {
    it("is one UPDATE masking reminders, in canonical order", () => {
      const f = on([timedAt()]);
      expect(f.cmds.run("task.setReminders", { id: "a", reminders: [reminder("b5"), reminder("b60")] })).toBe("ran");
      expect(f.engine.calls).toHaveLength(1);
      expect(f.engine.calls[0]).toHaveLength(1);
      expect(f.engine.calls[0]![0]).toMatchObject({ op: Op.UPDATE, id: "a" });
      expect(paths(f, 0)).toEqual(["reminders"]);
      expect(codes(f.engine.tasks.get("a"))).toEqual(["b60", "b5"]);
      f.cmds.undo();
      expect(codes(f.engine.tasks.get("a"))).toEqual([]);
    });

    it("two runs with one session are one undo entry (remind:<id>:<session>); without a session two", () => {
      const f = on([allDayAt()]);
      const cmd = commandDefs.find((c) => c.id === "task.setReminders")!;
      expect(cmd.run(f.ctx as unknown as CommandContext, { id: "a", reminders: [reminder("d0m540")], session: "s" } as never)).toMatchObject({ coalesce: "remind:a:s" });
      f.cmds.run("task.setReminders", { id: "a", reminders: [reminder("d0m540")], session: "s" });
      f.cmds.run("task.setReminders", { id: "a", reminders: [reminder("d1m540"), reminder("d0m540")], session: "s" });
      expect(codes(f.engine.tasks.get("a"))).toEqual(["d1m540", "d0m540"]);
      f.cmds.undo();
      expect(codes(f.engine.tasks.get("a"))).toEqual([]);
      expect(f.cmds.canUndo).toBe(false);
      const g = on([allDayAt()]);
      g.cmds.run("task.setReminders", { id: "a", reminders: [reminder("d0m540")] });
      g.cmds.run("task.setReminders", { id: "a", reminders: [reminder("d2m540")] });
      g.cmds.undo();
      expect(codes(g.engine.tasks.get("a"))).toEqual(["d0m540"]);
      g.cmds.undo();
      expect(codes(g.engine.tasks.get("a"))).toEqual([]);
    });

    it("is unavailable for a trashed, missing or unscheduled task, an invalid list, the other kind, an unchanged one", () => {
      const f = on([timedAt({ reminders: reminders("b15") }), top("u", "u"), top("x", "x", { ...scheduleFields(day("2026-11-18")), deletedAt: ts(5) })]);
      const ok = (rs: string[], id = "a") => f.cmds.available("task.setReminders", { id, reminders: rs.map(reminder) });
      expect(ok(["b30"])).toBe(true);
      expect(ok([])).toBe(true);
      expect(ok(["b15"])).toBe(false); // unchanged
      expect(ok(["d0m540"])).toBe(false); // the other kind
      expect(ok(["b5", "b5"])).toBe(false); // a duplicate
      expect(ok(["b0", "b5", "b10", "b15", "b30", "b60"])).toBe(false); // more than 5
      expect(ok(["b40321"])).toBe(false); // out of bounds
      expect(ok(["d0m540"], "x")).toBe(false); // trashed
      expect(ok(["b5"], "u")).toBe(false); // unscheduled
      expect(ok(["b5"], "nope")).toBe(false);
      expect(f.cmds.run("task.setReminders", { id: "u", reminders: [reminder("b5")] })).toBe("unavailable");
      expect(f.engine.calls).toHaveLength(0);
    });

    it("from an occurrence's editor it edits the series, never detaches (A26)", () => {
      const f = on([series()]);
      f.ctx.ui.openEditor({ id: "w", mode: "compact", occurrence: "2026-11-23" });
      expect(f.cmds.run("task.setReminders", { id: "w", reminders: [reminder("d0m540")], session: "s" })).toBe("ran");
      expect(f.engine.calls[0]!.map((m) => [m.op, m.id])).toEqual([[Op.UPDATE, "w"]]);
      expect(codes(f.engine.tasks.get("w"))).toEqual(["d0m540"]);
      expect(f.engine.tasks.size).toBe(1);
    });
  });

  describe("defaults on create and on a first date (O3, A3, A28)", () => {
    it("task.create with a schedule writes the kind's default into the CREATE", () => {
      const f = on([]);
      f.cmds.run("task.create", { title: "Timed", schedule: berlin("2026-11-18", 600, 660) });
      expect(paths(f, 0)).toContain("reminders");
      expect(codes(f.engine.calls[0]![0]!.patch.value as Task)).toEqual(["b15"]);
      f.cmds.run("task.create", { title: "All day", schedule: day("2026-11-18") });
      expect(codes(f.engine.calls[1]![0]!.patch.value as Task)).toEqual(["d1m540"]);
    });

    it("no defaults, no schedule or no settings row: no reminders path", () => {
      const f = on([], { settings: [row({ defaultRemindersTimed: [] })] });
      f.cmds.run("task.create", { title: "Timed", schedule: berlin("2026-11-18", 600, 660) });
      f.cmds.run("task.create", { title: "Undated" });
      expect(paths(f, 0)).not.toContain("reminders");
      expect(paths(f, 1)).not.toContain("reminders");
      const g = on([], { settings: [] });
      g.cmds.run("task.create", { title: "All day", schedule: day("2026-11-18") });
      expect(paths(g, 0)).not.toContain("reminders");
    });

    it("task.setSchedule: a first date gets the default; a move masks no reminders", () => {
      const f = on([top("a", "a")]);
      f.cmds.run("task.setSchedule", { id: "a", schedule: day("2026-11-18"), session: "s" });
      expect(paths(f, 0)).toContain("reminders");
      expect(codes(f.engine.tasks.get("a"))).toEqual(["d1m540"]);
      f.cmds.run("task.setSchedule", { id: "a", schedule: day("2026-11-19"), session: "t" });
      expect(paths(f, 1)).not.toContain("reminders");
      expect(codes(f.engine.tasks.get("a"))).toEqual(["d1m540"]);
    });

    it("a panel session that moved a date and then switched All day is two undo steps, undone in order (A28)", () => {
      const f = on([timedAt({ reminders: reminders("b30") })]);
      f.cmds.run("task.setSchedule", { id: "a", schedule: berlin("2026-11-19", 600, 660), session: "s" });
      expect(paths(f, 0)).not.toContain("reminders");
      f.cmds.run("task.setSchedule", { id: "a", schedule: day("2026-11-19"), session: "s" });
      expect(paths(f, 1)).toContain("reminders");
      expect(f.engine.tasks.get("a")).toMatchObject({ scheduleKind: ScheduleKind.ALL_DAY, startDate: "2026-11-19" });
      expect(codes(f.engine.tasks.get("a"))).toEqual(["d1m540"]);
      f.cmds.undo();
      expect(f.engine.tasks.get("a")).toMatchObject({ scheduleKind: ScheduleKind.TIMED });
      expect(sameSchedule(scheduleOf(f.engine.tasks.get("a")!), berlin("2026-11-19", 600, 660))).toBe(true);
      expect(codes(f.engine.tasks.get("a"))).toEqual(["b30"]);
      f.cmds.undo();
      expect(sameSchedule(scheduleOf(f.engine.tasks.get("a")!), berlin("2026-11-18", 600, 660))).toBe(true);
      expect(f.cmds.canUndo).toBe(false);
    });

    it("task.schedulePreset today on a backlog task applies the default", () => {
      const f = on([top("a", "a", { status: TaskStatus.BACKLOG })]);
      expect(f.cmds.run("task.schedulePreset", { id: "a", preset: "today" })).toBe("ran");
      const t = f.engine.tasks.get("a")!;
      // An undated task's "Today" is an all-day day (model/schedule's preset), so the all-day default.
      expect(t).toMatchObject({ status: T, scheduleKind: ScheduleKind.ALL_DAY, startDate: "2026-11-16" });
      expect(codes(t)).toEqual(["d1m540"]);
    });

    it("task.shift of a scheduled task masks no reminders", () => {
      const f = on([timedAt({ reminders: reminders("b30") })]);
      expect(f.cmds.run("task.shift", { id: "a", minutes: 15 })).toBe("ran");
      expect(paths(f, 0)).not.toContain("reminders");
    });

    it("task.setSchedule {occurrence} across kinds gives the copy the converted reminders (A9, A2)", () => {
      const f = on([series({ reminders: reminders("d0m540") })]);
      expect(f.cmds.run("task.setSchedule", { id: "w", occurrence: "2026-11-23", schedule: berlin("2026-11-23", 600, 660), session: "s" })).toBe("ran");
      const copy = [...f.engine.tasks.values()].find((t) => t.id !== "w")!;
      expect(copy.scheduleKind).toBe(ScheduleKind.TIMED);
      expect(codes(copy)).toEqual(["b15"]);
      expect(codes(f.engine.tasks.get("w"))).toEqual(["d0m540"]);
    });

    it("task.setRepeat on an undated task dates it with the all-day default (R19)", () => {
      const f = on([top("a", "a")]);
      expect(f.cmds.run("task.setRepeat", { id: "a", rrule: "FREQ=DAILY" })).toBe("ran");
      expect(f.engine.tasks.get("a")).toMatchObject({ scheduleKind: ScheduleKind.ALL_DAY, rrule: "FREQ=DAILY" });
      expect(codes(f.engine.tasks.get("a"))).toEqual(["d1m540"]);
    });
  });

  describe("settings.defaultReminders (A4, A23, R21)", () => {
    const rows = (f: Fakes) =>
      (f.cmds.variants("settings.defaultReminders") ?? []).filter((a) => f.cmds.available("settings.defaultReminders", a as never)).map((a) => f.cmds.title("settings.defaultReminders", a as never));

    it("titles", () => {
      const f = on([]);
      const title = (kind: "timed" | "allDay", rs: string[]) => f.cmds.title("settings.defaultReminders", { kind, reminders: rs.map(reminder) });
      expect(title("timed", ["b15"])).toBe("Default reminder for timed tasks: 15 min before");
      expect(title("timed", [])).toBe("Default reminder for timed tasks: None");
      expect(title("allDay", ["d1m540"])).toBe("Default reminder for all-day tasks: The day before · 09:00");
      expect(title("allDay", [])).toBe("Default reminder for all-day tasks: None");
      expect(title("timed", ["b0", "b90"])).toBe("Default reminder for timed tasks: 1 h 30 min before, At start");
    });

    it("sets one kind's list, not undoable", () => {
      const f = on([]);
      expect(f.cmds.run("settings.defaultReminders", { kind: "timed", reminders: [reminder("b5"), reminder("b30")] })).toBe("ran");
      expect(f.engine.calls[0]![0]).toMatchObject({ op: Op.UPDATE, entity: EntityKind.USER_SETTINGS, id: "s1" });
      expect(paths(f, 0)).toEqual(["default_reminders_timed"]);
      expect(remindersOf(f.engine.settings.get("s1")!.defaultRemindersTimed).map(reminderCode)).toEqual(["b30", "b5"]);
      expect(f.cmds.canUndo).toBe(false);
      expect(f.cmds.run("settings.defaultReminders", { kind: "allDay", reminders: [] })).toBe("ran");
      expect(paths(f, 1)).toEqual(["default_reminders_all_day"]);
      expect(f.cmds.canUndo).toBe(false);
    });

    it("variants per kind: None and each preset alone (9 timed, 5 all-day)", () => {
      const f = on([]);
      const v = f.cmds.variants("settings.defaultReminders") as { kind: string }[];
      expect(v.filter((a) => a.kind === "timed")).toHaveLength(9);
      expect(v.filter((a) => a.kind === "allDay")).toHaveLength(5);
      expect(v[0]).toEqual({ kind: "timed", reminders: [] });

      expect(rows(f)).toEqual([
        "Default reminder for timed tasks: None",
        "Default reminder for timed tasks: At start",
        "Default reminder for timed tasks: 5 min before",
        "Default reminder for timed tasks: 10 min before",
        "Default reminder for timed tasks: 15 min before",
        "Default reminder for timed tasks: 30 min before",
        "Default reminder for timed tasks: 1 h before",
        "Default reminder for timed tasks: 2 h before",
        "Default reminder for timed tasks: 1 day before",
        "Default reminder for all-day tasks: None",
        "Default reminder for all-day tasks: On the day · 09:00",
        "Default reminder for all-day tasks: The day before · 09:00",
        "Default reminder for all-day tasks: 2 days before · 09:00",
        "Default reminder for all-day tasks: 1 week before · 09:00",
      ]);
    });

    it("is unavailable while the settings row is absent, for a mixed, invalid or other-kind list", () => {
      const absent = on([], { settings: [] });
      expect(absent.cmds.available("settings.defaultReminders", { kind: "timed", reminders: [] })).toBe(false);
      expect(rows(absent)).toEqual([]);
      const f = on([]);
      const ok = (kind: "timed" | "allDay", rs: string[]) => f.cmds.available("settings.defaultReminders", { kind, reminders: rs.map(reminder) });
      expect(ok("timed", ["b5"])).toBe(true);
      expect(ok("timed", ["b5", "d0m540"])).toBe(false);
      expect(ok("timed", ["d0m540"])).toBe(false);
      expect(ok("allDay", ["b5"])).toBe(false);
      expect(ok("timed", ["b5", "b5"])).toBe(false);
      expect(ok("bogus" as "timed", [])).toBe(false);
    });

    it("from the palette with a possible prompt: the A23 notice, whose action turns notifications on", () => {
      const f = on([]);
      f.ctx.notifications.setState("off", true);
      f.cmds.run("settings.defaultReminders", { kind: "timed", reminders: [reminder("b5")] });
      expect(f.ctx.ui.notify).toHaveBeenCalledWith({ message: "Default reminder set", action: { label: "Turn on notifications", command: "notifications.enable" } });
    });

    it("no notice with quiet, for None, or without a possible prompt", () => {
      const f = on([]);
      f.ctx.notifications.setState("off", true);
      f.cmds.run("settings.defaultReminders", { kind: "timed", reminders: [reminder("b5")], quiet: true });
      f.cmds.run("settings.defaultReminders", { kind: "allDay", reminders: [] });
      f.ctx.notifications.setState("off", false);
      f.cmds.run("settings.defaultReminders", { kind: "timed", reminders: [reminder("b10")] });
      f.ctx.notifications.setState("on");
      f.cmds.run("settings.defaultReminders", { kind: "timed", reminders: [reminder("b30")] });
      expect(f.engine.calls).toHaveLength(4);
      expect(f.ctx.ui.notify).not.toHaveBeenCalled();
    });
  });

  describe("settings.timeZone (A5, A39)", () => {
    const device = deviceZone();
    const other = device === "Asia/Tokyo" ? "Europe/Berlin" : "Asia/Tokyo";

    it("sets the zone, not undoable; titled by it", () => {
      const f = on([], { settings: [row({ timezone: "" })] });
      expect(f.cmds.title("settings.timeZone", { zone: "Europe/Berlin" })).toBe("Reminder time zone: Europe/Berlin");
      expect(f.cmds.run("settings.timeZone", { zone: "Europe/Berlin" })).toBe("ran");
      expect(paths(f, 0)).toEqual(["timezone"]);
      expect(f.engine.settings.get("s1")!.timezone).toBe("Europe/Berlin");
      expect(f.cmds.canUndo).toBe(false);
    });

    it("its only variant is the device's zone, only when the stored one differs", () => {
      expect(on([], { settings: [row({ timezone: other })] }).cmds.variants("settings.timeZone")).toEqual([{ zone: device }]);
      expect(on([], { settings: [row({ timezone: "" })] }).cmds.variants("settings.timeZone")).toEqual([{ zone: device }]);
      expect(on([], { settings: [row({ timezone: device })] }).cmds.variants("settings.timeZone")).toEqual([]);
      expect(on([], { settings: [] }).cmds.variants("settings.timeZone")).toEqual([]);
    });

    it("is unavailable for a zone the server refuses, and while the row is absent", () => {
      const f = on([], { settings: [row({ timezone: "" })] });
      for (const zone of ["Local", "+01:00", "europe/berlin", "Mars/Olympus", ""]) expect(f.cmds.available("settings.timeZone", { zone }), zone).toBe(false);
      expect(f.cmds.available("settings.timeZone", { zone: "America/New_York" })).toBe(true);
      expect(on([], { settings: [] }).cmds.available("settings.timeZone", { zone: "Europe/Berlin" })).toBe(false);
    });
  });

  describe("notifications.* (A24, R20)", () => {
    it("enable calls the controller synchronously inside run (the click's gesture)", async () => {
      const f = setup();
      const out = f.cmds.run("notifications.enable");
      expect(f.ctx.notifications.calls).toEqual(["enable"]);
      expect(await done(out)).toEqual({ ok: true });
      expect(f.ctx.ui.notify).not.toHaveBeenCalled();
    });

    it("enable is unavailable when unsupported, unavailable or already on", () => {
      const f = setup();
      for (const s of ["unsupported", "unavailable", "on"] as const) {
        f.ctx.notifications.setState(s);
        expect(f.cmds.available("notifications.enable"), s).toBe(false);
      }
      for (const s of ["off", "denied"] as const) {
        f.ctx.notifications.setState(s);
        expect(f.cmds.available("notifications.enable"), s).toBe(true);
      }
    });

    it("a failure shows its sentence; cancelled shows nothing", async () => {
      const f = setup();
      f.ctx.notifications.outcome = { ok: false, error: "permission_denied" };
      expect(await done(f.cmds.run("notifications.enable"))).toEqual({ ok: false, error: "permission_denied" });
      expect(f.ctx.ui.notify).toHaveBeenCalledWith({ tone: "error", message: "Notifications are off in this browser." });
      f.ctx.ui.notify.mockClear();
      f.ctx.notifications.outcome = { ok: false, error: "cancelled" };
      expect(await done(f.cmds.run("notifications.enable"))).toEqual({ ok: false, error: "cancelled" });
      expect(f.ctx.ui.notify).not.toHaveBeenCalled();
    });

    it("disable is available only when on and calls the controller", async () => {
      const f = setup();
      for (const s of ["unsupported", "unavailable", "denied", "off"] as const) {
        f.ctx.notifications.setState(s);
        expect(f.cmds.available("notifications.disable"), s).toBe(false);
      }
      f.ctx.notifications.setState("on");
      expect(await done(f.cmds.run("notifications.disable"))).toEqual({ ok: true });
      expect(f.ctx.notifications.calls).toEqual(["disable"]);
      f.ctx.notifications.outcome = { ok: false, error: "network" };
      await done(f.cmds.run("notifications.disable"));
      expect(f.ctx.ui.notify).toHaveBeenCalledWith({ tone: "error", message: messageFor("network") });
    });

    it("account.confirmDelete forgets this browser's subscription after a successful deletion only (A35)", async () => {
      const f = setup();
      f.deleteAccount.mockResolvedValueOnce(fail("invalid_code"));
      await done(f.cmds.run("account.confirmDelete", { code: "000000" }));
      expect(f.ctx.notifications.calls).toEqual([]);
      await done(f.cmds.run("account.confirmDelete", { code: "123456" }));
      expect(f.ctx.notifications.calls).toEqual(["forget"]);
    });
  });

  describe("task.reveal (A21)", () => {
    const watch = (f: Fakes) => f.ctx.calendar.attach({ scrollTo: () => {} });

    it("a plain all-day task: the calendar at its start day, the full editor", () => {
      const f = on([allDayAt()]);
      watch(f);
      expect(f.cmds.run("task.reveal", { id: "a" })).toBe("ran");
      expect(f.ctx.ui.navigate).not.toHaveBeenCalled();
      expect(f.ctx.calendar.scrolls).toEqual([{ day: epochDayOfIso("2026-11-18") }]);
      expect(f.ctx.ui.openEditor).toHaveBeenCalledWith({ id: "a", mode: "full" });
    });

    it("a plain timed task: its start day on the device's clock", () => {
      const s = berlin("2026-11-18", 30, 90);
      const f = on([top("a", "a", scheduleFields(s))]);
      watch(f);
      f.cmds.run("task.reveal", { id: "a" });
      expect(f.ctx.calendar.scrolls).toEqual([{ day: wallClock((s as { startAt: { epochMilliseconds: number } }).startAt.epochMilliseconds, deviceZone()).day }]);
    });

    it("an occurrence: its day, the editor on it; a stale occurrence is dropped (the current one's day)", () => {
      const f = on([series()]);
      watch(f);
      f.cmds.run("task.reveal", { id: "w", occurrence: "2026-11-23" });
      expect(f.ctx.calendar.scrolls).toEqual([{ day: epochDayOfIso("2026-11-23") }]);
      expect(f.ctx.ui.openEditor).toHaveBeenLastCalledWith({ id: "w", mode: "full", occurrence: "2026-11-23" });
      f.cmds.run("task.reveal", { id: "w", occurrence: "2026-11-24" });
      expect(f.ctx.calendar.scrolls.at(-1)).toEqual({ day: epochDayOfIso("2026-11-16") });
      expect(f.ctx.ui.openEditor).toHaveBeenLastCalledWith({ id: "w", mode: "full" });
    });

    it("a card wholly inside the collapsed night opens it first (hide the night, the reveal rule); others leave it", () => {
      const local = (from: number, to: number): Schedule => ({
        kind: "timed",
        startAt: atWallTime(parseIsoDate("2026-11-18"), from, deviceZone()),
        endAt: atWallTime(parseIsoDate("2026-11-18"), to, deviceZone()),
        tz: deviceZone(),
      });
      const night = row({ nightHidden: true, nightStartMin: 60, nightEndMin: 420 });
      const f = on([top("in", "a", scheduleFields(local(120, 180))), top("edge", "b", scheduleFields(local(30, 90))), allDayAt()], { settings: [night] });
      watch(f);
      for (const id of ["edge", "a"]) {
        f.cmds.run("task.reveal", { id });
        expect(f.ctx.calendar.nightOpen, id).toBe(false);
      }
      f.cmds.run("task.reveal", { id: "in" });
      expect(f.ctx.calendar.nightOpen).toBe(true);
      expect(f.ctx.calendar.scrolls.at(-1)).toEqual({ day: epochDayOfIso("2026-11-18") });
      // The night not hidden: nothing to open.
      const g = on([top("in", "a", scheduleFields(local(120, 180)))]);
      watch(g);
      g.cmds.run("task.reveal", { id: "in" });
      expect(g.ctx.calendar.nightOpen).toBe(false);
    });

    it("from the settings route it goes home first", () => {
      const f = on([allDayAt()]);
      watch(f);
      f.ctx.ui.route.mockReturnValue({ name: "settings" });
      f.cmds.run("task.reveal", { id: "a" });
      expect(f.ctx.ui.navigate).toHaveBeenCalledWith({ name: "home" });
      expect(f.ctx.ui.navigate.mock.invocationCallOrder[0]!).toBeLessThan(f.ctx.ui.openEditor.mock.invocationCallOrder[0]!);
      expect(f.ctx.calendar.scrolls).toHaveLength(1);
    });

    it("a missing or trashed task: the notice and nothing else", () => {
      const f = on([allDayAt({ deletedAt: ts(5) })]);
      watch(f);
      f.ctx.ui.route.mockReturnValue({ name: "settings" });
      for (const id of ["a", "019a8f3c-1d2e-7b4a-9c5d-6e7f8091a2b3"]) f.cmds.run("task.reveal", { id });
      expect(f.ctx.ui.notify).toHaveBeenCalledTimes(2);
      expect(f.ctx.ui.notify).toHaveBeenCalledWith({ message: "This task is no longer here" });
      expect(f.ctx.ui.navigate).not.toHaveBeenCalled();
      expect(f.ctx.ui.openEditor).not.toHaveBeenCalled();
      expect(f.ctx.calendar.scrolls).toEqual([]);
    });
  });
});

describe("header order (spec 2026-11-18 §5.5): task.headerMove and Move up / down in the all-day row", () => {
  const NOW = new Date("2026-11-16T12:00:00Z");
  const MON = Date.parse("2026-11-16T00:00:00Z") / 86_400_000;
  const bar = (id: string, sortKey: string, start = "2026-11-16", end = start, over: Partial<Task> = {}) =>
    task(id, { listId: INBOX, sortKey, status: TaskStatus.TODO, scheduleKind: ScheduleKind.ALL_DAY, startDate: start, endDate: end, ...over });
  // The sidebar shows scheduled tasks here, so the list order commands would apply too: the header branch must win.
  const on = (tasks: Task[]) => {
    const f = setup({ tasks, now: NOW });
    f.ctx.view.setHideScheduled(false);
    return f;
  };
  /** The start group of Monday as the header orders it. */
  const shown = (f: Fakes) =>
    [...f.engine.tasks.values()]
      .filter((t) => !t.deletedAt && t.startDate === "2026-11-16")
      .sort((a, b) => (a.headerSortKey !== "" && b.headerSortKey !== "" ? (a.headerSortKey < b.headerSortKey ? -1 : 1) : a.headerSortKey !== "" ? -1 : b.headerSortKey !== "" ? 1 : a.id < b.id ? -1 : 1))
      .map((t) => t.id);
  const paths = (f: Fakes) => f.engine.calls.flat().flatMap((m) => m.mask?.paths ?? []);

  it("is registered with its title", () => {
    const f = on([bar("a", "a"), bar("b", "b")]);
    expect(f.cmds.title("task.headerMove", { id: "b", day: MON, after: null, session: "s" })).toBe("Move in all-day row");
  });

  it("reorder within a day writes header keys only, as one undo step", () => {
    const f = on([bar("a", "a"), bar("b", "b"), bar("c", "c")]);
    expect(f.cmds.run("task.headerMove", { id: "c", day: MON, after: "a", session: "s" })).toBe("ran");
    expect(shown(f)).toEqual(["a", "c", "b"]);
    expect(new Set(paths(f))).toEqual(new Set(["header_sort_key"]));
    expect(f.engine.calls).toHaveLength(1);
    expect(f.engine.tasks.get("a")!.sortKey).toBe("a");
    f.cmds.undo();
    expect([...f.engine.tasks.values()].map((t) => t.headerSortKey)).toEqual(["", "", ""]);
    expect(f.cmds.canUndo).toBe(false);
  });

  it("to another day writes the schedule and the keys in one step", () => {
    const f = on([bar("a", "a"), bar("b", "b"), bar("t", "t", "2026-11-17")]);
    const schedule: Schedule = { kind: "allDay", start: "2026-11-16", end: "2026-11-16" };
    expect(f.cmds.run("task.headerMove", { id: "t", day: MON, after: null, session: "s", schedule })).toBe("ran");
    expect(f.engine.calls).toHaveLength(1);
    expect(shown(f)).toEqual(["t", "a", "b"]);
    f.cmds.undo();
    expect(f.engine.tasks.get("t")).toMatchObject({ startDate: "2026-11-17", headerSortKey: "" });
  });

  it("returns null when nothing changes", () => {
    const f = on([bar("a", "a", "2026-11-16", "2026-11-16", { headerSortKey: "a1" }), bar("b", "b", "2026-11-16", "2026-11-16", { headerSortKey: "a2" })]);
    expect(f.cmds.available("task.headerMove", { id: "b", day: MON, after: "a", session: "s" })).toBe(false);
    expect(f.cmds.run("task.headerMove", { id: "b", day: MON, after: "a", session: "s" })).toBe("unavailable");
    expect(f.engine.calls).toHaveLength(0);
  });

  it("on an occurrence, same day: the key lands on the series task", () => {
    const f = on([repeating("w", "FREQ=WEEKLY;BYDAY=MO", "2026-11-09", { listId: INBOX, sortKey: "m" }), bar("a", "a", "2026-11-16", "2026-11-16", { headerSortKey: "a1" })]);
    expect(f.cmds.run("task.headerMove", { id: "w", day: MON, after: null, session: "s", occurrence: "2026-11-16" })).toBe("ran");
    const key = f.engine.tasks.get("w")!.headerSortKey;
    expect(key !== "" && key < "a1").toBe(true);
    expect(f.engine.tasks.size).toBe(2); // no copy
  });

  it("on a due-mode occurrence to another day: the detached copy is created with its header key", () => {
    const f = on([repeating("w", "FREQ=WEEKLY;BYDAY=TU", "2026-11-10", { listId: INBOX, sortKey: "m" }), bar("a", "a", "2026-11-16", "2026-11-16", { headerSortKey: "a1" })]);
    const schedule: Schedule = { kind: "allDay", start: "2026-11-16", end: "2026-11-16" };
    expect(f.cmds.run("task.headerMove", { id: "w", day: MON, after: null, session: "s", schedule, occurrence: "2026-11-17" })).toBe("ran");
    const copy = [...f.engine.tasks.values()].find((t) => t.id !== "w" && t.id !== "a")!;
    expect(copy).toMatchObject({ startDate: "2026-11-16", rrule: "" });
    expect(copy.headerSortKey !== "" && copy.headerSortKey < "a1").toBe(true);
    expect(f.engine.tasks.get("w")!.exdates).toEqual(["2026-11-17"]);
    expect(f.engine.calls).toHaveLength(1);
  });

  it("Move up / down on a calendar-selected header bar move it inside its start group", () => {
    const f = on([bar("a", "a"), bar("b", "b"), bar("c", "c")]);
    f.ctx.ui.setSelection({ id: "c", surface: "calendar" });
    expect(f.cmds.run("task.moveUp", { id: "c" })).toBe("ran");
    expect(shown(f)).toEqual(["a", "c", "b"]);
    expect(f.engine.tasks.get("c")!.sortKey).toBe("c"); // the list order is untouched
    expect(f.cmds.run("task.moveUp", { id: "c" })).toBe("ran");
    expect(shown(f)).toEqual(["c", "a", "b"]);
    expect(f.cmds.available("task.moveUp", { id: "c" })).toBe(false);
    expect(f.cmds.run("task.moveDown", { id: "c" })).toBe("ran");
    expect(shown(f)).toEqual(["a", "c", "b"]);
    f.ctx.ui.setSelection({ id: "b", surface: "calendar" });
    expect(f.cmds.available("task.moveDown", { id: "b" })).toBe(false);
  });

  it("a bar that started earlier is not in the group: Move up stops below it", () => {
    const f = on([bar("trip", "a", "2026-11-15", "2026-11-17"), bar("x", "b"), bar("y", "c")]);
    f.ctx.ui.setSelection({ id: "x", surface: "calendar" });
    expect(f.cmds.available("task.moveUp", { id: "x" })).toBe(false);
  });

  it("Move up with a sidebar selection still moves in the list", () => {
    const f = on([bar("a", "a"), bar("b", "b")]);
    f.ctx.ui.setSelection({ id: "b", surface: "sidebar", key: "t:b" });
    expect(f.cmds.run("task.moveUp", { id: "b" })).toBe("ran");
    expect(paths(f)).toEqual(["sort_key"]);
  });
});

describe("attachment.create (M5d A22)", () => {
  const input = (over: Partial<{ id: string; taskId: string }> = {}) => ({
    attachment: { id: "01937c1e-8b2a-7f00-9c1d-3e4f5a6b7c8d", taskId: "t1", kind: AttachmentKind.IMAGE, name: "s.png", mime: "image/png", sizeBytes: 12, ...over },
  });

  it("sends the CREATE, shows the row, and is no undo step (redo is kept)", () => {
    const f = setup({ tasks: [task("t1", { listId: INBOX })] });
    f.cmds.run("task.rename", { id: "t1", title: "B" });
    f.cmds.run("app.undo");
    expect(f.cmds.canRedo).toBe(true);
    expect(f.cmds.canUndo).toBe(false);
    expect(f.cmds.run("attachment.create", input())).toBe("ran");
    const m = f.engine.calls.at(-1)![0]!;
    expect(m).toMatchObject({ op: Op.CREATE, entity: EntityKind.ATTACHMENT, id: "01937c1e-8b2a-7f00-9c1d-3e4f5a6b7c8d" });
    expect(m.clientMutId).not.toBe("");
    expect(f.engine.attachmentsOf("t1").map((a) => a.name)).toEqual(["s.png"]);
    expect(f.cmds.canUndo).toBe(false);
    expect(f.cmds.canRedo).toBe(true);
  });

  it("is unavailable for a missing or trashed task and for an id the store already holds", () => {
    const f = setup({ tasks: [task("t1", { listId: INBOX }), task("gone", { listId: INBOX, deletedAt: ts(1), trashBatchId: "b" })] });
    expect(f.cmds.available("attachment.create", input({ taskId: "nope" }))).toBe(false);
    expect(f.cmds.available("attachment.create", input({ taskId: "gone" }))).toBe(false);
    expect(f.cmds.available("attachment.create", input())).toBe(true);
    f.engine.attachmentRows.set("x", attachment("x", { taskId: "t1" }));
    expect(f.cmds.available("attachment.create", input({ id: "x" }))).toBe(false);
    expect(f.cmds.run("attachment.create", input({ id: "x" }))).toBe("unavailable");
  });

  it("is internal: the palette never offers it", () => {
    expect(commandDefs.find((c) => c.id === "attachment.create")?.internal).toBe(true);
  });
});

describe("attachment.setSize (M5d A39)", () => {
  it("offers the four sizes while an image block is selected and sets the size through the editor", () => {
    const f = setup();
    expect(f.cmds.available("attachment.setSize", { size: "small" })).toBe(false);
    expect(f.cmds.run("attachment.setSize", { size: "small" })).toBe("unavailable");
    const setSize = vi.fn();
    vi.mocked(f.ctx.ui.selectedImage).mockReturnValue({ setSize });
    expect(f.cmds.variants("attachment.setSize")).toEqual([{ size: "small" }, { size: "medium" }, { size: "full" }, { size: "default" }]);
    expect((["small", "medium", "full", "default"] as const).map((size) => f.cmds.title("attachment.setSize", { size }))).toEqual([
      "Image size: Small",
      "Image size: Medium",
      "Image size: Full width",
      "Image size: Default",
    ]);
    f.cmds.run("attachment.setSize", { size: "medium" });
    expect(setSize).toHaveBeenCalledWith("medium");
    expect(f.engine.calls).toHaveLength(0);
    expect(f.cmds.canUndo).toBe(false);
  });
});

describe("the attachment commands (M5d A33)", () => {
  const selected = { id: "a1", open: vi.fn(), download: vi.fn() };

  it("task.attachFile and task.recordVoice are offered while an editor is open and attachments are on, and act through the editor's port", () => {
    const f = setup({ tasks: [task("t1")] });
    expect(f.cmds.title("task.attachFile")).toBe("Attach file…");
    expect(f.cmds.title("task.recordVoice")).toBe("Record voice note");
    // No editor open: hidden and refused.
    expect(f.cmds.available("task.attachFile")).toBe(false);
    expect(f.cmds.available("task.recordVoice")).toBe(false);
    expect(f.cmds.run("task.attachFile")).toBe("unavailable");
    f.ctx.ui.openEditor({ id: "t1", mode: "compact" });
    expect(f.cmds.available("task.attachFile")).toBe(true);
    expect(f.cmds.available("task.recordVoice")).toBe(true);
    expect(f.cmds.run("task.attachFile")).toBe("ran");
    expect(f.ctx.ui.attach).toHaveBeenLastCalledWith("file");
    expect(f.cmds.run("task.recordVoice")).toBe("ran");
    expect(f.ctx.ui.attach).toHaveBeenLastCalledWith("voice");
    // Nothing reaches the store or the undo history.
    expect(f.engine.calls).toHaveLength(0);
    expect(f.cmds.canUndo).toBe(false);
    // Attachments off: hidden again.
    f.ctx.attachments.on = false;
    expect(f.cmds.available("task.attachFile")).toBe(false);
    expect(f.cmds.available("task.recordVoice")).toBe(false);
    expect(f.cmds.run("task.recordVoice")).toBe("unavailable");
  });

  it("attachment.open and attachment.download act on the selected block of the open editor", () => {
    const f = setup();
    expect(f.cmds.title("attachment.open")).toBe("Open attachment");
    expect(f.cmds.title("attachment.download")).toBe("Download attachment");
    expect(f.cmds.available("attachment.open")).toBe(false);
    expect(f.cmds.available("attachment.download")).toBe(false);
    vi.mocked(f.ctx.ui.selectedAttachment).mockReturnValue(selected);
    expect(f.cmds.available("attachment.open")).toBe(true);
    expect(f.cmds.run("attachment.open")).toBe("ran");
    expect(selected.open).toHaveBeenCalledOnce();
    expect(f.cmds.run("attachment.download")).toBe("ran");
    expect(selected.download).toHaveBeenCalledOnce();
    expect(f.engine.calls).toHaveLength(0);
    expect(f.cmds.canUndo).toBe(false);
  });

  it("attachment.retry is offered for a selected block whose upload failed and retries it through the controller", () => {
    const f = setup();
    expect(f.cmds.title("attachment.retry")).toBe("Retry upload");
    vi.mocked(f.ctx.ui.selectedAttachment).mockReturnValue(selected);
    expect(f.cmds.available("attachment.retry")).toBe(false);
    f.ctx.attachments.local = () => ({ state: "uploading" });
    expect(f.cmds.available("attachment.retry")).toBe(false);
    f.ctx.attachments.local = () => ({ state: "failed", reason: "network" });
    expect(f.cmds.available("attachment.retry")).toBe(true);
    expect(f.cmds.run("attachment.retry")).toBe("ran");
    expect(f.ctx.attachments.calls).toContain("retry a1");
    vi.mocked(f.ctx.ui.selectedAttachment).mockReturnValue(null);
    expect(f.cmds.available("attachment.retry")).toBe(false);
  });
});

describe("set forms (ADR 0023, multi-selection spec §4.3, §5)", () => {
  // Monday 16 Nov 2026, noon UTC (the M5b block's clock): 23 and 30 Nov are virtual occurrences of `series()`.
  const NOW = new Date("2026-11-16T12:00:00Z");
  const WEEKLY = "FREQ=WEEKLY;BYDAY=MO";
  const press = (f: Fakes, k: string, over: Partial<KeyEventLike> = {}) =>
    f.cmds.handleKey({ key: k, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, target: null, preventDefault: () => {}, ...over });
  const series = (rrule = WEEKLY, over: Partial<Task> = {}) => repeating("w", rrule, "2026-11-16", { listId: INBOX, sortKey: "m", title: "Stand-up", ...over });
  const on = (tasks: Task[], o: { lists?: List[]; tags?: Tag[]; taskTags?: TaskTag[] } = {}) => setup({ tasks, now: NOW, ...o });
  const sb = (id: string): SelectionItem => ({ id, surface: "sidebar", key: `t:${id}` });
  const cal = (id: string, occurrence?: string): SelectionItem => ({ id, surface: "calendar", ...(occurrence ? { occurrence } : {}) });
  /** A multi-set of `items`, the last one the primary. */
  const pick = (f: Fakes, ...items: SelectionItem[]) => f.ctx.ui.setSelection({ ...items.at(-1)!, items });
  const w = (f: Fakes) => f.engine.tasks.get("w")!;
  const copies = (f: Fakes) => [...f.engine.tasks.values()].filter((t) => t.id !== "w" && t.title === "Stand-up" && !t.deletedAt);
  const undoNotice = (message: string) => ({ message, action: { label: "Undo", command: "app.undo" } });
  /** Every task row, by id: what an undo must give back. */
  const rows = (f: Fakes) => [...f.engine.tasks.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
  /** One step was applied; its undo restores every row and leaves nothing to undo. */
  const oneStepUndone = (f: Fakes, before: Task[]) => {
    expect(f.engine.calls).toHaveLength(1);
    f.cmds.undo();
    expect(rows(f)).toEqual(before);
    expect(f.cmds.canUndo).toBe(false);
  };

  // A completion never moves a task (owner 2026-12-11: the morning's "completed tasks move to today" is removed; a box
  // ticked on Saturday's card took the task to Friday). The row's `done_keeps_date` is retired and false here, the
  // value that used to move a task; `withoutRow` has no settings row at all, which moved it too.
  describe("completing never moves a task", () => {
    const allDay = (a: string, b = a): Schedule => ({ kind: "allDay", start: a, end: b });
    const at = (d: string, minute: number, minutes: number): Schedule => {
      const startAt = atWallTime(parseIsoDate(d), minute, deviceZone());
      return { kind: "timed", startAt, endAt: startAt.add({ minutes }), tz: deviceZone() };
    };
    const completing = (tasks: Task[], o: { withoutRow?: boolean } = {}) =>
      setup({ tasks, now: NOW, ...(o.withoutRow ? {} : { settings: [settings("s1", USER, { doneKeepsDate: false })] }) });
    const dated = (id: string, s: Schedule, over: Partial<Task> = {}) => top(id, id, { ...scheduleFields(s), ...over });
    const schedule = (f: Fakes, id: string) => scheduleOf(f.engine.tasks.get(id)!);
    /** Every mutation of every step touched only `status`. */
    const statusOnly = (f: Fakes) => expect(f.engine.calls.flat().map((m) => m.mask?.paths ?? [])).toEqual(f.engine.calls.flat().map(() => ["status"]));

    for (const withoutRow of [false, true]) {
      const row = withoutRow ? "with no settings row" : "with done_keeps_date false";
      it(`x on calendar cards of a later, an earlier and a multi-day task completes each on its day (${row})`, () => {
        const later = at("2026-11-21", 12 * 60 + 15, 75);
        const f = completing([dated("l", later), dated("e", allDay("2026-11-12")), dated("s", allDay("2026-11-15", "2026-11-17"))], { withoutRow });
        pick(f, cal("l"), cal("e"), cal("s"));
        const before = rows(f);
        expect(press(f, "x")).toBe(true);
        for (const id of ["l", "e", "s"]) expect(f.engine.tasks.get(id)!.status).toBe(DONE);
        expect(sameSchedule(schedule(f, "l"), later)).toBe(true);
        expect(sameSchedule(schedule(f, "e"), allDay("2026-11-12"))).toBe(true);
        expect(sameSchedule(schedule(f, "s"), allDay("2026-11-15", "2026-11-17"))).toBe(true);
        statusOnly(f);
        oneStepUndone(f, before);
      });

      it(`a card's box (task.toggleDone) keeps a timed task's day, time of day and zone, later or earlier (${row})`, () => {
        const later = at("2026-11-21", 12 * 60 + 15, 75);
        const earlier = at("2026-11-13", 8 * 60 + 15, 285);
        const f = completing([dated("l", later), dated("e", earlier)], { withoutRow });
        expect(f.cmds.run("task.toggleDone", { id: "l" })).toBe("ran");
        expect(f.cmds.run("task.toggleDone", { id: "e" })).toBe("ran");
        expect(sameSchedule(schedule(f, "l"), later)).toBe(true);
        expect(sameSchedule(schedule(f, "e"), earlier)).toBe(true);
        statusOnly(f);
      });

      it(`an undated task completed in the lists stays undated (${row})`, () => {
        const f = completing([top("u", "a")], { withoutRow });
        pick(f, sb("u"));
        expect(press(f, "x")).toBe(true);
        expect(f.engine.tasks.get("u")!.status).toBe(DONE);
        expect(schedule(f, "u").kind).toBe("none");
        statusOnly(f);
      });

      it(`a later occurrence's done copy is on the occurrence's day; the series keeps its rule and start (${row})`, () => {
        const f = setup({ tasks: [series()], now: NOW, ...(withoutRow ? {} : { settings: [settings("s1", USER, { doneKeepsDate: false })] }) });
        pick(f, cal("w", "2026-11-23"));
        expect(press(f, "x")).toBe(true);
        const [copy] = copies(f).filter((t) => t.status === DONE);
        expect(sameSchedule(scheduleOf(copy!), allDay("2026-11-23"))).toBe(true);
        expect(w(f).rrule).toBe(WEEKLY);
        expect(w(f).startDate).toBe("2026-11-16");
      });
    }

    it("a reopen keeps the date too", () => {
      const f = completing([dated("r", allDay("2026-11-20"), { status: DONE })]);
      expect(f.cmds.run("task.toggleDone", { id: "r" })).toBe("ran");
      expect(f.engine.tasks.get("r")!.status).toBe(T);
      expect(sameSchedule(schedule(f, "r"), allDay("2026-11-20"))).toBe(true);
    });

    it("no command or setting moves completed tasks to today any more", () => {
      expect(commandDefs.some((c) => c.id === ("settings.moveDoneToToday" as string))).toBe(false);
      expect(Object.keys(preferences(completing([]).engine, USER))).not.toContain("moveDoneToToday");
    });
  });

  // Owner 2026-12-11: the key that deletes a task is the bare Delete / Backspace, or with mod (`settings.deleteKey`).
  describe("the delete key follows the preference", () => {
    const withKey = (mod: boolean) => setup({ tasks: [top("a", "a"), top("b", "b")], now: NOW, settings: [settings("s1", USER, { deleteNeedsMod: mod })] });
    const live = (f: Fakes) => [...f.engine.tasks.values()].filter((t) => !t.deletedAt).map((t) => t.id);

    it("the bare key by default; mod+Backspace is not handled", () => {
      const f = withKey(false);
      pick(f, sb("a"));
      expect(press(f, "Backspace", { ctrlKey: true })).toBe(false);
      expect(live(f)).toEqual(["a", "b"]);
      expect(press(f, "Backspace")).toBe(true);
      expect(live(f)).toEqual(["b"]);
    });

    it("with mod: the bare key is not handled, mod+Backspace and mod+Delete delete", () => {
      const f = withKey(true);
      pick(f, sb("a"));
      expect(press(f, "Backspace")).toBe(false);
      expect(press(f, "Delete")).toBe(false);
      expect(live(f)).toEqual(["a", "b"]);
      expect(press(f, "Backspace", { ctrlKey: true })).toBe(true);
      expect(live(f)).toEqual(["b"]);
      pick(f, sb("b"));
      expect(press(f, "Delete", { ctrlKey: true })).toBe(true);
      expect(live(f)).toEqual([]);
    });
  });

  describe("task.toggleDone", () => {
    it("x with two selected completes both in one step; one completion cue with both ids", () => {
      const f = on([top("a", "a"), top("b", "b")]);
      pick(f, sb("a"), sb("b"));
      const before = rows(f);
      expect(f.cmds.title("task.toggleDone", { items: [{ id: "a" }, { id: "b" }] })).toBe("Complete 2 tasks");
      expect(press(f, "x")).toBe(true);
      expect([f.engine.tasks.get("a")!.status, f.engine.tasks.get("b")!.status]).toEqual([DONE, DONE]);
      expect(f.ctx.ui.completed).toHaveBeenCalledTimes(1);
      expect(f.ctx.ui.completed).toHaveBeenCalledWith({ ids: ["a", "b"] });
      expect(f.ctx.ui.notify).toHaveBeenLastCalledWith(undoNotice("2 tasks completed"));
      oneStepUndone(f, before);
    });

    it("x over one open and one done item completes the open one; over two done items reopens both", () => {
      const f = on([top("a", "a"), top("b", "b", { status: DONE })]);
      pick(f, sb("a"), sb("b"));
      expect(f.cmds.title("task.toggleDone", { items: [{ id: "a" }, { id: "b" }] })).toBe("Complete 1 task");
      expect(press(f, "x")).toBe(true);
      expect(f.engine.calls[0]!.map((m) => m.id)).toEqual(["a"]);
      expect(f.engine.tasks.get("b")!.status).toBe(DONE);
      expect(f.cmds.title("task.toggleDone", { items: [{ id: "a" }, { id: "b" }] })).toBe("Mark 2 tasks as not done");
      f.ctx.ui.notify.mockClear();
      expect(press(f, "x")).toBe(true);
      expect([f.engine.tasks.get("a")!.status, f.engine.tasks.get("b")!.status]).toEqual([T, T]);
      expect(f.engine.calls).toHaveLength(2);
      expect(f.ctx.ui.notify).not.toHaveBeenCalled();
      expect(f.ctx.ui.completed).toHaveBeenCalledTimes(1);
    });

    it("a selected child of a selected parent is not completed twice", () => {
      const f = on([top("p", "a"), sub("c", "p", "a"), sub("d", "p", "b")]);
      pick(f, sb("c"), sb("p"));
      const before = rows(f);
      expect(press(f, "x")).toBe(true);
      const touched = f.engine.calls[0]!.map((m) => m.id);
      expect(touched.sort()).toEqual(["c", "d", "p"]);
      expect(f.ctx.ui.notify).toHaveBeenLastCalledWith(undoNotice("2 tasks completed"));
      oneStepUndone(f, before);
    });

    it("a series row and its current-occurrence card complete once", () => {
      const f = on([series()]);
      pick(f, sb("w"), cal("w", "2026-11-16"));
      const before = rows(f);
      expect(press(f, "x")).toBe(true);
      expect(copies(f)).toMatchObject([{ status: DONE, startDate: "2026-11-16" }]);
      expect(w(f)).toMatchObject({ startDate: "2026-11-23", exdates: [] });
      expect(f.engine.calls[0]!.filter((m) => m.op === Op.CREATE && m.entity === EntityKind.TASK)).toHaveLength(1);
      expect(f.ctx.ui.completed).toHaveBeenCalledWith({ ids: ["w", copies(f)[0]!.id] });
      oneStepUndone(f, before);
    });

    it("three occurrences of one series: x completes each (three done copies; two exdates and one advance, in one step)", () => {
      const f = on([series()]);
      pick(f, cal("w", "2026-11-16"), cal("w", "2026-11-23"), cal("w", "2026-11-30"));
      const before = rows(f);
      expect(press(f, "x")).toBe(true);
      expect(copies(f).map((t) => [t.status, t.startDate]).sort()).toEqual([
        [DONE, "2026-11-16"],
        [DONE, "2026-11-23"],
        [DONE, "2026-11-30"],
      ]);
      const updates = f.engine.calls[0]!.filter((m) => m.op === Op.UPDATE && m.id === "w").map((m) => m.mask!.paths);
      expect(updates.filter((p) => p.length === 1 && p[0] === "exdates")).toHaveLength(2);
      expect(updates.filter((p) => p.includes("start_date"))).toHaveLength(1);
      expect(w(f)).toMatchObject({ startDate: "2026-12-07", exdates: [], rrule: WEEKLY });
      // Every completed occurrence that was selected follows to its copy (A21 per item).
      expect(f.ctx.ui.selection()!.items.map((i) => i.id).sort()).toEqual(copies(f).map((t) => t.id).sort());
      oneStepUndone(f, before);
    });

    it("series row + its open subtask, x: the occurrence completes and the subtask completes, one step, undo restores both", () => {
      const f = on([series(), sub("ws", "w", "a")]);
      pick(f, sb("w"), sb("ws"));
      const before = rows(f);
      expect(f.cmds.title("task.toggleDone", { items: [{ id: "w" }, { id: "ws" }] })).toBe("Complete 2 tasks");
      expect(press(f, "x")).toBe(true);
      expect(copies(f)).toMatchObject([{ status: DONE, startDate: "2026-11-16" }]);
      expect(w(f)).toMatchObject({ startDate: "2026-11-23", status: T });
      // The advance reopens done subtasks (A16): the subtask's own completion comes after it.
      expect(f.engine.tasks.get("ws")!.status).toBe(DONE);
      expect(f.ctx.ui.notify).toHaveBeenLastCalledWith(undoNotice("2 tasks completed"));
      oneStepUndone(f, before);
    });

    it("a set step with a detached occurrence follows it", () => {
      const f = on([top("a", "a"), series()]);
      pick(f, sb("a"), cal("w", "2026-11-23"));
      expect(press(f, "x")).toBe(true);
      const [copy] = copies(f);
      expect(f.ctx.ui.follow).toHaveBeenCalledTimes(1);
      expect(f.ctx.ui.follow).toHaveBeenCalledWith([{ from: { id: "w", occurrence: "2026-11-23" }, to: { id: copy!.id } }]);
      expect(f.ctx.ui.select).not.toHaveBeenCalled();
      expect(f.ctx.ui.selection()!.items.map((i) => i.id)).toEqual(["a", copy!.id]);
    });
  });

  describe("task.delete", () => {
    it("⌫ without repeating items trashes all in one step", () => {
      const f = on([top("a", "a"), top("b", "b"), top("c", "c")]);
      pick(f, sb("a"), sb("b"), sb("c"));
      const before = rows(f);
      expect(f.cmds.title("task.delete", { items: [{ id: "a" }, { id: "b" }, { id: "c" }] })).toBe("Delete 3 tasks");
      expect(press(f, "Backspace")).toBe(true);
      expect(["a", "b", "c"].map((id) => f.engine.tasks.get(id)!.deletedAt !== undefined)).toEqual([true, true, true]);
      expect(f.ctx.ui.notify).toHaveBeenLastCalledWith(undoNotice("3 tasks deleted"));
      expect(f.ctx.ui.ask).not.toHaveBeenCalled();
      oneStepUndone(f, before);
    });

    it("a selected child of a selected parent is trashed with it, not on its own", () => {
      const f = on([top("p", "a"), sub("c", "p", "a"), top("b", "b")]);
      pick(f, sb("c"), sb("p"), sb("b"));
      expect(press(f, "Delete")).toBe(true);
      expect(f.engine.calls[0]!.map((m) => [m.op, m.id])).toEqual([
        [Op.DELETE, "p"],
        [Op.DELETE, "b"],
      ]);
      expect(f.ctx.ui.notify).toHaveBeenLastCalledWith(undoNotice("3 tasks deleted"));
    });

    it("⌫ with repeating items asks once; Only this: one step, the plain task trashed, each occurrence skipped", async () => {
      const f = on([top("a", "a"), series()]);
      pick(f, sb("a"), cal("w", "2026-11-23"), cal("w", "2026-11-30"));
      const before = rows(f);
      f.ctx.ui.answer = "this";
      expect(press(f, "Backspace")).toBe(true);
      expect(f.ctx.ui.ask).toHaveBeenCalledTimes(1);
      expect(f.ctx.ui.ask).toHaveBeenCalledWith({
        title: "Delete 3 tasks?",
        body: "2 of them repeat.",
        choices: [
          { value: "this", label: "Only this recurrence" },
          { value: "future", label: "All future recurrences" },
          { value: "unfinished", label: "All unfinished recurrences", danger: true },
        ],
      });
      await vi.waitFor(() => expect(f.engine.calls).toHaveLength(1));
      expect(f.engine.tasks.get("a")!.deletedAt).toBeDefined();
      expect(w(f)).toMatchObject({ exdates: ["2026-11-23", "2026-11-30"], startDate: "2026-11-16" });
      expect(w(f).deletedAt).toBeUndefined();
      expect(f.ctx.ui.notify).toHaveBeenLastCalledWith(undoNotice("3 tasks deleted"));
      oneStepUndone(f, before);
    });

    it("one repeating item in the set: the body says so; cancel writes nothing", async () => {
      const f = on([top("a", "a"), series()]);
      pick(f, sb("a"), cal("w", "2026-11-23"));
      expect(await done(f.cmds.run("task.delete", { items: [{ id: "a" }, { id: "w", occurrence: "2026-11-23" }] }))).toEqual({ ok: false, error: "cancelled" });
      expect(f.ctx.ui.ask).toHaveBeenCalledWith(expect.objectContaining({ title: "Delete 2 tasks?", body: "1 of them repeats." }));
      expect(f.engine.calls).toHaveLength(0);
    });

    it("three occurrences of one series: Only this skips each, All future ends before the earliest, All unfinished trashes the series once", async () => {
      const three = { items: [{ id: "w", occurrence: "2026-11-16" }, { id: "w", occurrence: "2026-11-23" }, { id: "w", occurrence: "2026-11-30" }] };
      const f = on([series()]);
      const before = rows(f);
      f.ctx.ui.answer = "this";
      expect(await done(f.cmds.run("task.delete", three))).toEqual({ ok: true });
      expect(w(f)).toMatchObject({ startDate: "2026-12-07", exdates: [], rrule: WEEKLY });
      expect(w(f).deletedAt).toBeUndefined();
      oneStepUndone(f, before);

      const g = on([series()]);
      g.ctx.ui.answer = "future";
      expect(await done(g.cmds.run("task.delete", { items: [{ id: "w", occurrence: "2026-11-30" }, { id: "w", occurrence: "2026-11-23" }] }))).toEqual({ ok: true });
      expect(w(g).rrule).toBe(`${WEEKLY};UNTIL=20261122`);
      expect(g.engine.calls[0]).toHaveLength(1);
      // From the current occurrence on, "All future" is the whole series: the trash.
      g.ctx.ui.answer = "future";
      expect(await done(g.cmds.run("task.delete", three))).toEqual({ ok: true });
      expect(w(g).deletedAt).toBeDefined();

      const h = on([series()]);
      h.ctx.ui.answer = "unfinished";
      expect(await done(h.cmds.run("task.delete", three))).toEqual({ ok: true });
      expect(h.engine.calls[0]!.map((m) => [m.op, m.id])).toEqual([[Op.DELETE, "w"]]);
    });

    it("series row + its subtask, ⌫ Only this recurrence: the occurrence is skipped and the subtask trashed", async () => {
      const f = on([series(), sub("ws", "w", "a")]);
      pick(f, sb("w"), sb("ws"));
      const before = rows(f);
      f.ctx.ui.answer = "this";
      expect(press(f, "Backspace")).toBe(true);
      await vi.waitFor(() => expect(f.engine.calls).toHaveLength(1));
      expect(w(f)).toMatchObject({ startDate: "2026-11-23" });
      expect(w(f).deletedAt).toBeUndefined();
      expect(f.engine.tasks.get("ws")!.deletedAt).toBeDefined();
      expect(f.ctx.ui.notify).toHaveBeenLastCalledWith(undoNotice("2 tasks deleted"));
      oneStepUndone(f, before);
      // All future from the current occurrence trashes the series; from a virtual one the subtask goes on its own too.
      const g = on([series(), sub("ws", "w", "a")]);
      g.ctx.ui.answer = "future";
      expect(await done(g.cmds.run("task.delete", { items: [{ id: "w", occurrence: "2026-11-30" }, { id: "ws" }] }))).toEqual({ ok: true });
      expect(g.engine.calls[0]!.map((m) => [m.op, m.id])).toEqual([
        [Op.UPDATE, "w"],
        [Op.DELETE, "ws"],
      ]);
    });

    it("series row + its subtask, ⌫ All unfinished: the series is trashed with its subtree, the subtask is not double-mutated", async () => {
      const f = on([series(), sub("ws", "w", "a")]);
      pick(f, sb("w"), sb("ws"));
      f.ctx.ui.answer = "unfinished";
      expect(press(f, "Backspace")).toBe(true);
      await vi.waitFor(() => expect(f.engine.calls).toHaveLength(1));
      expect(f.engine.calls[0]!.map((m) => [m.op, m.id])).toEqual([[Op.DELETE, "w"]]);
      expect(f.ctx.ui.notify).toHaveBeenLastCalledWith(undoNotice("2 tasks deleted"));
    });

    it("task.deleteRepeat {items} is unavailable when no item is live", () => {
      const f = on([series(), top("gone", "a", { deletedAt: ts(2) })]);
      expect(f.cmds.available("task.deleteRepeat", { items: [{ id: "gone" }, { id: "w", occurrence: "2026-11-17" }], scope: "this" })).toBe(false);
      expect(f.cmds.available("task.deleteRepeat", { items: [{ id: "gone" }, { id: "w", occurrence: "2026-11-23" }], scope: "this" })).toBe(true);
    });
  });

  describe("task.setPriority", () => {
    it("1 with a set sets each priority; title \"Priority: High (2)\"; an unchanged item writes nothing", () => {
      const f = on([top("a", "a", { priority: 3 }), top("b", "b")]);
      pick(f, sb("a"), sb("b"));
      const before = rows(f);
      const items = [{ id: "a" }, { id: "b" }];
      expect(f.cmds.variants("task.setPriority")).toEqual([3, 2, 1, 0].map((priority) => ({ items, priority })));
      expect(f.cmds.title("task.setPriority", { items, priority: 3 })).toBe("Priority: High (2)");
      expect(press(f, "1")).toBe(true);
      expect(f.engine.calls[0]!.map((m) => m.id)).toEqual(["b"]);
      expect(f.engine.tasks.get("b")!.priority).toBe(3);
      oneStepUndone(f, before);
      // Every item already has it: still available (R2), nothing written.
      expect(f.cmds.run("task.setPriority", { items: [{ id: "a" }, { id: "a" }], priority: 3 })).toBe("unavailable");
    });

    it("an occurrence in a series-level set stands for its series", () => {
      const f = on([top("a", "a"), series()]);
      pick(f, sb("a"), cal("w", "2026-11-23"));
      expect(press(f, "2")).toBe(true);
      expect(w(f).priority).toBe(2);
      expect(f.engine.tasks.get("a")!.priority).toBe(2);
      expect(copies(f)).toEqual([]);
    });
  });

  describe("task.toggleBacklog", () => {
    it("b with a set moves the topmost items into the backlog when any can go in, else out", () => {
      const f = on([top("a", "a"), top("b", "b"), sub("c", "b", "a"), top("x", "c", { status: DONE })]);
      pick(f, sb("a"), sb("b"), sb("x"));
      const before = rows(f);
      expect(f.cmds.title("task.toggleBacklog", { items: [{ id: "a" }, { id: "b" }, { id: "x" }] })).toBe("Move 2 tasks to backlog");
      expect(press(f, "b")).toBe(true);
      expect(["a", "b", "c", "x"].map((id) => f.engine.tasks.get(id)!.status)).toEqual([TaskStatus.BACKLOG, TaskStatus.BACKLOG, TaskStatus.BACKLOG, DONE]);
      expect(f.ctx.ui.notify).toHaveBeenLastCalledWith(undoNotice("2 tasks moved to backlog"));
      oneStepUndone(f, before);

      // A child selected with its parent goes with it: one mutation each.
      const k = on([top("b", "b"), sub("c", "b", "a")]);
      pick(k, sb("c"), sb("b"));
      expect(press(k, "b")).toBe(true);
      expect(k.engine.calls[0]!.map((m) => m.id)).toEqual(["b", "c"]);
      expect(k.ctx.ui.notify).toHaveBeenLastCalledWith(undoNotice("2 tasks moved to backlog"));

      // All in the backlog: out.
      const g = on([top("a", "a", { status: TaskStatus.BACKLOG }), top("b", "b", { status: TaskStatus.BACKLOG })]);
      pick(g, sb("a"), sb("b"));
      expect(g.cmds.title("task.toggleBacklog", { items: [{ id: "a" }, { id: "b" }] })).toBe("Move 2 tasks out of backlog");
      expect(press(g, "b")).toBe(true);
      expect(g.ctx.ui.notify).toHaveBeenLastCalledWith(undoNotice("2 tasks moved out of backlog"));

      // Mixed: the to-do one goes in, the backlog one stays.
      const h = on([top("a", "a", { status: TaskStatus.BACKLOG }), top("b", "b")]);
      pick(h, sb("a"), sb("b"));
      expect(press(h, "b")).toBe(true);
      expect(h.engine.calls[0]!.map((m) => m.id)).toEqual(["b"]);
      expect(h.ctx.ui.notify).toHaveBeenLastCalledWith(undoNotice("1 task moved to backlog"));
    });
  });

  describe("task.move", () => {
    it("{items} puts the items consecutively at index among the open siblings without any of them", () => {
      const f = on([top("t1", "a"), top("t2", "b"), top("t3", "c"), top("t4", "d")]);
      const before = rows(f);
      // Without t4 and t1 the open siblings are t2, t3: index 1 is before t3.
      expect(f.cmds.run("task.move", { items: [{ id: "t4" }, { id: "t1" }], listId: INBOX, parentId: null, index: 1 })).toBe("ran");
      expect(taskIds(f, INBOX)).toEqual(["t2", "t4", "t1", "t3"]);
      oneStepUndone(f, before);

      const g = on([top("t1", "a"), top("t2", "b"), task("x", { listId: "L", sortKey: "a", status: T }), task("y", { listId: "L", sortKey: "b", status: T })], {
        lists: [list("L", { sortKey: "b" })],
      });
      expect(g.cmds.run("task.move", { items: [{ id: "x" }, { id: "y" }], listId: INBOX, parentId: null, index: 1 })).toBe("ran");
      expect(taskIds(g, INBOX)).toEqual(["t1", "x", "y", "t2"]);
      expect(g.cmds.run("task.move", { items: [{ id: "y" }, { id: "x" }], listId: INBOX, parentId: null, index: END })).toBe("ran");
      expect(taskIds(g, INBOX)).toEqual(["t1", "t2", "y", "x"]);
    });

    it("inside a task makes all subtasks", () => {
      const f = on([top("p", "a"), sub("k", "p", "a"), top("x", "b"), top("y", "c")]);
      expect(f.cmds.run("task.move", { items: [{ id: "x" }, { id: "y" }], listId: INBOX, parentId: "p", index: 0 })).toBe("ran");
      expect(childIds(f, "p")).toEqual(["x", "y", "k"]);
      expect(f.engine.calls).toHaveLength(1);
    });

    it("is unavailable when one item would exceed depth 10 or form a cycle", () => {
      const f = on([top("d1", "a"), ...chainTasks(2, 9, "d1"), top("x", "b"), top("z", "c"), sub("zc", "z", "a")]);
      expect(f.cmds.available("task.move", { items: [{ id: "x" }, { id: "z" }], listId: INBOX, parentId: "d8", index: 0 })).toBe(true);
      expect(f.cmds.available("task.move", { items: [{ id: "x" }, { id: "z" }], listId: INBOX, parentId: "d9", index: 0 })).toBe(false);
      // d1 is an ancestor of d5: d5 under it is fine, d1 under d5 a cycle.
      expect(f.cmds.available("task.move", { items: [{ id: "x" }, { id: "d1" }], listId: INBOX, parentId: "d5", index: 0 })).toBe(false);
      expect(f.cmds.available("task.move", { items: [{ id: "x" }, { id: "d5" }], listId: INBOX, parentId: "d5", index: 0 })).toBe(false);
    });
  });

  describe("task.pickList", () => {
    it("{items} asks once, then moves the topmost items top-level to the end of the list in tree order", async () => {
      const f = on([top("a", "a"), sub("ac", "a", "a"), top("b", "b"), sub("bc", "b", "a"), task("l1", { listId: "L", sortKey: "a", status: T })], {
        lists: [list("L", { sortKey: "b" })],
      });
      pick(f, sb("bc"), sb("b"), sb("ac"));
      const items = [{ id: "bc" }, { id: "b" }, { id: "ac" }];
      expect(f.cmds.variants("task.pickList")).toEqual([{ items }]);
      expect(f.cmds.title("task.pickList", { items })).toBe("Move 3 tasks to list…");
      const before = rows(f);
      f.ctx.ui.pickList.mockResolvedValue("L");
      expect(await done(f.cmds.run("task.pickList", { items }))).toEqual({ ok: true });
      expect(f.ctx.ui.pickList).toHaveBeenCalledTimes(1);
      expect(f.ctx.ui.pickList).toHaveBeenCalledWith({ title: "Move 3 tasks to list…", current: undefined }); // a subtask among them: no list is "already here"
      // ac comes before b in the tree (a's subtree first); bc travels with b.
      expect(liveTopIn(f, "L")).toEqual(["l1", "ac", "b"]);
      expect(f.engine.tasks.get("bc")).toMatchObject({ listId: "L", parentTaskId: "b" });
      oneStepUndone(f, before);
    });

    it("{items} spread over two lists marks no current list", async () => {
      const f = on([top("a", "a"), task("l1", { listId: "L", sortKey: "a", status: T })], { lists: [list("L", { sortKey: "b" })] });
      f.ctx.ui.pickList.mockResolvedValue(undefined);
      await done(f.cmds.run("task.pickList", { items: [{ id: "a" }, { id: "l1" }] }));
      expect(f.ctx.ui.pickList.mock.calls[0]![0].current).toBeUndefined();
    });
  });

  describe("task.retag", () => {
    it("{items} removes each item's own from and adds to; an item with from null gains to and loses none", () => {
      const f = on([top(TA, "a"), top(TB, "b"), top(TDEAD, "c")], {
        tags: [tg(G1, "one"), tg(G2, "two"), tg(G3, "three")],
        taskTags: [taskTag(TA, G1), taskTag(TB, G2), taskTag(TDEAD, G1)],
      });
      expect(
        f.cmds.run("task.retag", {
          items: [
            { id: TA, from: G1 },
            { id: TB, from: G2 },
            { id: TDEAD, from: null },
          ],
          to: G3,
        }),
      ).toBe("ran");
      expect([tagIdsOf(f, TA), tagIdsOf(f, TB), tagIdsOf(f, TDEAD)]).toEqual([[G3], [G3], [G1, G3]]);
      expect(f.engine.calls).toHaveLength(1);
      f.cmds.undo();
      expect([tagIdsOf(f, TA), tagIdsOf(f, TB), tagIdsOf(f, TDEAD)]).toEqual([[G1], [G2], [G1]]);
      // to null clears every item's tags.
      expect(f.cmds.run("task.retag", { items: [{ id: TA, from: G1 }, { id: TB, from: null }], to: null })).toBe("ran");
      expect([tagIdsOf(f, TA), tagIdsOf(f, TB)]).toEqual([[], []]);
    });
  });

  describe("task.shift", () => {
    const zone = deviceZone();
    const D = "2026-11-18";
    const timedOn = (day: string, from: number, to: number): Schedule => ({
      kind: "timed",
      startAt: atWallTime(parseIsoDate(day), from, zone),
      endAt: atWallTime(parseIsoDate(day), to, zone),
      tz: zone,
    });
    const late: Schedule = { kind: "timed", startAt: atWallTime(parseIsoDate(D), 1425, zone), endAt: atWallTime(parseIsoDate("2026-11-19"), 0, zone), tz: zone };
    const allDay = (d: string): Schedule => ({ kind: "allDay", start: d, end: d });
    const at = (id: string, s: Schedule) => top(id, id, scheduleFields(s));
    const sched = (f: Fakes, id: string) => scheduleOf(f.engine.tasks.get(id)!);
    const shiftKey = (f: Fakes, k: string, repeat = false) => press(f, k, { shiftKey: true, repeat });
    const right = (f: Fakes, repeat = false) => shiftKey(f, "ArrowRight", repeat);

    it("shift+→ over a set moves every scheduled item a day in one step; an unscheduled item stays; notice \"2 of 3 moved\"", () => {
      const f = on([at("a", timedOn(D, 600, 660)), at("b", allDay(D)), top("c", "c")]);
      pick(f, sb("a"), sb("b"), sb("c"));
      const before = rows(f);
      expect(f.cmds.title("task.shift", { items: [{ id: "a" }, { id: "b" }, { id: "c" }], days: 1 })).toBe("Move 2 tasks to the next day");
      expect(right(f)).toBe(true);
      expect(sameSchedule(sched(f, "a"), timedOn("2026-11-19", 600, 660))).toBe(true);
      expect(sched(f, "b")).toEqual(allDay("2026-11-19"));
      expect(sched(f, "c").kind).toBe("none");
      expect(f.engine.calls[0]!.map((m) => m.id).sort()).toEqual(["a", "b"]);
      // A shift says "moved" (a preset says "changed").
      expect(f.ctx.ui.notify).toHaveBeenLastCalledWith(undoNotice("2 of 3 moved"));
      expect(f.ctx.ui.notify).not.toHaveBeenCalledWith(undoNotice("2 of 3 changed"));
      oneStepUndone(f, before);
    });

    it("shift+↓ skips an all-day item and a timed item that would cross midnight; unavailable when no item changes", () => {
      const f = on([at("a", timedOn(D, 600, 660)), at("b", allDay(D)), at("c", late)]);
      pick(f, sb("a"), sb("b"), sb("c"));
      expect(f.cmds.title("task.shift", { items: [{ id: "a" }, { id: "b" }, { id: "c" }], minutes: 15 })).toBe("Move 1 task 15 minutes later");
      expect(shiftKey(f, "ArrowDown")).toBe(true);
      expect(sameSchedule(sched(f, "a"), timedOn(D, 615, 675))).toBe(true);
      expect(sched(f, "b")).toEqual(allDay(D));
      expect(sameSchedule(sched(f, "c"), late)).toBe(true);
      expect(f.engine.calls[0]!.map((m) => m.id)).toEqual(["a"]);
      expect(f.ctx.ui.notify).toHaveBeenLastCalledWith(undoNotice("1 of 3 moved"));
      const g = on([at("b", allDay(D)), at("c", late)]);
      pick(g, sb("b"), sb("c"));
      expect(g.cmds.available("task.shift", { items: [{ id: "b" }, { id: "c" }], minutes: 15 })).toBe(false);
      expect(shiftKey(g, "ArrowDown")).toBe(false);
      expect(g.engine.calls).toHaveLength(0);
    });

    it("held shift+→ over a set coalesces into one step under shift:<sorted ids>", () => {
      const f = on([at("b", timedOn(D, 600, 660)), at("a", allDay(D))]);
      pick(f, sb("b"), sb("a"));
      const before = rows(f);
      const cmd = commandDefs.find((c) => c.id === "task.shift")!;
      expect(cmd.run(f.ctx as unknown as CommandContext, { items: [{ id: "b" }, { id: "a" }], days: 1 } as never)).toMatchObject({ kind: "data", coalesce: "shift:a,b" });
      for (let i = 0; i < 3; i++) expect(right(f, i > 0), `press ${i}`).toBe(true);
      expect(sched(f, "a")).toEqual(allDay("2026-11-21"));
      expect(sameSchedule(sched(f, "b"), timedOn("2026-11-21", 600, 660))).toBe(true);
      expect(f.engine.calls).toHaveLength(3);
      f.cmds.undo();
      expect(rows(f)).toEqual(before);
      expect(f.cmds.canUndo).toBe(false);
    });

    it("a held shift+→ over a set with an occurrence is two undo steps", () => {
      const f = on([at("a", allDay(D)), series()]);
      pick(f, sb("a"), cal("w", "2026-11-23"));
      const before = rows(f);
      expect(right(f)).toBe(true);
      const [copy] = copies(f);
      expect(copy).toMatchObject({ startDate: "2026-11-24", rrule: "", status: T });
      expect(w(f)).toMatchObject({ startDate: "2026-11-16", exdates: ["2026-11-23"] });
      expect(f.ctx.ui.follow).toHaveBeenCalledWith([{ from: { id: "w", occurrence: "2026-11-23" }, to: { id: copy!.id } }]);
      const cmd = commandDefs.find((c) => c.id === "task.shift")!;
      expect(f.cmds.canUndo).toBe(true);
      expect(right(f, true)).toBe(true);
      expect(right(f, true)).toBe(true);
      expect(copies(f).map((t) => t.startDate)).toEqual(["2026-11-26"]);
      expect(sched(f, "a")).toEqual(allDay("2026-11-21"));
      expect(cmd.run(f.ctx as unknown as CommandContext, { items: [{ id: "a" }, { id: copy!.id }], days: 1 } as never)).toMatchObject({ coalesce: `shift:${["a", copy!.id].sort().join(",")}` });
      f.cmds.undo();
      expect(copies(f).map((t) => t.startDate)).toEqual(["2026-11-24"]);
      expect(sched(f, "a")).toEqual(allDay("2026-11-19"));
      f.cmds.undo();
      expect(rows(f)).toEqual(before);
      expect(f.cmds.canUndo).toBe(false);
    });

    it("two occurrences of one series move into two copies in one step (an exdate and an advance); the selection follows each", () => {
      const f = on([series()]);
      pick(f, cal("w", "2026-11-16"), cal("w", "2026-11-23"));
      const before = rows(f);
      expect(right(f)).toBe(true);
      expect(copies(f).map((t) => t.startDate).sort()).toEqual(["2026-11-17", "2026-11-24"]);
      expect(w(f)).toMatchObject({ startDate: "2026-11-30", exdates: [], rrule: WEEKLY });
      expect(f.ctx.ui.selection()!.items.map((i) => i.id).sort()).toEqual(copies(f).map((t) => t.id).sort());
      oneStepUndone(f, before);
    });

    it("a series row in a set acts at its current occurrence (R4) and follows its copy, so a held key is two steps", () => {
      const f = on([at("a", allDay(D)), series()]);
      pick(f, sb("a"), sb("w"));
      const before = rows(f);
      for (let i = 0; i < 3; i++) expect(right(f, i > 0), `press ${i}`).toBe(true);
      expect(copies(f).map((t) => t.startDate)).toEqual(["2026-11-19"]);
      expect(w(f)).toMatchObject({ startDate: "2026-11-23", rrule: WEEKLY });
      expect(f.ctx.ui.selection()!.items.map((i) => [i.id, i.surface])).toEqual([
        ["a", "sidebar"],
        [copies(f)[0]!.id, "sidebar"],
      ]);
      f.cmds.undo();
      f.cmds.undo();
      expect(rows(f)).toEqual(before);
      expect(f.cmds.canUndo).toBe(false);
    });

    it("task.shift variants exist only with a multi-set", () => {
      const f = on([at("a", allDay(D)), at("b", timedOn(D, 600, 660))]);
      f.ctx.ui.setSelection(sb("a"));
      expect(f.cmds.variants("task.shift")).toEqual([]);
      pick(f, sb("a"), sb("b"));
      const items = [{ id: "a" }, { id: "b" }];
      expect(f.cmds.variants("task.shift")).toEqual([
        { items, days: 1 },
        { items, days: -1 },
      ]);
      expect(f.cmds.variants("task.shift")!.map((a) => f.cmds.title("task.shift", a as never))).toEqual(["Move 2 tasks to the next day", "Move 2 tasks to the previous day"]);
      expect(f.cmds.title("task.shift", { items, minutes: -15 })).toBe("Move 1 task 15 minutes earlier");
      // The palette's key hint for a set row (keyFor compares the items element-wise).
      expect(f.cmds.keyFor("task.shift", { items, days: 1 })).toBe("shift+ArrowRight");
      expect(f.cmds.keyFor("task.shift", { items, days: -1 })).toBe("shift+ArrowLeft");
    });
  });

  describe("task.schedulePreset", () => {
    const allDay = (d: string): Schedule => ({ kind: "allDay", start: d, end: d });
    const sched = (f: Fakes, id: string) => scheduleOf(f.engine.tasks.get(id)!);

    it("{items, preset: \"tomorrow\"}: every item to tomorrow, one step, title \"Date: Tomorrow (2)\"", () => {
      const f = on([top("a", "a"), top("b", "b", scheduleFields(allDay("2026-11-20")))]);
      pick(f, sb("a"), sb("b"));
      const items = [{ id: "a" }, { id: "b" }];
      expect(f.cmds.variants("task.schedulePreset")).toEqual((["today", "tomorrow", "nextWeek", "clear"] as const).map((preset) => ({ items, preset })));
      expect(f.cmds.title("task.schedulePreset", { items, preset: "tomorrow" })).toBe("Date: Tomorrow (2)");
      expect(f.cmds.title("task.schedulePreset", { items, preset: "clear" })).toBe("Remove date (1)");
      const before = rows(f);
      expect(f.cmds.run("task.schedulePreset", { items, preset: "tomorrow" })).toBe("ran");
      expect([sched(f, "a"), sched(f, "b")]).toEqual([allDay("2026-11-17"), allDay("2026-11-17")]);
      expect(f.ctx.ui.notify).not.toHaveBeenCalled();
      oneStepUndone(f, before);
    });

    it("\"clear\" skips an occurrence item; unavailable when no item changes", () => {
      const f = on([top("a", "a", scheduleFields(allDay("2026-11-20"))), series()]);
      pick(f, sb("a"), cal("w", "2026-11-23"));
      const items = [{ id: "a" }, { id: "w", occurrence: "2026-11-23" }];
      expect(f.cmds.title("task.schedulePreset", { items, preset: "clear" })).toBe("Remove date (1)");
      expect(f.cmds.run("task.schedulePreset", { items, preset: "clear" })).toBe("ran");
      expect(sched(f, "a").kind).toBe("none");
      expect(w(f)).toMatchObject({ startDate: "2026-11-16", exdates: [] });
      expect(copies(f)).toEqual([]);
      // A preset changes dates: its notice says "changed" (shift and set schedule keep "moved").
      expect(f.ctx.ui.notify).toHaveBeenLastCalledWith(undoNotice("1 of 2 changed"));
      expect(f.cmds.available("task.schedulePreset", { items, preset: "clear" })).toBe(false);
      // An occurrence takes a date preset as a detached copy, in the same step as the plain item.
      expect(f.cmds.run("task.schedulePreset", { items, preset: "tomorrow" })).toBe("ran");
      expect(copies(f)).toMatchObject([{ startDate: "2026-11-17", rrule: "" }]);
      expect(w(f).exdates).toEqual(["2026-11-23"]);
      expect(sched(f, "a")).toEqual(allDay("2026-11-17"));
      expect(f.ctx.ui.follow).toHaveBeenLastCalledWith([{ from: { id: "w", occurrence: "2026-11-23" }, to: { id: copies(f)[0]!.id } }]);
    });
  });

  describe("task.setSchedule", () => {
    const zone = deviceZone();
    const timedOn = (day: string, from: number, to: number): Schedule => ({
      kind: "timed",
      startAt: atWallTime(parseIsoDate(day), from, zone),
      endAt: atWallTime(parseIsoDate(day), to, zone),
      tz: zone,
    });
    const allDay = (d: string): Schedule => ({ kind: "allDay", start: d, end: d });
    const at = (id: string, s: Schedule) => top(id, id, scheduleFields(s));
    const sched = (f: Fakes, id: string) => scheduleOf(f.engine.tasks.get(id)!);

    it("{items}: per-item schedules in one step; an occurrence item detaches into a copy", () => {
      const f = on([at("a", allDay("2026-11-18")), at("b", timedOn("2026-11-18", 600, 660)), series()]);
      pick(f, sb("a"), sb("b"), cal("w", "2026-11-23"));
      const before = rows(f);
      const items = [
        { id: "a", schedule: allDay("2026-11-20") },
        { id: "b", schedule: timedOn("2026-11-19", 630, 690) },
        { id: "w", occurrence: "2026-11-23", schedule: allDay("2026-11-25") },
      ];
      expect(f.cmds.run("task.setSchedule", { items, session: "s" })).toBe("ran");
      expect(sched(f, "a")).toEqual(allDay("2026-11-20"));
      expect(sameSchedule(sched(f, "b"), timedOn("2026-11-19", 630, 690))).toBe(true);
      const [copy] = copies(f);
      expect(copy).toMatchObject({ startDate: "2026-11-25", rrule: "", status: T });
      expect(w(f)).toMatchObject({ startDate: "2026-11-16", exdates: ["2026-11-23"] });
      expect(f.ctx.ui.follow).toHaveBeenCalledWith([{ from: { id: "w", occurrence: "2026-11-23" }, to: { id: copy!.id } }]);
      expect(f.ctx.ui.notify).not.toHaveBeenCalled();
      oneStepUndone(f, before);
    });

    it("skipped: 1 with 4 changed → notice \"4 of 5 moved\"; an unchanged item counts as skipped; unavailable when none changes", () => {
      const f = on(["a", "b", "c", "d"].map((id) => at(id, allDay("2026-11-18"))));
      const to = (id: string, d = "2026-11-19") => ({ id, schedule: allDay(d) });
      expect(f.cmds.run("task.setSchedule", { items: ["a", "b", "c", "d"].map((id) => to(id)), session: "s", skipped: 1 })).toBe("ran");
      expect(f.ctx.ui.notify).toHaveBeenLastCalledWith(undoNotice("4 of 5 moved"));
      expect(f.engine.calls).toHaveLength(1);
      f.ctx.ui.notify.mockClear();
      expect(f.cmds.run("task.setSchedule", { items: [to("a", "2026-11-20"), to("b")], session: "s" })).toBe("ran");
      expect(f.ctx.ui.notify).toHaveBeenLastCalledWith(undoNotice("1 of 2 moved"));
      expect(f.cmds.available("task.setSchedule", { items: [to("a", "2026-11-20"), to("b")], session: "s" })).toBe(false);
      expect(f.cmds.available("task.setSchedule", { items: [to("c", "2026-11-21")], session: "" })).toBe(false);
    });

    it("without skipped and all changed → no notice; a series row and its current card schedule once (R4)", () => {
      const f = on([at("a", allDay("2026-11-18")), series()]);
      expect(f.cmds.run("task.setSchedule", { items: [{ id: "a", schedule: allDay("2026-11-19") }], session: "s" })).toBe("ran");
      expect(f.ctx.ui.notify).not.toHaveBeenCalled();
      const items = [
        { id: "w", schedule: allDay("2026-11-17") },
        { id: "w", occurrence: "2026-11-16", schedule: allDay("2026-11-17") },
      ];
      expect(f.cmds.run("task.setSchedule", { items, session: "s" })).toBe("ran");
      expect(copies(f)).toMatchObject([{ startDate: "2026-11-17" }]);
      expect(w(f).startDate).toBe("2026-11-23");
      expect(f.ctx.ui.notify).not.toHaveBeenCalled();
    });

    it("a last-occurrence detach and a rebalance into one start group: the series holds its key, no phantom copy (F3)", () => {
      // p's key is the longest that still has a successor of 24 characters: the first bar fits after it, the
      // second forces a rebalance of the group (ADR 0006), which rewrites the key of the bar placed before.
      const p = top("p", "p", { ...scheduleFields(allDay("2026-11-19")), headerSortKey: `${"z".repeat(23)}y` });
      const f = on([p, at("a", allDay("2026-11-18")), series(`${WEEKLY};COUNT=1`)]);
      const before = rows(f);
      const items = [
        { id: "w", occurrence: "2026-11-16", schedule: allDay("2026-11-19") },
        { id: "a", schedule: allDay("2026-11-19") },
      ];
      expect(f.cmds.run("task.setSchedule", { items, session: "s" })).toBe("ran");
      expect(copies(f)).toEqual([]);
      expect(w(f)).toMatchObject({ startDate: "2026-11-19", rrule: "" });
      const key = (id: string) => f.engine.tasks.get(id)!.headerSortKey;
      const order = ["p", "w", "a"].map(key);
      expect(order.every((k) => k !== "" && k.length <= 24)).toBe(true);
      expect([...order].sort()).toEqual(order);
      expect(new Set(order).size).toBe(3);
      expect([...f.engine.tasks.keys()].sort()).toEqual(["a", "p", "w"]);
      oneStepUndone(f, before);
    });

    it("a bar that changes start day lands at the end of its new start group, in the same step (F3, ADR 0021)", () => {
      // Thursday 19 Nov holds two bars without keys; a, b (bars) and the occurrence's copy arrive there; c is a card.
      const f = on([at("p", allDay("2026-11-19")), at("q", allDay("2026-11-19")), at("a", allDay("2026-11-18")), at("b", allDay("2026-11-17")), at("c", timedOn("2026-11-18", 600, 660)), series()]);
      const before = rows(f);
      const items = [
        { id: "a", schedule: allDay("2026-11-19") },
        { id: "b", schedule: allDay("2026-11-19") },
        { id: "c", schedule: timedOn("2026-11-19", 600, 660) },
        { id: "w", occurrence: "2026-11-23", schedule: allDay("2026-11-19") },
      ];
      expect(f.cmds.run("task.setSchedule", { items, session: "s" })).toBe("ran");
      const key = (id: string) => f.engine.tasks.get(id)!.headerSortKey;
      const order = ["p", "q", "a", "b", copies(f)[0]!.id].map(key);
      expect(order.every((k) => k !== "")).toBe(true);
      expect([...order].sort()).toEqual(order);
      expect(new Set(order).size).toBe(order.length);
      expect(key("c")).toBe("");
      // One mutation per moved bar (its key rides on the schedule UPDATE).
      expect(f.engine.calls[0]!.filter((m) => m.id === "a")).toHaveLength(1);
      oneStepUndone(f, before);
    });
  });

  describe("subjects, keys and the single-only commands", () => {
    it("single-only commands are unavailable with a multi-set", () => {
      const f = on([top("a", "a"), top("b", "b")]);
      pick(f, sb("a"), sb("b"));
      for (const id of ["task.startRename", "task.indent", "task.outdent", "task.moveUp", "task.moveDown", "task.pickCover", "task.setRepeat", "task.skipOccurrence", "task.detachOccurrence"] as const) {
        expect(f.cmds.variants(id), id).toEqual([]);
      }
      expect(press(f, "Enter")).toBe(false);
      expect(press(f, " ", { code: "Space" })).toBe(false);
      expect(press(f, "ArrowUp", { altKey: true })).toBe(false);
      expect(f.ctx.ui.openEditor).not.toHaveBeenCalled();
      // The open editor is no fallback while a multi-set exists.
      f.ctx.ui.openEditor({ id: "a", mode: "compact" });
      expect(f.cmds.variants("task.startRename")).toEqual([]);
    });

    it("the attachment commands of the open editor (M5d A33) are unavailable with a multi-set", () => {
      const f = on([top("a", "a"), top("b", "b")]);
      f.ctx.ui.openEditor({ id: "a", mode: "compact" });
      expect(f.cmds.available("task.attachFile")).toBe(true);
      expect(f.cmds.available("task.recordVoice")).toBe(true);
      pick(f, sb("a"), sb("b"));
      expect(f.cmds.available("task.attachFile")).toBe(false);
      expect(f.cmds.available("task.recordVoice")).toBe(false);
      expect(f.cmds.run("task.attachFile")).toBe("unavailable");
      expect(f.ctx.ui.attach).not.toHaveBeenCalled();
      // One item left: offered again.
      f.ctx.ui.setSelection(sb("a"));
      expect(f.cmds.available("task.attachFile")).toBe(true);
    });

    it("keys and variants build {items} with ≥ 2 and {id} with one", () => {
      const f = on([top("a", "a"), top("b", "b"), series()]);
      pick(f, sb("a"), sb("b"));
      const ab = [{ id: "a" }, { id: "b" }];
      expect(f.cmds.variants("task.toggleDone")).toEqual([{ items: ab }]);
      expect(f.cmds.variants("task.delete")).toEqual([{ items: ab }]);
      expect(f.cmds.variants("task.toggleBacklog")).toEqual([{ items: ab }]);
      expect(f.cmds.variants("task.pickList")).toEqual([{ items: ab }]);
      // A set keeps each item's occurrence; the series-level commands read it as the series.
      pick(f, sb("a"), cal("w", "2026-11-23"));
      expect(f.cmds.variants("task.toggleBacklog")).toEqual([{ items: [{ id: "a" }, { id: "w", occurrence: "2026-11-23" }] }]);
      // One item: today's forms.
      f.ctx.ui.setSelection(cal("w", "2026-11-23"));
      expect(f.cmds.variants("task.toggleDone")).toEqual([{ id: "w", occurrence: "2026-11-23" }]);
      expect(f.cmds.variants("task.toggleBacklog")).toEqual([{ id: "w" }]);
      expect(f.cmds.title("task.delete", { id: "w", occurrence: "2026-11-23" })).toBe("Delete task");
      // A trashed member leaves {items} when one live item is left.
      const g = on([top("a", "a"), top("b", "b", { deletedAt: ts(2) })]);
      pick(g, sb("a"), sb("b"));
      expect(g.cmds.variants("task.toggleDone")).toEqual([{ id: "a" }]);
    });
  });

  describe("nav.extendNext / nav.extendPrev / selection.clear (multi-selection spec §4.2, R12)", () => {
    const keys = (f: Fakes, k: string, over: Partial<KeyEventLike> = {}) => {
      const preventDefault = vi.fn();
      const handled = f.cmds.handleKey({ key: k, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, target: null, preventDefault, ...over });
      return { handled, prevented: preventDefault.mock.calls.length > 0 };
    };

    it("shift+j calls stepSelection(1, true); j calls stepSelection(1) (no extend)", () => {
      const f = on([top("a", "a"), top("b", "b")]);
      expect(f.cmds.title("nav.extendNext")).toBe("Add the next task to the selection");
      expect(f.cmds.title("nav.extendPrev")).toBe("Add the previous task to the selection");
      expect(keys(f, "J", { shiftKey: true }).handled).toBe(true);
      expect(f.ctx.ui.stepSelection).toHaveBeenLastCalledWith(1, true);
      expect(keys(f, "K", { shiftKey: true }).handled).toBe(true);
      expect(f.ctx.ui.stepSelection).toHaveBeenLastCalledWith(-1, true);
      // A held key repeats it, like j / k.
      expect(keys(f, "J", { shiftKey: true, repeat: true }).handled).toBe(true);
      expect(f.ctx.ui.stepSelection).toHaveBeenCalledTimes(3);
      expect(keys(f, "j").handled).toBe(true);
      expect(f.ctx.ui.stepSelection).toHaveBeenLastCalledWith(1);
      expect(f.ctx.ui.stepSelection.mock.lastCall).toHaveLength(1);
      expect(f.engine.calls).toHaveLength(0);
      expect(f.cmds.canUndo).toBe(false);
      f.ctx.ui.route.mockReturnValue({ name: "settings" });
      expect(f.cmds.available("nav.extendNext")).toBe(false);
      expect(f.cmds.available("nav.extendPrev")).toBe(false);
    });

    it("a compact editor closes on shift+j instead of following (opening it for the stepped task would collapse the set); j still follows", () => {
      const f = on([top("a", "a"), top("b", "b")]);
      f.ctx.ui.openEditor({ id: "a", mode: "compact" });
      f.ctx.ui.openEditor.mockClear();
      f.ctx.ui.stepSelection.mockReturnValue("b");
      keys(f, "J", { shiftKey: true });
      expect(f.ctx.ui.closeEditor).toHaveBeenCalledOnce();
      expect(f.ctx.ui.openEditor).not.toHaveBeenCalled();
      expect(f.ctx.ui.editor()).toBeNull();
      // Nothing moved: the editor stays; a full editor is left alone; j re-targets as before.
      f.ctx.ui.openEditor({ id: "a", mode: "compact" });
      f.ctx.ui.stepSelection.mockReturnValue(undefined);
      keys(f, "K", { shiftKey: true });
      expect(f.ctx.ui.closeEditor).toHaveBeenCalledOnce();
      f.ctx.ui.stepSelection.mockReturnValue("b");
      keys(f, "j");
      expect(f.ctx.ui.openEditor).toHaveBeenLastCalledWith({ id: "b", mode: "compact", focus: false });
      f.ctx.ui.openEditor({ id: "a", mode: "full" });
      keys(f, "J", { shiftKey: true });
      expect(f.ctx.ui.closeEditor).toHaveBeenCalledOnce();
    });

    it("selection.clear: available with a multi-set and nothing open; unavailable with one unmarked item, with the editor open, with the cheat sheet open; available with the palette open", () => {
      const f = on([top("a", "a"), top("b", "b")]);
      expect(f.cmds.title("selection.clear")).toBe("Clear selection");
      expect(f.cmds.available("selection.clear")).toBe(false);
      f.ctx.ui.setSelection(sb("a"));
      expect(f.cmds.available("selection.clear")).toBe(false);
      pick(f, sb("a"), sb("b"));
      expect(f.cmds.available("selection.clear")).toBe(true);
      f.ctx.ui.openEditor({ id: "b", mode: "compact" });
      expect(f.cmds.available("selection.clear")).toBe(false);
      f.ctx.ui.closeEditor();
      expect(f.cmds.available("selection.clear")).toBe(true);
      // The palette is open while its rows are taken: it stays available there (⌘K lists it); the cheat sheet hides it.
      f.ctx.ui.showOverlay("palette");
      expect(f.cmds.available("selection.clear")).toBe(true);
      f.ctx.ui.showOverlay("shortcuts");
      expect(f.cmds.available("selection.clear")).toBe(false);
      f.ctx.ui.showOverlay(null);
      expect(f.cmds.run("selection.clear")).toBe("ran");
      expect(f.ctx.ui.clearSelection).toHaveBeenCalledOnce();
      expect(f.ctx.ui.selection()).toBeNull();
      expect(f.engine.calls).toHaveLength(0);
      expect(f.cmds.canUndo).toBe(false);
    });

    it("selection.clear: available with a list set (not with the editor or the cheat sheet open); runs clearSelection", () => {
      const f = on([top("a", "a")]);
      expect(f.cmds.available("selection.clear")).toBe(false);
      f.ctx.ui.selectLists(["l1"]);
      expect(f.cmds.available("selection.clear")).toBe(true);
      f.ctx.ui.openEditor({ id: "a", mode: "compact" });
      expect(f.cmds.available("selection.clear")).toBe(false);
      f.ctx.ui.closeEditor();
      f.ctx.ui.showOverlay("shortcuts");
      expect(f.cmds.available("selection.clear")).toBe(false);
      f.ctx.ui.showOverlay(null);
      expect(keys(f, "Escape")).toEqual({ handled: true, prevented: true });
      expect(f.ctx.ui.clearSelection).toHaveBeenCalledOnce();
      expect(f.ctx.ui.listSelection()).toBeNull();
      expect(f.cmds.available("selection.clear")).toBe(false);
      expect(f.engine.calls).toHaveLength(0);
      expect(f.cmds.canUndo).toBe(false);
    });

    it("Escape through handleKey runs it and prevents the default only when available", () => {
      const f = on([top("a", "a"), top("b", "b")]);
      // Nothing to clear: the key falls through to the shell's own Esc handling.
      expect(keys(f, "Escape")).toEqual({ handled: false, prevented: false });
      f.ctx.ui.setSelection(sb("a"));
      expect(keys(f, "Escape")).toEqual({ handled: false, prevented: false });
      pick(f, sb("a"), sb("b"));
      f.ctx.ui.openEditor({ id: "b", mode: "compact" });
      expect(keys(f, "Escape")).toEqual({ handled: false, prevented: false });
      f.ctx.ui.closeEditor();
      expect(keys(f, "Escape")).toEqual({ handled: true, prevented: true });
      expect(f.ctx.ui.clearSelection).toHaveBeenCalledOnce();
      expect(f.ctx.ui.selection()).toBeNull();
    });

    it("a lone marked item (a selection gesture picked it: outlined as a set's member) is cleared like a set (owner bug 2026-11-22)", () => {
      const f = on([top("a", "a"), top("b", "b")]);
      f.ctx.ui.setSelection({ id: "a", surface: "calendar", marked: true });
      expect(f.cmds.available("selection.clear")).toBe(true);
      f.ctx.ui.openEditor({ id: "a", mode: "compact" });
      expect(f.cmds.available("selection.clear")).toBe(false);
      f.ctx.ui.closeEditor();
      f.ctx.ui.showOverlay("shortcuts");
      expect(f.cmds.available("selection.clear")).toBe(false);
      f.ctx.ui.showOverlay(null);
      expect(keys(f, "Escape")).toEqual({ handled: true, prevented: true });
      expect(f.ctx.ui.clearSelection).toHaveBeenCalledOnce();
      expect(f.ctx.ui.selection()).toBeNull();
      expect(f.engine.calls).toHaveLength(0);
      expect(f.cmds.canUndo).toBe(false);
    });

    it("Escape in a text field never clears the set", () => {
      const f = on([top("a", "a"), top("b", "b")]);
      pick(f, sb("a"), sb("b"));
      const input = { tagName: "INPUT", type: "text", closest: () => null, hasAttribute: () => false, value: "" };
      expect(keys(f, "Escape", { target: input as unknown as EventTarget })).toEqual({ handled: false, prevented: false });
      expect(f.ctx.ui.clearSelection).not.toHaveBeenCalled();
    });
  });
});

const END = Number.MAX_SAFE_INTEGER;
const liveTopIn = (f: Fakes, listId: string) => ids(f.engine.tasksIn(listId).filter((t) => !t.deletedAt && !t.parentTaskId));

describe("task.unscheduleTo (calendar-to-sidebar spec: a calendar task dropped on the sidebar)", () => {
  const day = (over: Partial<Task> = {}) => ({ scheduleKind: ScheduleKind.ALL_DAY, startDate: "2026-11-16", endDate: "2026-11-16", ...over });
  const toInbox = (index = 0) => ({ kind: "task-move" as const, listId: INBOX, parentTaskId: null, index });

  it("removes the date and moves the task in one step; one undo puts both back", () => {
    const f = setup({ lists: [cl("w", "a")], tasks: [top("t1", "a"), task("c", { listId: "w", sortKey: "a", status: T, reminders: reminders("d0m540"), ...day() })] });
    const a = { id: "c", to: toInbox(1) };
    expect(f.cmds.title("task.unscheduleTo", a)).toBe("Remove date and move");
    expect(f.cmds.run("task.unscheduleTo", a)).toBe("ran");
    expect(f.engine.calls).toHaveLength(1); // one step
    expect(f.engine.tasks.get("c")).toMatchObject({ scheduleKind: ScheduleKind.NONE, startDate: "", listId: INBOX });
    expect(f.engine.tasks.get("c")!.reminders).toEqual([]); // unscheduling clears the reminders (M5c)
    expect(taskIds(f, INBOX)).toEqual(["t1", "c"]);
    f.cmds.undo();
    expect(f.engine.tasks.get("c")).toMatchObject({ scheduleKind: ScheduleKind.ALL_DAY, startDate: "2026-11-16", listId: "w" });
    expect(f.engine.tasks.get("c")!.reminders).toEqual(reminders("d0m540"));
    expect(f.cmds.canUndo).toBe(false);
  });

  it("at the place it already is, only the date goes", () => {
    const f = setup({ tasks: [top("a", "a", day())] });
    expect(f.cmds.run("task.unscheduleTo", { id: "a", to: toInbox(0) })).toBe("ran");
    expect(f.engine.calls[0]!.map((m) => m.mask?.paths)).toEqual([["schedule_kind", "start_date", "end_date", "start_at", "end_at", "tz"]]);
    expect(f.engine.tasks.get("a")).toMatchObject({ scheduleKind: ScheduleKind.NONE, sortKey: "a" });
  });

  it("onto a priority or a tag group: the date goes and the priority or tag changes", () => {
    const f = setup({ tags: [tg(GWORK, "Work")], tasks: [top("a", "a", day()), top(TA, "b", day({ priority: 3 }))] });
    f.cmds.run("task.unscheduleTo", { id: "a", to: { kind: "task-priority", priority: 2 } });
    expect(f.engine.tasks.get("a")).toMatchObject({ scheduleKind: ScheduleKind.NONE, priority: 2 });
    f.cmds.run("task.unscheduleTo", { id: TA, to: { kind: "task-retag", from: null, to: GWORK } });
    expect(f.engine.tasks.get(TA)).toMatchObject({ scheduleKind: ScheduleKind.NONE, priority: 3 });
    expect(tagIdsOf(f, TA)).toEqual([GWORK]);
    // Its own priority: only the date.
    const g = setup({ tasks: [top("c", "a", day({ priority: 1 }))] });
    g.cmds.run("task.unscheduleTo", { id: "c", to: { kind: "task-priority", priority: 1 } });
    expect(g.engine.calls[0]).toHaveLength(1);
  });

  it("is unavailable for a repeating, unscheduled, trashed or missing task and a refused move", () => {
    const f = setup({
      tasks: [
        top("ok", "a", day()),
        repeating("r", "FREQ=DAILY", "2026-11-16", { listId: INBOX, sortKey: "b" }),
        top("none", "c"),
        top("dead", "d", day({ deletedAt: ts(5) })),
        task("child", { listId: INBOX, parentTaskId: "ok", sortKey: "a", status: T }),
      ],
    });
    expect(f.cmds.available("task.unscheduleTo", { id: "ok", to: toInbox() })).toBe(true);
    expect(f.cmds.available("task.unscheduleTo", { id: "r", to: toInbox() })).toBe(false);
    expect(f.cmds.available("task.unscheduleTo", { id: "none", to: toInbox() })).toBe(false);
    expect(f.cmds.available("task.unscheduleTo", { id: "dead", to: toInbox() })).toBe(false);
    expect(f.cmds.available("task.unscheduleTo", { id: "nope", to: toInbox() })).toBe(false);
    expect(f.cmds.available("task.unscheduleTo", { id: "ok", to: { kind: "task-move", listId: INBOX, parentTaskId: "child", index: 0 } })).toBe(false); // into its own child
    expect(f.cmds.available("task.unscheduleTo", { id: "ok", to: { kind: "task-move", listId: INBOX, parentTaskId: null, index: -1 } })).toBe(false);
    expect(f.cmds.run("task.unscheduleTo", { id: "r", to: toInbox() })).toBe("unavailable");
    expect(f.engine.calls).toHaveLength(0);
  });
});

describe("task.unlinkGoalTo (owner 2026-12-14: a goal's step dragged onto the sidebar)", () => {
  const toInbox = (index = 0) => ({ kind: "task-move" as const, listId: INBOX, parentTaskId: null, index });

  it("unlinks the goal and moves the task in one step; one undo puts both back", () => {
    const f = setup({ lists: [cl("w", "a")], tasks: [top("t1", "a"), task("c", { listId: "w", sortKey: "a", status: T, goalId: "g1" })] });
    const a = { id: "c", to: toInbox(1) };
    expect(f.cmds.title("task.unlinkGoalTo", a)).toBe("Remove from goal and move");
    expect(f.cmds.run("task.unlinkGoalTo", a)).toBe("ran");
    expect(f.engine.calls).toHaveLength(1);
    expect(f.engine.tasks.get("c")).toMatchObject({ goalId: "", listId: INBOX });
    expect(taskIds(f, INBOX)).toEqual(["t1", "c"]);
    f.cmds.undo();
    expect(f.engine.tasks.get("c")).toMatchObject({ goalId: "g1", listId: "w" });
    expect(f.cmds.canUndo).toBe(false);
  });

  it("at the place it already is, only the link goes", () => {
    const f = setup({ tasks: [top("a", "a", { goalId: "g1" })] });
    expect(f.cmds.run("task.unlinkGoalTo", { id: "a", to: toInbox(0) })).toBe("ran");
    expect(f.engine.calls[0]!.map((m) => m.mask?.paths)).toEqual([["goal_id"]]);
    expect(f.engine.tasks.get("a")).toMatchObject({ goalId: "", sortKey: "a" });
    // An ordered step leaves its steps' order key with the goal (ADR 0069); undo brings it back.
    const k = setup({ tasks: [top("b", "a", { goalId: "g1", goalSortKey: "a3" })] });
    k.cmds.run("task.unlinkGoalTo", { id: "b", to: toInbox(0) });
    expect(k.engine.calls[0]!.map((m) => m.mask?.paths)).toEqual([["goal_id", "goal_sort_key"]]);
    k.cmds.undo();
    expect(k.engine.tasks.get("b")).toMatchObject({ goalId: "g1", goalSortKey: "a3" });
  });

  it("onto a priority or a tag group: the link goes and the priority or tag changes", () => {
    const f = setup({ tags: [tg(GWORK, "Work")], tasks: [top("a", "a", { goalId: "g1" }), top(TA, "b", { goalId: "g1", priority: 3 })] });
    f.cmds.run("task.unlinkGoalTo", { id: "a", to: { kind: "task-priority", priority: 2 } });
    expect(f.engine.tasks.get("a")).toMatchObject({ goalId: "", priority: 2 });
    f.cmds.run("task.unlinkGoalTo", { id: TA, to: { kind: "task-retag", from: null, to: GWORK } });
    expect(f.engine.tasks.get(TA)).toMatchObject({ goalId: "", priority: 3 });
    expect(tagIdsOf(f, TA)).toEqual([GWORK]);
  });

  it("is unavailable for a task with no goal, a trashed or missing one and a refused move", () => {
    const f = setup({
      tasks: [
        top("ok", "a", { goalId: "g1" }),
        top("free", "b"),
        top("dead", "c", { goalId: "g1", deletedAt: ts(5) }),
        task("child", { listId: INBOX, parentTaskId: "ok", sortKey: "a", status: T }),
      ],
    });
    expect(f.cmds.available("task.unlinkGoalTo", { id: "ok", to: toInbox() })).toBe(true);
    expect(f.cmds.available("task.unlinkGoalTo", { id: "free", to: toInbox() })).toBe(false);
    expect(f.cmds.available("task.unlinkGoalTo", { id: "dead", to: toInbox() })).toBe(false);
    expect(f.cmds.available("task.unlinkGoalTo", { id: "nope", to: toInbox() })).toBe(false);
    expect(f.cmds.available("task.unlinkGoalTo", { id: "ok", to: { kind: "task-move", listId: INBOX, parentTaskId: "child", index: 0 } })).toBe(false);
    expect(f.cmds.run("task.unlinkGoalTo", { id: "free", to: toInbox() })).toBe("unavailable");
    expect(f.engine.calls).toHaveLength(0);
  });
});

describe("task.duplicate (spec 2026-11-19 §5, ADR 0025)", () => {
  // Monday 16 Nov 2026, noon UTC: 23 and 30 Nov are virtual occurrences of `series()`.
  const NOW = new Date("2026-11-16T12:00:00Z");
  const WEEKLY = "FREQ=WEEKLY;BYDAY=MO";
  const on = (tasks: Task[], o: { tags?: Tag[]; taskTags?: TaskTag[]; settings?: UserSettings[] } = {}) => setup({ tasks, now: NOW, ...o });
  const series = (over: Partial<Task> = {}) => repeating("w", WEEKLY, "2026-11-16", { listId: INBOX, sortKey: "m", title: "Stand-up", ...over });
  /** `mod+d` (the fixture's runner is not Apple's: Ctrl). */
  const press = (f: Fakes) => f.cmds.handleKey({ key: "d", code: "KeyD", metaKey: false, ctrlKey: true, shiftKey: false, altKey: false, target: null, preventDefault: () => {} });
  /** Lets an asynchronous run (the copy step behind a lazy chunk, O1 = B) land. */
  const settle = () => new Promise((r) => setTimeout(r, 0));
  /** Runs the command and waits for its step; "ran" or "unavailable". */
  const dup = async (f: Fakes, a: CommandArgs["task.duplicate"]) => {
    const r = f.cmds.run("task.duplicate", a);
    if (typeof r === "string") return r;
    return (await r).ok ? "ran" : "unavailable";
  };
  const sb = (id: string): SelectionItem => ({ id, surface: "sidebar", key: `t:${id}` });
  const cal = (id: string, occurrence?: string): SelectionItem => ({ id, surface: "calendar", ...(occurrence ? { occurrence } : {}) });
  const pick = (f: Fakes, ...items: SelectionItem[]) => f.ctx.ui.setSelection({ ...items.at(-1)!, items });
  const undoNotice = (message: string) => ({ message, action: { label: "Undo", command: "app.undo" } });
  const rows = (f: Fakes) => [...f.engine.tasks.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
  const links = (f: Fakes) => [...f.engine.taskTags.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
  /** The tasks the runs created (not in `before`), in list order. */
  const created = (f: Fakes, before: readonly Task[]) => {
    const old = new Set(before.map((t) => t.id));
    return [...f.engine.tasks.values()].filter((t) => !old.has(t.id) && !t.deletedAt).sort((a, b) => (a.sortKey < b.sortKey ? -1 : a.sortKey > b.sortKey ? 1 : a.id < b.id ? -1 : 1));
  };
  /** One step was applied; its undo restores every row and link and leaves nothing to undo. */
  const oneStepUndone = (f: Fakes, before: Task[], beforeLinks = links(f)) => {
    expect(f.engine.calls).toHaveLength(1);
    f.cmds.undo();
    expect(rows(f)).toEqual(before);
    expect(links(f)).toEqual(beforeLinks);
    expect(f.cmds.canUndo).toBe(false);
  };
  const day = (d: string) => ({ scheduleKind: ScheduleKind.ALL_DAY, startDate: d, endDate: d });

  // The copy step is a lazy chunk preloaded at idle (O1 = B): here it has landed, as after the preload.
  beforeAll(() => loadDuplicate());

  it('mod+d with a selected task creates one copy right after it with the same fields; title "Duplicate"', async () => {
    const att = "0190a000-0000-7000-8000-000000000001";
    const a = top("a", "a", { title: "Alpha", descriptionMd: `See ![shot](att:${att}?w=33)`, priority: 2, reminders: reminders("d0m540"), ...day("2026-11-18") });
    const f = on([a, top("b", "c")]);
    f.ctx.ui.setSelection(sb("a"));
    expect(f.cmds.title("task.duplicate", { id: "a" })).toBe("Duplicate");
    expect(f.cmds.keyFor("task.duplicate", { id: "a" })).toBe("mod+d");
    const before = rows(f);
    expect(press(f)).toBe(true);
    await settle();
    const [copy] = created(f, before);
    expect(created(f, before)).toHaveLength(1);
    expect(copy).toMatchObject({
      listId: INBOX,
      parentTaskId: "",
      title: "Alpha",
      descriptionMd: `See ![shot](att:${att}?w=33)`,
      priority: 2,
      status: T,
      scheduleKind: ScheduleKind.ALL_DAY,
      startDate: "2026-11-18",
      endDate: "2026-11-18",
      reminders: reminders("d0m540"),
      rrule: "",
    });
    expect(taskIds(f, INBOX)).toEqual(["a", copy!.id, "b"]);
    expect(f.engine.tasks.get("a")).toEqual(before.find((t) => t.id === "a"));
  });

  it("the copy's subtree, tags and cover are created in the same step; one ⌘Z removes every created row", async () => {
    const f = on(
      [covered(TA, { listId: INBOX, sortKey: "a", status: T }), sub("c1", TA, "a"), sub("c2", TA, "b", { status: DONE }), sub("c11", "c1", "a"), sub("gone", TA, "c", { deletedAt: ts(5) })],
      { tags: [tg(G1, "One"), tg(G2, "Two")], taskTags: [taskTag(TA, G1), taskTag(TA, G2)] },
    );
    const before = rows(f);
    const beforeLinks = links(f);
    expect(await dup(f, { id: TA })).toBe("ran");
    const made = created(f, before);
    expect(made).toHaveLength(4);
    const root = made.find((t) => t.parentTaskId === "")!;
    expect(root).toMatchObject({ title: TA, cover: covered(TA).cover });
    expect(tagIdsOf(f, root.id)).toEqual([G1, G2]);
    const kids = childIds(f, root.id);
    expect(kids.map((id) => f.engine.tasks.get(id)!.title)).toEqual(["c1", "c2"]);
    // Done copies as to-do; a trashed subtask is not copied.
    expect(kids.map((id) => f.engine.tasks.get(id)!.status)).toEqual([T, T]);
    expect(childIds(f, kids[0]!).map((id) => f.engine.tasks.get(id)!.title)).toEqual(["c11"]);
    oneStepUndone(f, before, beforeLinks);
  });

  it("a done task copies to-do; its done parent chain reopens in the step", async () => {
    const f = on([top("p", "a", { status: DONE }), sub("c", "p", "a", { status: DONE })]);
    const before = rows(f);
    expect(await dup(f, { id: "c" })).toBe("ran");
    const [copy] = created(f, before);
    expect(copy).toMatchObject({ parentTaskId: "p", status: T });
    expect(f.engine.tasks.get("p")!.status).toBe(T);
    expect(f.engine.tasks.get("c")!.status).toBe(DONE);
    expect(childIds(f, "p")).toEqual(["c", copy!.id]);
    oneStepUndone(f, before);
  });

  it("a virtual occurrence copies as a one-off at that occurrence's schedule; the series' rule, exdates and schedule are unchanged", async () => {
    const f = on([series()]);
    const before = rows(f);
    expect(await dup(f, { id: "w", occurrence: "2026-11-23" })).toBe("ran");
    const [copy] = created(f, before);
    expect(copy).toMatchObject({ title: "Stand-up", startDate: "2026-11-23", endDate: "2026-11-23", rrule: "", exdates: [], status: T });
    expect(f.engine.tasks.get("w")).toEqual(before.find((t) => t.id === "w"));
    oneStepUndone(f, before);
  });

  it("a series row copies at the series' schedule without a rule", async () => {
    const f = on([series()]);
    f.ctx.ui.setSelection(sb("w"));
    const before = rows(f);
    expect(press(f)).toBe(true);
    await settle();
    expect(created(f, before)).toMatchObject([{ startDate: "2026-11-16", rrule: "", status: T }]);
    expect(f.engine.tasks.get("w")).toEqual(before.find((t) => t.id === "w"));
  });

  it('a set of A, B (siblings) gives A, A′, B, B′; title "Duplicate 2 tasks"; notice "2 tasks duplicated" with Undo', async () => {
    const f = on([top("a", "a", { title: "A" }), top("b", "b", { title: "B" })]);
    pick(f, sb("a"), sb("b"));
    expect(f.cmds.title("task.duplicate", { items: [{ id: "a" }, { id: "b" }] })).toBe("Duplicate 2 tasks");
    const before = rows(f);
    expect(press(f)).toBe(true);
    await settle();
    expect(taskIds(f, INBOX).map((id) => f.engine.tasks.get(id)!.title)).toEqual(["A", "A", "B", "B"]);
    expect(taskIds(f, INBOX).filter((id) => id === "a" || id === "b")).toEqual(["a", "b"]);
    expect(taskIds(f, INBOX)[0]).toBe("a");
    expect(f.ctx.ui.notify).toHaveBeenLastCalledWith(undoNotice("2 tasks duplicated"));
    oneStepUndone(f, before);
  });

  it("two occurrences of one series give two copies after the series in date order", async () => {
    const f = on([series(), top("z", "z")]);
    pick(f, cal("w", "2026-11-30"), cal("w", "2026-11-23"));
    const before = rows(f);
    expect(press(f)).toBe(true);
    await settle();
    const order = taskIds(f, INBOX);
    expect(order[0]).toBe("w");
    expect(order.at(-1)).toBe("z");
    expect(order.slice(1, 3).map((id) => f.engine.tasks.get(id)!.startDate)).toEqual(["2026-11-23", "2026-11-30"]);
    expect(f.engine.tasks.get("w")).toEqual(before.find((t) => t.id === "w"));
    oneStepUndone(f, before);
  });

  it("a selected subtask under a selected parent is copied once, with its parent", async () => {
    const f = on([top("p", "a"), sub("c", "p", "a")]);
    pick(f, sb("c"), sb("p"));
    const before = rows(f);
    expect(press(f)).toBe(true);
    await settle();
    expect(created(f, before)).toHaveLength(2);
    expect(childIds(f, "p")).toEqual(["c"]);
    expect(f.ctx.ui.notify).toHaveBeenLastCalledWith(undoNotice("1 task duplicated"));
  });

  it("the selection follows: a single selection to the copy, a set to the copies, a selected subtask to its copy", async () => {
    const one = on([top("a", "a"), top("b", "b")]);
    one.ctx.ui.setSelection(sb("a"));
    let before = rows(one);
    press(one);
    await settle();
    expect(one.ctx.ui.selection()).toMatchObject({ id: created(one, before)[0]!.id, surface: "sidebar" });

    const set = on([top("a", "a"), top("b", "b")]);
    pick(set, sb("a"), sb("b"));
    before = rows(set);
    press(set);
    await settle();
    const [a2, b2] = [childOf(set, "a"), childOf(set, "b")];
    expect(set.ctx.ui.follow).toHaveBeenCalledTimes(1);
    expect(set.ctx.ui.selection()!.items.map((i) => i.id)).toEqual([a2, b2]);
    expect(set.ctx.ui.selection()!.id).toBe(b2);

    const tree = on([top("p", "a"), sub("c", "p", "a")]);
    pick(tree, sb("p"), sb("c"));
    before = rows(tree);
    press(tree);
    await settle();
    const p2 = created(tree, before).find((t) => t.parentTaskId === "")!.id;
    const c2 = childIds(tree, p2)[0]!;
    expect(tree.ctx.ui.selection()!.items.map((i) => i.id)).toEqual([p2, c2]);

    /** The copy right after `id` among its siblings. */
    function childOf(f: Fakes, id: string) {
      const order = taskIds(f, INBOX);
      return order[order.indexOf(id) + 1]!;
    }
  });

  it("an editor open on the original moves to the copy (same mode, focus false)", async () => {
    const f = on([top("a", "a"), top("b", "b")]);
    f.ctx.ui.openEditor({ id: "a", mode: "full" });
    const before = rows(f);
    expect(press(f)).toBe(true); // the open editor's task is the subject
    await settle();
    const [copy] = created(f, before);
    expect(f.ctx.ui.openEditor).toHaveBeenLastCalledWith({ id: copy!.id, mode: "full", focus: false });
    // An editor on another task stays where it is.
    f.ctx.ui.openEditor.mockClear();
    expect(await dup(f, { id: "b" })).toBe("ran");
    expect(f.ctx.ui.openEditor).not.toHaveBeenCalled();
  });

  it('notice "Task duplicated" with Undo', async () => {
    const f = on([top("a", "a")]);
    expect(await dup(f, { id: "a" })).toBe("ran");
    expect(f.ctx.ui.notify).toHaveBeenCalledExactlyOnceWith(undoNotice("Task duplicated"));
    f.cmds.undo();
    expect(taskIds(f, INBOX)).toEqual(["a"]);
  });

  it("unavailable for a trashed task and a stale occurrence; mod+d is then not handled", async () => {
    const f = on([top("dead", "a", { deletedAt: ts(5) }), series()]);
    expect(f.cmds.available("task.duplicate", { id: "dead" })).toBe(false);
    expect(f.cmds.available("task.duplicate", { id: "nope" })).toBe(false);
    expect(f.cmds.available("task.duplicate", { id: "w", occurrence: "2026-11-24" })).toBe(false); // not a Monday
    expect(f.cmds.available("task.duplicate", { items: [{ id: "dead" }, { id: "w", occurrence: "2026-11-24" }] })).toBe(false);
    expect(await dup(f, { id: "dead" })).toBe("unavailable");
    expect(press(f)).toBe(false); // nothing selected: the browser keeps its ⌘D
    f.ctx.ui.setSelection(sb("dead"));
    expect(press(f)).toBe(false);
    await settle();
    expect(f.engine.calls).toHaveLength(0);
  });

  it("a rebalance when the original and its next sibling share a key", async () => {
    const f = on([top("a", "m"), top("b", "m"), top("c", "n")]);
    const before = rows(f);
    expect(await dup(f, { id: "a" })).toBe("ran");
    const [copy] = created(f, before);
    expect(taskIds(f, INBOX)).toEqual(["a", copy!.id, "b", "c"]);
    expect(f.engine.calls[0]!.some((m) => m.op === Op.UPDATE && m.mask?.paths.includes("sort_key"))).toBe(true);
    oneStepUndone(f, before);
  });

  it("a set over one list keeps every copy right after its original, also when a rebalance drops the spliced siblings mid-set", async () => {
    // Items run in the given order: e reads the list and caches it, c splices into the cache, a (sharing its key with b)
    // rebalances: the cache is dropped and the list read afresh, which already holds e′ and c′.
    const f = on([top("a", "m"), top("b", "m"), top("c", "n"), top("d", "o"), top("e", "p")]);
    pick(f, sb("e"), sb("c"), sb("a"));
    const before = rows(f);
    expect(await dup(f, { items: [{ id: "e" }, { id: "c" }, { id: "a" }] })).toBe("ran");
    const order = taskIds(f, INBOX);
    const made = created(f, before);
    const title = (id: string) => f.engine.tasks.get(id)!.title;
    expect(order.map((id) => (made.some((t) => t.id === id) ? `${title(id)}′` : id))).toEqual(["a", "a′", "b", "c", "c′", "d", "e", "e′"]);
    const keys = order.map((id) => f.engine.tasks.get(id)!.sortKey);
    expect(keys.every((k, i) => i === 0 || keys[i - 1]! < k)).toBe(true); // distinct and in order: the rebalance made room
    expect(f.engine.calls[0]!.some((m) => m.op === Op.UPDATE && m.mask?.paths.includes("sort_key"))).toBe(true);
    oneStepUndone(f, before);
  });

  describe("the copy step's lazy chunk (O1 = B; pre-flight F1, F3, F4)", () => {
    afterEach(() => {
      vi.doUnmock("../duplicate-step");
      vi.resetModules();
    });

    /** The real definitions and runner of a fresh module graph, whose copy step comes from `factory`. */
    async function freshSetup(factory: () => Promise<unknown>) {
      vi.resetModules();
      vi.doMock("../duplicate-step", factory as () => Promise<object>);
      const [{ commandDefs: defs }, { createCommands: create }, { createRegistry: registry }] = await Promise.all([import("."), import("../runner.svelte"), import("../registry")]);
      const engine = fakeEngine({ lists: [list(INBOX, { kind: ListKind.INBOX, sortKey: "A" })], tasks: [top("a", "a")] });
      const ctx = fakeContext(engine, { inboxId: () => INBOX, now: () => NOW });
      return { engine, ctx, cmds: create(ctx, registry(defs), { apple: false }) };
    }
    const actual = () => vi.importActual("../duplicate-step");

    it("task.duplicate before the chunk landed copies once it lands (one history entry)", async () => {
      let release!: () => void;
      const gate = new Promise<void>((r) => (release = r));
      const f = await freshSetup(async () => (await gate, actual()));
      // Its title, `when` and key need no chunk.
      expect(f.cmds.available("task.duplicate", { id: "a" })).toBe(true);
      expect(f.cmds.title("task.duplicate", { id: "a" })).toBe("Duplicate");
      expect(f.cmds.available("task.copy", { id: "a" })).toBe(false);
      const r = f.cmds.run("task.duplicate", { id: "a" });
      await settle();
      expect(f.engine.calls).toHaveLength(0);
      release();
      expect(await r).toEqual({ ok: true });
      expect(f.engine.calls).toHaveLength(1);
      expect(f.engine.tasksIn(INBOX).filter((t) => !t.deletedAt)).toHaveLength(2);
      f.cmds.undo();
      expect(f.engine.tasksIn(INBOX).filter((t) => !t.deletedAt).map((t) => t.id)).toEqual(["a"]);
      expect(f.cmds.canUndo).toBe(false);
    });

    it("a failed chunk load writes nothing; the next run retries", async () => {
      let fail = true;
      const f = await freshSetup(async () => {
        if (fail) throw new Error("offline");
        return actual();
      });
      expect(await (f.cmds.run("task.duplicate", { id: "a" }) as Promise<unknown>)).toEqual({ ok: false, error: "cancelled" });
      expect(f.engine.calls).toHaveLength(0);
      expect(f.ctx.ui.notify).not.toHaveBeenCalled();
      fail = false;
      expect(await (f.cmds.run("task.duplicate", { id: "a" }) as Promise<unknown>)).toEqual({ ok: true });
      expect(f.engine.calls).toHaveLength(1);
    });

    it("a copy step that throws after the load resolves cancelled: no unhandled rejection, nothing written", async () => {
      const f = await freshSetup(async () => ({
        ...(await actual()),
        duplicateStep: () => {
          throw new Error("boom");
        },
      }));
      const r = f.cmds.run("task.duplicate", { id: "a" }) as Promise<unknown>;
      await expect(r).resolves.toEqual({ ok: false, error: "cancelled" });
      expect(f.engine.calls).toHaveLength(0);
      expect(f.cmds.canUndo).toBe(false);
    });
  });

  describe("task.duplicate drops (the drop form {items, to}, spec §4.1, §6; plan R4)", () => {
    const zone = deviceZone();
    const allDay = (d: string, end = d): Schedule => ({ kind: "allDay", start: d, end });
    /** A timed schedule from `d1` at `m1` minutes to `d2` at `m2` (a bar when it crosses a local midnight). */
    const timed = (d1: string, m1: number, d2 = d1, m2 = m1 + 60): Schedule => ({
      kind: "timed",
      startAt: atWallTime(parseIsoDate(d1), m1, zone),
      endAt: atWallTime(parseIsoDate(d2), m2, zone),
      tz: zone,
    });
    const at = (id: string, sortKey: string, s: Schedule, over: Partial<Task> = {}) => top(id, sortKey, { ...scheduleFields(s), ...over });
    const key = (f: Fakes, id: string) => f.engine.tasks.get(id)!.headerSortKey;
    const unchanged = (f: Fakes, before: readonly Task[], ...ids: string[]) => {
      for (const id of ids) expect(f.engine.tasks.get(id), id).toEqual(before.find((t) => t.id === id));
    };
    const calendar = { kind: "calendar" } as const;
    const moveTo = (index: number, parentTaskId: string | null = null) => ({ kind: "task-move", listId: INBOX, parentTaskId, index }) as const;

    describe("calendar", () => {
      it("one item with a schedule: the copy at it, placed after the original in its list", async () => {
        // Friday 20 Nov holds a keyed bar: a lone copy without a header place still keeps a's key (spec §4.2).
        const f = on([at("a", "a", allDay("2026-11-18"), { reminders: reminders("d0m540"), headerSortKey: "a5" }), top("b", "b"), at("x", "x", allDay("2026-11-20"), { headerSortKey: "z1" })]);
        const before = rows(f);
        expect(f.cmds.title("task.duplicate", { items: [{ id: "a", schedule: allDay("2026-11-20") }], to: calendar })).toBe("Duplicate");
        expect(await dup(f, { items: [{ id: "a", schedule: allDay("2026-11-20") }], to: calendar })).toBe("ran");
        const [copy] = created(f, before);
        expect(created(f, before)).toHaveLength(1);
        expect(copy).toMatchObject({ startDate: "2026-11-20", endDate: "2026-11-20", reminders: reminders("d0m540"), status: T, rrule: "", headerSortKey: "a5" });
        expect(taskIds(f, INBOX)).toEqual(["a", copy!.id, "b", "x"]);
        unchanged(f, before, "a", "b", "x");
        expect(f.ctx.ui.notify).not.toHaveBeenCalled();
        oneStepUndone(f, before);
      });

      it("a backlog task dropped at a slot: the copy is to-do, its backlog subtasks too", async () => {
        const BL = TaskStatus.BACKLOG;
        const f = on([top("a", "a", { status: BL }), sub("c", "a", "a", { status: BL })]);
        const before = rows(f);
        expect(await dup(f, { items: [{ id: "a", schedule: timed("2026-11-18", 600) }], to: calendar })).toBe("ran");
        const root = created(f, before).find((t) => t.parentTaskId === "")!;
        expect(root).toMatchObject({ status: T, scheduleKind: ScheduleKind.TIMED });
        expect(childIds(f, root.id).map((id) => f.engine.tasks.get(id)!.status)).toEqual([T]);
        unchanged(f, before, "a", "c");
        oneStepUndone(f, before);
      });

      it("a backlog subtask of a backlog parent is left out, as its move is refused (F11)", async () => {
        const BL = TaskStatus.BACKLOG;
        const f = on([top("p", "a", { status: BL }), sub("c", "p", "a", { status: BL }), top("z", "z")]);
        expect(f.cmds.available("task.duplicate", { items: [{ id: "c", schedule: allDay("2026-11-18") }], to: calendar })).toBe(false);
        const before = rows(f);
        const items = [
          { id: "c", schedule: allDay("2026-11-18") },
          { id: "z", schedule: allDay("2026-11-18") },
        ];
        expect(await dup(f, { items, to: calendar })).toBe("ran");
        expect(created(f, before)).toMatchObject([{ title: "z" }]);
        expect(f.ctx.ui.notify).toHaveBeenLastCalledWith(undoNotice("1 of 2 duplicated"));
      });

      it("a parent and its subtask both selected, dropped a day later: both copies a day later, one step, no notice (T3 I1)", async () => {
        const f = on([at("p", "a", allDay("2026-11-18")), sub("c", "p", "a", scheduleFields(timed("2026-11-18", 600))), top("z", "z")]);
        const before = rows(f);
        const items = [
          { id: "p", schedule: allDay("2026-11-19") },
          { id: "c", schedule: timed("2026-11-19", 600) },
        ];
        expect(await dup(f, { items, to: calendar })).toBe("ran");
        const made = created(f, before);
        expect(made).toHaveLength(2);
        const p2 = made.find((t) => t.parentTaskId === "")!;
        const [c2] = childIds(f, p2.id).map((id) => f.engine.tasks.get(id)!);
        expect(p2.startDate).toBe("2026-11-19");
        expect(sameSchedule(scheduleOf(c2!), timed("2026-11-19", 600))).toBe(true);
        expect(f.ctx.ui.notify).not.toHaveBeenCalled();
        unchanged(f, before, "p", "c");
        oneStepUndone(f, before);
      });

      it("a selected subtask refused (no valid date, F11) while its parent copies is copied with it, at its own schedule, and counts as copied", async () => {
        const BL = TaskStatus.BACKLOG;
        const f = on([
          at("p", "a", allDay("2026-11-18")),
          sub("c", "p", "a", scheduleFields(allDay("2026-11-18"))),
          top("q", "b", { status: BL }),
          sub("d", "q", "a", { status: BL }),
          top("z", "z"),
        ]);
        const before = rows(f);
        const items = [
          { id: "p", schedule: allDay("2026-11-19") },
          { id: "c" }, // no date given
          { id: "q", schedule: allDay("2026-11-19") },
          { id: "d", schedule: allDay("2026-11-19") }, // F11: under a backlog parent
          { id: "z", schedule: { kind: "none" } as Schedule }, // left out, no copy at all
        ];
        expect(await dup(f, { items, to: calendar })).toBe("ran");
        const made = created(f, before);
        expect(made).toHaveLength(4);
        const copyOf = (id: string) => taskIds(f, INBOX)[taskIds(f, INBOX).indexOf(id) + 1]!;
        // c′ under p′ keeps c's date; d′ under q′ (out of the backlog, A15) keeps d's: none.
        expect(f.engine.tasks.get(childIds(f, copyOf("p"))[0]!)).toMatchObject({ startDate: "2026-11-18" });
        expect(f.engine.tasks.get(childIds(f, copyOf("q"))[0]!)).toMatchObject({ status: T, scheduleKind: ScheduleKind.NONE });
        // Four of the five got a copy (c and d through their parents); only z did not.
        expect(f.ctx.ui.notify).toHaveBeenCalledExactlyOnceWith(undoNotice("4 of 5 duplicated"));
      });

      it("a header place writes the copy's key and the keys above it", async () => {
        // Wednesday 18 Nov holds three unkeyed bars, in id order: o, p, q. The copy of p goes right below p.
        const f = on([at("o", "o", allDay("2026-11-18")), at("p", "p", allDay("2026-11-18")), at("q", "q", allDay("2026-11-18"))]);
        const before = rows(f);
        const wed = epochDayOfIso("2026-11-18")!;
        expect(await dup(f, { items: [{ id: "p", schedule: allDay("2026-11-18") }], to: { kind: "calendar", header: { day: wed, after: "p" } } })).toBe("ran");
        const [copy] = created(f, before);
        const order = ["o", "p", copy!.id].map((id) => key(f, id));
        expect(order.every((k) => k !== "")).toBe(true);
        expect([...order].sort()).toEqual(order);
        expect(new Set(order).size).toBe(3);
        // Below the drop: still unkeyed (it sorts after every keyed bar).
        expect(key(f, "q")).toBe("");
        // One step: the copy's CREATE carries its key; the bars above take theirs as UPDATEs.
        const step = f.engine.calls[0]!;
        expect(step.filter((m) => m.op === Op.UPDATE).map((m) => [m.id, m.mask?.paths])).toEqual([
          ["o", ["header_sort_key"]],
          ["p", ["header_sort_key"]],
        ]);
        oneStepUndone(f, before);
      });

      it("three items at their offset schedules; a copy bar on another start day takes the end of that group (F3), one on its original's day keeps the original's key", async () => {
        // Two hours later: x (a bar from Tue 23:00) becomes a bar from Wed 01:00, another start day; c (a bar from
        // Wed 20:00) stays a bar starting Wednesday; k is a card. Wednesday's group holds c (keyed) and p (unkeyed).
        const f = on([
          at("c", "c", timed("2026-11-18", 20 * 60, "2026-11-19", 4 * 60), { headerSortKey: "c1" }),
          at("p", "p", allDay("2026-11-18")),
          at("x", "x", timed("2026-11-17", 23 * 60, "2026-11-19", 60), { headerSortKey: "x1" }),
          at("k", "k", timed("2026-11-18", 600)),
        ]);
        const before = rows(f);
        const items = [
          { id: "x", schedule: timed("2026-11-18", 60, "2026-11-19", 3 * 60) },
          { id: "c", schedule: timed("2026-11-18", 22 * 60, "2026-11-19", 6 * 60) },
          { id: "k", schedule: timed("2026-11-18", 720) },
        ];
        expect(f.cmds.title("task.duplicate", { items, to: calendar })).toBe("Duplicate 3 tasks");
        expect(await dup(f, { items, to: calendar })).toBe("ran");
        const copyOf = (id: string) => taskIds(f, INBOX)[taskIds(f, INBOX).indexOf(id) + 1]!;
        const [x2, c2, k2] = ["x", "c", "k"].map(copyOf);
        // x′ goes below every bar of Wednesday's group (p materialized after c's key, ADR 0021).
        expect(key(f, "c")).toBe("c1");
        expect(key(f, "p") > "c1").toBe(true);
        expect(key(f, x2!) > key(f, "p")).toBe(true);
        expect(key(f, c2!)).toBe("c1");
        expect(key(f, k2!)).toBe("");
        unchanged(f, before, "c", "x", "k");
        expect(f.ctx.ui.notify).not.toHaveBeenCalled();
        oneStepUndone(f, before);
      });

      it('skipped 2 with 3 copied: notice "3 of 5 duplicated"', async () => {
        const f = on([top("a", "a"), top("b", "b"), top("c", "c")]);
        const items = ["a", "b", "c"].map((id) => ({ id, schedule: allDay("2026-11-19") }));
        expect(await dup(f, { items, to: calendar, skipped: 2 })).toBe("ran");
        expect(f.ctx.ui.notify).toHaveBeenCalledExactlyOnceWith(undoNotice("3 of 5 duplicated"));
        expect(f.engine.calls).toHaveLength(1);
      });

      it("an invalid or none schedule leaves the item out", async () => {
        const f = on([top("a", "a"), top("b", "b"), top("c", "c"), top("d", "d")]);
        const items = [
          { id: "a", schedule: { kind: "none" } as Schedule },
          { id: "b", schedule: allDay("2026-11-20", "2026-11-19") }, // ends before it starts
          { id: "d" }, // no schedule
          { id: "c", schedule: allDay("2026-11-19") },
        ];
        expect(f.cmds.title("task.duplicate", { items, to: calendar })).toBe("Duplicate");
        const before = rows(f);
        expect(await dup(f, { items, to: calendar })).toBe("ran");
        expect(created(f, before)).toMatchObject([{ title: "c", startDate: "2026-11-19" }]);
        expect(f.ctx.ui.notify).toHaveBeenLastCalledWith(undoNotice("1 of 4 duplicated"));
        expect(f.cmds.available("task.duplicate", { items: items.slice(0, 3), to: calendar })).toBe(false);
      });
    });

    describe("task-move", () => {
      it("two items before the row at index 1 (originals counted) land consecutively in the given order with their subtrees", async () => {
        const f = on([top("a", "a"), sub("a1", "a", "a"), top("b", "b"), top("c", "c")]);
        const before = rows(f);
        expect(f.cmds.title("task.duplicate", { items: [{ id: "c" }, { id: "a" }], to: moveTo(1) })).toBe("Duplicate 2 tasks");
        expect(await dup(f, { items: [{ id: "c" }, { id: "a" }], to: moveTo(1) })).toBe("ran");
        const order = taskIds(f, INBOX).filter((id) => !f.engine.tasks.get(id)!.parentTaskId);
        expect(order.map((id) => f.engine.tasks.get(id)!.title)).toEqual(["a", "c", "a", "b", "c"]);
        expect(order.filter((id) => ["a", "b", "c"].includes(id))).toEqual(["a", "b", "c"]);
        expect(childIds(f, order[2]!).map((id) => f.engine.tasks.get(id)!.title)).toEqual(["a1"]);
        unchanged(f, before, "a", "a1", "b", "c");
        expect(f.ctx.ui.notify).not.toHaveBeenCalled();
        oneStepUndone(f, before);
        // Its own row's next index (F10): the copy lands right after its original.
        expect(await dup(f, { items: [{ id: "b" }], to: moveTo(2) })).toBe("ran");
        const tops = taskIds(f, INBOX).filter((id) => !f.engine.tasks.get(id)!.parentTaskId);
        expect(tops.indexOf("b") + 1).toBe(tops.findIndex((id) => !["a", "b", "c"].includes(id)));
      });

      it("inside a task: the copies become its last children", async () => {
        const f = on([top("p", "a", { status: DONE }), sub("x", "p", "a", { status: DONE }), sub("y", "p", "b", { status: DONE }), top("a", "b")]);
        const before = rows(f);
        expect(await dup(f, { items: [{ id: "a" }], to: moveTo(END_INDEX, "p") })).toBe("ran");
        const kids = childIds(f, "p");
        expect(kids.slice(0, 2)).toEqual(["x", "y"]);
        expect(f.engine.tasks.get(kids[2]!)).toMatchObject({ title: "a", status: T, parentTaskId: "p" });
        // An open copy under a done parent reopens it (spec §4.3), in the same step.
        expect(f.engine.tasks.get("p")!.status).toBe(T);
        unchanged(f, before, "a", "x", "y");
        oneStepUndone(f, before);
      });

      it("refused when an item would nest inside its own subtree or deeper than 10", () => {
        const chain = Array.from({ length: 10 }, (_, i) => (i === 0 ? top("d1", "d") : sub(`d${i + 1}`, `d${i}`, "a")));
        const f = on([top("p", "a"), sub("c", "p", "a"), top("a", "b"), ...chain]);
        expect(f.cmds.available("task.duplicate", { items: [{ id: "p" }], to: moveTo(0, "p") })).toBe(false);
        expect(f.cmds.available("task.duplicate", { items: [{ id: "p" }], to: moveTo(0, "c") })).toBe(false);
        expect(f.cmds.available("task.duplicate", { items: [{ id: "a" }, { id: "p" }], to: moveTo(0, "c") })).toBe(false);
        expect(f.cmds.available("task.duplicate", { items: [{ id: "a" }], to: moveTo(0, "d10") })).toBe(false);
        expect(f.cmds.available("task.duplicate", { items: [{ id: "a" }], to: moveTo(0, "d9") })).toBe(true);
        expect(f.cmds.available("task.duplicate", { items: [{ id: "a" }], to: moveTo(-1) })).toBe(false);
      });

      it("an occurrence stands for its series", async () => {
        const f = on([series(), top("z", "z")]);
        const before = rows(f);
        const items = [
          { id: "w", occurrence: "2026-11-23" },
          { id: "w", occurrence: "2026-11-30" },
        ];
        expect(f.cmds.title("task.duplicate", { items, to: moveTo(0) })).toBe("Duplicate");
        expect(await dup(f, { items, to: moveTo(0) })).toBe("ran");
        // The scheduled series is hidden in the sidebar: index 0 is z's row.
        const [copy] = created(f, before);
        expect(created(f, before)).toHaveLength(1);
        expect(copy).toMatchObject({ title: "Stand-up", startDate: "2026-11-16", rrule: "", exdates: [] });
        expect(taskIds(f, INBOX)).toEqual(["w", copy!.id, "z"]);
        unchanged(f, before, "w");
      });

      it("a calendar occurrence copied into a task becomes a subtask without a rule (the copy is checked, not the series; D16)", async () => {
        const f = on([series(), top("p", "p")]);
        const before = rows(f);
        // The series itself may go there too (a subtask repeats, ADR 0068); its copy has no rule.
        expect(f.cmds.available("task.move", { id: "w", listId: INBOX, parentId: "p", index: 0 })).toBe(true);
        expect(await dup(f, { items: [{ id: "w", occurrence: "2026-11-23" }], to: moveTo(END_INDEX, "p") })).toBe("ran");
        const [copy] = childIds(f, "p").map((id) => f.engine.tasks.get(id)!);
        expect(copy).toMatchObject({ title: "Stand-up", parentTaskId: "p", rrule: "", status: T });
        unchanged(f, before, "w", "p");
        oneStepUndone(f, before);
      });
    });

    it("task-priority: copies after their originals with the target priority", async () => {
      const f = on([top("a", "a", { priority: 1 }), top("b", "b")]);
      const before = rows(f);
      expect(await dup(f, { items: [{ id: "a" }, { id: "b" }], to: { kind: "task-priority", priority: 3 } })).toBe("ran");
      const order = taskIds(f, INBOX);
      expect(order.filter((id) => id === "a" || id === "b")).toEqual(["a", "b"]);
      expect(order.map((id) => [f.engine.tasks.get(id)!.title, f.engine.tasks.get(id)!.priority])).toEqual([
        ["a", 1],
        ["a", 3],
        ["b", 0],
        ["b", 3],
      ]);
      unchanged(f, before, "a", "b");
      oneStepUndone(f, before);
      expect(f.cmds.available("task.duplicate", { items: [{ id: "a" }], to: { kind: "task-priority", priority: 7 as never } })).toBe(false);
    });

    it("task-retag: the copy loses the item's from tag and gains the target; from null gains only; to null has no tags", async () => {
      const f = on([top(TA, "a")], { tags: [tg(G1, "One"), tg(G2, "Two"), tg(G3, "Three")], taskTags: [taskTag(TA, G1), taskTag(TA, G2)] });
      const before = rows(f);
      const beforeLinks = links(f);
      const copyTags = async (item: { from?: string | null }, to: { from: string | null; to: string | null }) => {
        const was = new Set(f.engine.tasks.keys());
        expect(await dup(f, { items: [{ id: TA, ...item }], to: { kind: "task-retag", ...to } })).toBe("ran");
        const copy = [...f.engine.tasks.keys()].find((id) => !was.has(id))!;
        expect(taskIds(f, INBOX).indexOf(copy)).toBe(taskIds(f, INBOX).indexOf(TA) + 1);
        return tagIdsOf(f, copy);
      };
      // The item's own row (G1) wins over the target's `from` (G2).
      expect(await copyTags({ from: G1 }, { from: G2, to: G3 })).toEqual([G2, G3].sort());
      oneStepUndone(f, before, beforeLinks);
      expect(await copyTags({}, { from: G2, to: G3 })).toEqual([G1, G3].sort());
      expect(await copyTags({ from: null }, { from: G1, to: G3 })).toEqual([G1, G2, G3].sort());
      expect(await copyTags({}, { from: G1, to: null })).toEqual([]);
      expect(tagIdsOf(f, TA)).toEqual([G1, G2].sort());
      expect(f.cmds.available("task.duplicate", { items: [{ id: TA }], to: { kind: "task-retag", from: null, to: GGONE } })).toBe(false);
    });

    it("unschedule: the copy has no date and no reminders at the target; allowed for a repeating original (the copy does not repeat), which keeps its rule and date", async () => {
      const f = on([at("a", "a", allDay("2026-11-18"), { reminders: reminders("d0m540") }), series(), top("z", "z")]);
      const before = rows(f);
      expect(await dup(f, { items: [{ id: "a" }], to: { ...moveTo(END_INDEX), unschedule: true } })).toBe("ran");
      const [copy] = created(f, before);
      expect(copy).toMatchObject({ scheduleKind: ScheduleKind.NONE, startDate: "", reminders: [], status: T });
      expect(taskIds(f, INBOX).at(-1)).toBe(copy!.id);
      oneStepUndone(f, before);
      expect(await dup(f, { items: [{ id: "w", occurrence: "2026-11-23" }], to: { kind: "task-priority", priority: 2, unschedule: true } })).toBe("ran");
      const [one] = created(f, before);
      expect(one).toMatchObject({ title: "Stand-up", scheduleKind: ScheduleKind.NONE, rrule: "", priority: 2 });
      expect(taskIds(f, INBOX)).toEqual(["a", "w", one!.id, "z"]);
      unchanged(f, before, "w", "a");
    });

    it("the selection follows to the copies after a drop; no notice for a full drop", async () => {
      const set = on([top("a", "a"), top("b", "b"), top("c", "c")]);
      pick(set, sb("a"), sb("b"));
      const before = rows(set);
      expect(await dup(set, { items: [{ id: "a" }, { id: "b" }], to: moveTo(END_INDEX) })).toBe("ran");
      const copies = created(set, before).map((t) => t.id);
      expect(set.ctx.ui.selection()!.items.map((i) => i.id)).toEqual(copies);
      expect(set.ctx.ui.notify).not.toHaveBeenCalled();

      const one = on([top("a", "a")]);
      one.ctx.ui.setSelection(cal("a"));
      one.ctx.ui.openEditor({ id: "a", mode: "compact" });
      one.ctx.ui.openEditor.mockClear();
      const was = rows(one);
      expect(await dup(one, { items: [{ id: "a", schedule: allDay("2026-11-19") }], to: calendar })).toBe("ran");
      expect(one.ctx.ui.selection()).toMatchObject({ id: created(one, was)[0]!.id });
      expect(one.ctx.ui.notify).not.toHaveBeenCalled();
      // A drop never re-targets the editor (the plain single form does).
      expect(one.ctx.ui.openEditor).not.toHaveBeenCalled();
    });
  });
});

describe("Notes: convert and the commands a note does not take (notes spec §5.1, §5.3)", () => {
  // Convert's step is a lazy chunk (`convert-chunk.ts`): loaded, a conversion is the synchronous data step.
  beforeAll(() => loadConvert());
  const NOW = new Date("2026-11-16T12:00:00Z");
  const NOTE = TaskStatus.NOTE;
  const BL = TaskStatus.BACKLOG;
  const allDay = { scheduleKind: ScheduleKind.ALL_DAY, startDate: "2026-11-16", endDate: "2026-11-16" };
  const nt = (id: string, sortKey: string, over: Partial<Task> = {}) => top(id, sortKey, { status: NOTE, ...over });
  const on = (tasks: Task[]) => setup({ tasks, now: NOW });
  const get = (f: Fakes, id: string) => f.engine.tasks.get(id)!;
  const statusOf = (f: Fakes, id: string) => get(f, id).status;
  const undoNotice = (message: string) => ({ message, action: { label: "Undo", command: "app.undo" } });
  const undoDepth = (f: Fakes) => {
    let n = 0;
    while (f.cmds.canUndo) {
      f.cmds.undo();
      n++;
    }
    return n;
  };
  const press = (f: Fakes, k: string, over: Partial<KeyEventLike> = {}) =>
    f.cmds.handleKey({ key: k, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, target: null, preventDefault: () => {}, ...over });
  const select = (f: Fakes, id: string) => f.ctx.ui.setSelection({ id, surface: "sidebar", key: `t:${id}` });
  const pick = (f: Fakes, ...ids: string[]) =>
    f.ctx.ui.setSelection({ id: ids[0]!, surface: "sidebar", key: `t:${ids[0]}`, items: ids.map((id) => ({ id, surface: "sidebar" as const, key: `t:${id}` })) });

  it("registers task.toNote and task.toTask after task.toggleBacklog, titled, with keywords and no key", () => {
    const f = setup();
    const at = (id: CommandId) => f.cmds.ids().indexOf(id);
    expect([at("task.toNote"), at("task.toTask")]).toEqual([1, 2].map((n) => at("task.toggleBacklog") + n));
    expect(f.cmds.title("task.toNote", { id: "a" })).toBe("Convert to note");
    expect(f.cmds.title("task.toTask", { id: "a" })).toBe("Convert to task");
    expect(f.cmds.keywords("task.toNote")).toEqual(["note", "convert"]);
    expect(f.cmds.keywords("task.toTask")).toEqual(["task", "convert", "checkbox"]);
    expect(f.cmds.bindings("task.toNote")).toEqual([]);
    expect(f.cmds.bindings("task.toTask")).toEqual([]);
  });

  describe("task.toNote", () => {
    it("a to-do: one UPDATE of status, one undo step; unavailable for a note, a trashed or a missing task", () => {
      const f = on([top("a", "a"), nt("n", "b"), top("gone", "c", { deletedAt: ts(3) })]);
      expect(f.cmds.available("task.toNote", { id: "a" })).toBe(true);
      for (const id of ["n", "gone", "nope"]) expect(f.cmds.available("task.toNote", { id }), id).toBe(false);
      expect(f.cmds.run("task.toNote", { id: "a" })).toBe("ran");
      expect(f.engine.calls).toHaveLength(1);
      expect(f.engine.calls[0]).toHaveLength(1);
      expect(f.engine.calls[0]![0]!.mask?.paths).toEqual(["status"]);
      expect(statusOf(f, "a")).toBe(NOTE);
      expect(undoDepth(f)).toBe(1);
      expect(statusOf(f, "a")).toBe(T);
    });

    it("a done task becomes a note (the server drops its completion)", () => {
      const f = on([top("d", "a", { status: DONE, completedAt: ts(5) })]);
      expect(f.cmds.run("task.toNote", { id: "d" })).toBe("ran");
      expect(statusOf(f, "d")).toBe(NOTE);
      expect(f.engine.calls[0]![0]!.mask?.paths).toEqual(["status"]);
    });

    it("a scheduled, repeating task with reminders and a priority: one UPDATE clears every field, no question, undo restores all", () => {
      const w = repeating("w", "FREQ=WEEKLY;BYDAY=MO", "2026-11-16", {
        listId: INBOX,
        sortKey: "m",
        priority: 3,
        exdates: ["2026-11-23"],
        reminders: reminders("d0m540"),
        headerSortKey: "h",
      });
      const f = on([w]);
      const before = clone(TaskSchema, w);
      expect(f.cmds.run("task.toNote", { id: "w" })).toBe("ran");
      expect(f.engine.calls).toHaveLength(1);
      expect(f.engine.calls[0]).toHaveLength(1);
      expect(f.ctx.ui.confirm).not.toHaveBeenCalled();
      expect(get(f, "w")).toMatchObject({ status: NOTE, scheduleKind: ScheduleKind.NONE, rrule: "", exdates: [], priority: 0, headerSortKey: "", startDate: "" });
      expect(get(f, "w").reminders).toHaveLength(0);
      expect(undoDepth(f)).toBe(1);
      expect(get(f, "w")).toEqual(before);
    });

    it("a backlog task with backlog subtasks: its UPDATE and its subtree leaving the backlog, one undo step", () => {
      const f = on([top("p", "a", { status: BL }), sub("c", "p", "a", { status: BL }), sub("cc", "c", "a", { status: BL }), sub("d", "p", "b", { status: DONE })]);
      expect(f.cmds.run("task.toNote", { id: "p" })).toBe("ran");
      expect(f.engine.calls).toHaveLength(1);
      expect(["p", "c", "cc", "d"].map((id) => statusOf(f, id))).toEqual([NOTE, T, T, DONE]);
      expect(undoDepth(f)).toBe(1);
      expect(["p", "c", "cc", "d"].map((id) => statusOf(f, id))).toEqual([BL, BL, BL, DONE]);
    });

    it("a backlog subtask of a backlog parent stays under it as a note", () => {
      const f = on([top("p", "a", { status: BL }), sub("c", "p", "a", { status: BL })]);
      expect(f.cmds.run("task.toNote", { id: "c" })).toBe("ran");
      expect(["p", "c"].map((id) => statusOf(f, id))).toEqual([BL, NOTE]);
    });

    const onCard = (f: Fakes, id: string) => f.ctx.ui.setSelection({ id, surface: "calendar" });

    it("from the calendar: a notice (Converted to a note, Undo), the compact editor opened on the card closes, the selection is cleared", () => {
      const f = on([top("s", "a", allDay), top("o", "b")]);
      onCard(f, "s");
      f.ctx.ui.openEditor({ id: "s", mode: "compact" });
      expect(f.cmds.run("task.toNote", { id: "s" })).toBe("ran");
      expect(f.ctx.ui.notify).toHaveBeenLastCalledWith(undoNotice("Converted to a note"));
      expect(f.ctx.ui.closeEditor).toHaveBeenCalledOnce();
      expect(f.ctx.ui.clearSelection).toHaveBeenCalledOnce();
      expect(f.ctx.ui.selection()).toBeNull();
      // ⌘K on a calendar selection with no editor open: notice and cleared selection, nothing to close.
      const g = on([top("s", "a", allDay)]);
      onCard(g, "s");
      g.cmds.run("task.toNote", { id: "s" });
      expect(g.ctx.ui.notify).toHaveBeenCalledOnce();
      expect(g.ctx.ui.closeEditor).not.toHaveBeenCalled();
      expect(g.ctx.ui.clearSelection).toHaveBeenCalledOnce();
    });

    it("from the backlog panel: a notice for a backlog root, none for a backlog child that stays under its parent", () => {
      const f = on([top("b", "a", { status: BL }), top("p", "b", { status: BL }), sub("c", "p", "a", { status: BL })]);
      f.ctx.ui.showPanel("backlog");
      select(f, "b");
      f.cmds.run("task.toNote", { id: "b" });
      expect(f.ctx.ui.notify).toHaveBeenLastCalledWith(undoNotice("Converted to a note"));
      expect(f.ctx.ui.clearSelection).not.toHaveBeenCalled();
      f.ctx.ui.notify.mockClear();
      select(f, "c");
      f.cmds.run("task.toNote", { id: "c" });
      expect(f.ctx.ui.notify).not.toHaveBeenCalled();
    });

    it("in the sidebar (selection, a to-do, a scheduled or a backlog task): no notice, nothing closed, the selection stays", () => {
      const f = on([top("s", "a", allDay), top("b", "b", { status: BL }), top("u", "c"), top("d", "d", { status: DONE })]);
      for (const id of ["s", "b", "u", "d"]) {
        select(f, id);
        expect(f.cmds.run("task.toNote", { id }), id).toBe("ran");
      }
      expect(f.ctx.ui.notify).not.toHaveBeenCalled();
      expect(f.ctx.ui.clearSelection).not.toHaveBeenCalled();
      expect(f.ctx.ui.selection()).toMatchObject({ id: "d" });
    });

    it("in the sidebar with notes hidden: the row leaves, so a notice; a compact editor on it closes, the selection is cleared", () => {
      const f = setup({ tasks: [top("u", "a"), top("o", "b")], now: NOW, settings: [settings("s1", USER, { hideNotes: true })] });
      select(f, "u");
      f.ctx.ui.openEditor({ id: "u", mode: "compact" });
      expect(f.cmds.run("task.toNote", { id: "u" })).toBe("ran");
      expect(f.ctx.ui.notify).toHaveBeenLastCalledWith(undoNotice("Converted to a note"));
      expect(f.ctx.ui.closeEditor).toHaveBeenCalledOnce();
      expect(f.ctx.ui.clearSelection).toHaveBeenCalledOnce();
      // A full editor stays on the note, with no notice.
      const g = setup({ tasks: [top("u", "a")], now: NOW, settings: [settings("s1", USER, { hideNotes: true })] });
      g.ctx.ui.openEditor({ id: "u", mode: "full" });
      g.cmds.run("task.toNote", { id: "u" });
      expect(g.ctx.ui.notify).not.toHaveBeenCalled();
      expect(g.ctx.ui.editor()).toMatchObject({ id: "u", mode: "full" });
    });

    it("a full editor opened from a card (the selection stays on the calendar): no notice, it stays open, the stale selection is cleared", () => {
      const f = on([top("s", "a", allDay)]);
      onCard(f, "s");
      f.ctx.ui.openEditor({ id: "s", mode: "full" });
      expect(f.cmds.run("task.toNote", { id: "s" })).toBe("ran");
      expect(f.ctx.ui.notify).not.toHaveBeenCalled();
      expect(f.ctx.ui.closeEditor).not.toHaveBeenCalled();
      expect(f.ctx.ui.editor()).toMatchObject({ id: "s", mode: "full" });
      expect(f.ctx.ui.clearSelection).toHaveBeenCalledOnce();
      expect(statusOf(f, "s")).toBe(NOTE);
    });

    it("a full editor on a backlog root while the backlog panel shows: no notice, it stays open", () => {
      const f = on([top("b", "a", { status: BL })]);
      f.ctx.ui.showPanel("backlog");
      select(f, "b");
      f.ctx.ui.openEditor({ id: "b", mode: "full" });
      f.cmds.run("task.toNote", { id: "b" });
      expect(f.ctx.ui.notify).not.toHaveBeenCalled();
      expect(f.ctx.ui.closeEditor).not.toHaveBeenCalled();
      expect(f.ctx.ui.editor()).toMatchObject({ id: "b", mode: "full" });
    });

    it("a compact editor opened from the sidebar stays and shows no notice", () => {
      const f = on([top("u", "b", allDay)]);
      f.ctx.ui.openEditor({ id: "u", mode: "compact" });
      select(f, "u");
      f.cmds.run("task.toNote", { id: "u" });
      expect(f.ctx.ui.notify).not.toHaveBeenCalled();
      expect(f.ctx.ui.closeEditor).not.toHaveBeenCalled();
    });

    it("the set notice follows the singular / plural rule: 1 task converted to a note, n tasks converted to notes", () => {
      const f = on([top("a", "a", allDay), top("b", "b", allDay), nt("n", "c")]);
      f.ctx.ui.setSelection({ id: "a", surface: "calendar", items: [{ id: "a", surface: "calendar" }, { id: "n", surface: "sidebar", key: "t:n" }] });
      f.cmds.run("task.toNote", { items: [{ id: "a" }, { id: "n" }] });
      expect(f.ctx.ui.notify).toHaveBeenLastCalledWith(undoNotice("1 task converted to a note"));
      const g = on([top("a", "a", allDay), top("b", "b", allDay), top("c", "c")]);
      g.ctx.ui.setSelection({ id: "a", surface: "calendar", items: ["a", "b", "c"].map((id) => ({ id, surface: "calendar" as const })) });
      g.cmds.run("task.toNote", { items: [{ id: "a" }, { id: "b" }, { id: "c" }] });
      expect(g.ctx.ui.notify).toHaveBeenLastCalledWith(undoNotice("3 tasks converted to notes"));
      expect(g.ctx.ui.clearSelection).toHaveBeenCalledOnce();
    });

    it("the set form skips notes, counts what it converts, is one undo step and notifies in the plural", () => {
      const f = on([top("a", "a", allDay), top("b", "b"), nt("n", "c")]);
      pick(f, "a", "b", "n");
      expect(f.cmds.variants("task.toNote")).toEqual([{ items: [{ id: "a" }, { id: "b" }, { id: "n" }] }]);
      const set = f.cmds.variants("task.toNote")![0]! as CommandArgs["task.toNote"];
      expect(f.cmds.title("task.toNote", set)).toBe("Convert 2 tasks to notes");
      expect(f.cmds.run("task.toNote", set)).toBe("ran");
      expect(f.engine.calls).toHaveLength(1);
      expect(f.engine.calls[0]).toHaveLength(2);
      expect(["a", "b", "n"].map((id) => statusOf(f, id))).toEqual([NOTE, NOTE, NOTE]);
      // The set was picked in the sidebar: the mark changes in place, no notice.
      expect(f.ctx.ui.notify).not.toHaveBeenCalled();
      expect(undoDepth(f)).toBe(1);
      expect(["a", "b", "n"].map((id) => statusOf(f, id))).toEqual([T, T, NOTE]);
      // One task of the set: "1 task … a note".
      expect(f.cmds.title("task.toNote", { items: [{ id: "a" }, { id: "n" }] })).toBe("Convert 1 task to a note");
      // Only notes: unavailable.
      expect(f.cmds.available("task.toNote", { items: [{ id: "n" }, { id: "n" }] })).toBe(false);
    });
  });

  describe("task.toTask", () => {
    it("a note becomes a to-do: one UPDATE of status; unavailable for a task", () => {
      const f = on([nt("n", "a"), top("t", "b")]);
      expect(f.cmds.available("task.toTask", { id: "t" })).toBe(false);
      expect(f.cmds.run("task.toTask", { id: "t" })).toBe("unavailable");
      expect(f.cmds.run("task.toTask", { id: "n" })).toBe("ran");
      expect(f.engine.calls).toHaveLength(1);
      expect(f.engine.calls[0]![0]!.mask?.paths).toEqual(["status"]);
      expect(statusOf(f, "n")).toBe(T);
      expect(f.ctx.ui.notify).not.toHaveBeenCalled();
      expect(undoDepth(f)).toBe(1);
      expect(statusOf(f, "n")).toBe(NOTE);
    });

    it("a note under a backlog parent becomes backlog, under a to-do parent to-do", () => {
      const f = on([top("p", "a", { status: BL }), sub("n", "p", "a", { status: NOTE }), top("q", "b"), sub("m", "q", "a", { status: NOTE })]);
      f.cmds.run("task.toTask", { id: "n" });
      f.cmds.run("task.toTask", { id: "m" });
      expect([statusOf(f, "n"), statusOf(f, "m")]).toEqual([BL, T]);
    });

    it("the set form skips tasks, titles and counts the notes it converts, one undo step", () => {
      const f = on([nt("n", "a"), nt("m", "b"), top("t", "c")]);
      pick(f, "n", "m", "t");
      const set = f.cmds.variants("task.toTask")![0]! as CommandArgs["task.toTask"];
      expect(f.cmds.title("task.toTask", set)).toBe("Convert 2 notes to tasks");
      expect(f.cmds.title("task.toTask", { items: [{ id: "n" }, { id: "t" }] })).toBe("Convert 1 note to a task");
      expect(f.cmds.run("task.toTask", set)).toBe("ran");
      expect(f.engine.calls).toHaveLength(1);
      expect(["n", "m", "t"].map((id) => statusOf(f, id))).toEqual([T, T, T]);
      expect(undoDepth(f)).toBe(1);
      expect(["n", "m", "t"].map((id) => statusOf(f, id))).toEqual([NOTE, NOTE, T]);
    });
  });

  describe("convert's lazy chunk (as duplicate tasks' O1 = B)", () => {
    afterEach(() => {
      vi.doUnmock("../convert-step");
      vi.resetModules();
    });
    const settle = () => new Promise((r) => setTimeout(r, 0));

    /** The real definitions and runner of a fresh module graph, whose convert step comes from `factory`. */
    async function freshSetup(factory: () => Promise<unknown>) {
      vi.resetModules();
      vi.doMock("../convert-step", factory as () => Promise<object>);
      const [{ commandDefs: defs }, { createCommands: create }, { createRegistry: registry }] = await Promise.all([import("."), import("../runner.svelte"), import("../registry")]);
      const engine = fakeEngine({ lists: [list(INBOX, { kind: ListKind.INBOX, sortKey: "A" })], tasks: [top("a", "a", allDay), nt("n", "b")] });
      const ctx = fakeContext(engine, { inboxId: () => INBOX, now: () => NOW });
      return { engine, ctx, cmds: create(ctx, registry(defs), { apple: false }) };
    }
    const actual = () => vi.importActual("../convert-step");

    it("a conversion before the chunk landed converts once it lands (one history entry); its titles and `when` need no chunk", async () => {
      let release!: () => void;
      const gate = new Promise<void>((r) => (release = r));
      const f = await freshSetup(async () => (await gate, actual()));
      expect(f.cmds.available("task.toNote", { id: "a" })).toBe(true);
      expect(f.cmds.available("task.toNote", { id: "n" })).toBe(false);
      expect(f.cmds.title("task.toNote", { items: [{ id: "a" }, { id: "n" }] })).toBe("Convert 1 task to a note");
      const r = f.cmds.run("task.toNote", { id: "a" });
      await settle();
      expect(f.engine.calls).toHaveLength(0);
      release();
      expect(await r).toEqual({ ok: true });
      expect(f.engine.calls).toHaveLength(1);
      expect(f.engine.tasks.get("a")!).toMatchObject({ status: NOTE, scheduleKind: ScheduleKind.NONE });
      // Loaded now: the next one is the synchronous data step.
      expect(f.cmds.run("task.toTask", { id: "n" })).toBe("ran");
      expect(f.engine.tasks.get("n")!.status).toBe(T);
      f.cmds.undo();
      f.cmds.undo();
      expect(f.engine.tasks.get("a")!).toMatchObject({ status: T, scheduleKind: ScheduleKind.ALL_DAY });
      expect(f.engine.tasks.get("n")!.status).toBe(NOTE);
      expect(f.cmds.canUndo).toBe(false);
    });

    it("a failed chunk load writes nothing; the next run retries", async () => {
      let fail = true;
      const f = await freshSetup(async () => {
        if (fail) throw new Error("offline");
        return actual();
      });
      expect(await (f.cmds.run("task.toTask", { id: "n" }) as Promise<unknown>)).toEqual({ ok: false, error: "cancelled" });
      expect(f.engine.calls).toHaveLength(0);
      fail = false;
      expect(await (f.cmds.run("task.toTask", { id: "n" }) as Promise<unknown>)).toEqual({ ok: true });
      expect(f.engine.calls).toHaveLength(1);
    });

    it("a step that throws after the load resolves cancelled: no unhandled rejection, nothing written", async () => {
      const f = await freshSetup(async () => ({
        ...(await actual()),
        convertStep: () => {
          throw new Error("boom");
        },
      }));
      await expect(f.cmds.run("task.toNote", { id: "a" }) as Promise<unknown>).resolves.toEqual({ ok: false, error: "cancelled" });
      expect(f.engine.calls).toHaveLength(0);
      expect(f.cmds.canUndo).toBe(false);
    });
  });

  describe("task.toTask under a done parent", () => {
    it("reopens the done chain like every path that makes an open to-do there, in one undo step", () => {
      const f = on([top("g", "a", { status: DONE }), sub("p", "g", "a", { status: DONE }), sub("n", "p", "a", { status: NOTE })]);
      expect(f.cmds.run("task.toTask", { id: "n" })).toBe("ran");
      expect(f.engine.calls).toHaveLength(1);
      expect(["g", "p", "n"].map((id) => statusOf(f, id))).toEqual([T, T, T]);
      expect(undoDepth(f)).toBe(1);
      expect(["g", "p", "n"].map((id) => statusOf(f, id))).toEqual([DONE, DONE, NOTE]);
    });

    it("under a done parent below a backlog ancestor the chain and the note reopen as backlog", () => {
      const f = on([top("g", "a", { status: BL }), sub("p", "g", "a", { status: DONE }), sub("n", "p", "a", { status: NOTE })]);
      f.cmds.run("task.toTask", { id: "n" });
      expect(["g", "p", "n"].map((id) => statusOf(f, id))).toEqual([BL, BL, BL]);
    });

    it("under a backlog parent it is backlog and nothing else is written", () => {
      const f = on([top("p", "a", { status: BL }), sub("n", "p", "a", { status: NOTE })]);
      f.cmds.run("task.toTask", { id: "n" });
      expect(f.engine.calls[0]).toHaveLength(1);
      expect(statusOf(f, "n")).toBe(BL);
      expect(statusOf(f, "p")).toBe(BL);
    });
  });

  describe("a note placed under a done parent reopens nothing (notes spec §5.4)", () => {
    beforeAll(() => loadDuplicate());

    it("task.move: a note stays a note and the done parent stays done; a to-do in the same place reopens it", () => {
      const f = on([top("p", "a", { status: DONE }), top("n", "b", { status: NOTE }), top("x", "c")]);
      expect(f.cmds.run("task.move", { id: "n", listId: INBOX, parentId: "p", index: 0 })).toBe("ran");
      expect(f.engine.calls).toHaveLength(1);
      expect(get(f, "n").parentTaskId).toBe("p");
      expect([statusOf(f, "p"), statusOf(f, "n")]).toEqual([DONE, NOTE]);
      expect(f.cmds.run("task.move", { id: "x", listId: INBOX, parentId: "p", index: 0 })).toBe("ran");
      expect(statusOf(f, "p")).toBe(T);
    });

    it("task.indent: a note made a subtask of an open sibling of a done parent's chain leaves it done; a to-do reopens it", () => {
      const f = on([top("g", "a", { status: DONE }), sub("p", "g", "a"), sub("n", "g", "b", { status: NOTE })]);
      expect(f.cmds.run("task.indent", { id: "n" })).toBe("ran");
      expect(get(f, "n").parentTaskId).toBe("p");
      expect([statusOf(f, "g"), statusOf(f, "p"), statusOf(f, "n")]).toEqual([DONE, T, NOTE]);
      const g = on([top("g", "a", { status: DONE }), sub("p", "g", "a"), sub("x", "g", "b")]);
      expect(g.cmds.run("task.indent", { id: "x" })).toBe("ran");
      expect(statusOf(g, "g")).toBe(T);
    });

    it("task.duplicate: a copy of a note subtask of a done parent leaves the parent done; a to-do's copy reopens it", async () => {
      const f = on([top("p", "a", { status: DONE }), sub("n", "p", "a", { status: NOTE })]);
      const r = f.cmds.run("task.duplicate", { id: "n" });
      expect(typeof r === "string" ? r : (await r).ok).toBeTruthy();
      expect(f.engine.calls).toHaveLength(1);
      const copy = [...f.engine.tasks.values()].find((t) => t.id !== "n" && t.parentTaskId === "p")!;
      expect(copy.status).toBe(NOTE);
      expect(statusOf(f, "p")).toBe(DONE);
      const g = on([top("p", "a", { status: DONE }), sub("x", "p", "a")]);
      const r2 = g.cmds.run("task.duplicate", { id: "x" });
      if (typeof r2 !== "string") await r2;
      expect(statusOf(g, "p")).toBe(T);
    });
  });

  describe("the commands a note does not take", () => {
    const day = (d: string): Schedule => ({ kind: "allDay", start: d, end: d });

    it("are unavailable on a note", () => {
      const f = on([nt("n", "a")]);
      const unavailable: [CommandId, unknown][] = [
        ["task.toggleDone", { id: "n" }],
        ["task.toggleBacklog", { id: "n" }],
        ["task.setPriority", { id: "n", priority: 3 }],
        ["task.setSchedule", { id: "n", schedule: day("2026-11-17"), session: "s" }],
        ["task.schedulePreset", { id: "n", preset: "today" }],
        ["task.setReminders", { id: "n", reminders: reminders("b15") }],
        ["task.setRepeat", { id: "n", rrule: "FREQ=DAILY" }],
        ["task.shift", { id: "n", days: 1 }],
        ["task.headerMove", { id: "n", day: 20_408, after: null, session: "s", schedule: day("2026-11-17") }],
        ["task.skipOccurrence", { id: "n" }],
        ["task.detachOccurrence", { id: "n", occurrence: "2026-11-23" }],
      ];
      for (const [id, a] of unavailable) expect(f.cmds.available(id, a as never), id).toBe(false);
      for (const [id, a] of unavailable) expect(f.cmds.run(id, a as never), id).toBe("unavailable");
      expect(f.engine.calls).toHaveLength(0);
    });

    it("stay available: duplicate, delete, pickList, addTag, move, setCover", () => {
      const f = on([nt("n", "a")]);
      expect(f.cmds.available("task.duplicate", { id: "n" })).toBe(true);
      expect(f.cmds.available("task.delete", { id: "n" })).toBe(true);
      expect(f.cmds.available("task.pickList", { id: "n" })).toBe(true);
      expect(f.cmds.available("task.move", { id: "n", listId: INBOX, parentId: null, index: 0 })).toBe(true);
      expect(f.cmds.available("task.setCover", { id: "n", cover: { $typeName: "todopia.sync.v1.TaskCover" } as never })).toBe(true);
      expect(f.cmds.available("task.addTag", { id: "n", name: "work" })).toBe(true);
    });

    it("the keys do nothing on a selected note (x, b, 1, 2, 3, 0, shift+arrows)", () => {
      const f = on([nt("n", "a")]);
      select(f, "n");
      for (const k of ["x", "b", "1", "2", "3", "0"]) expect(press(f, k), k).toBe(false);
      for (const k of ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]) expect(press(f, k, { shiftKey: true }), k).toBe(false);
      expect(f.engine.calls).toHaveLength(0);
      expect(f.cmds.variants("task.setPriority")).toEqual([{ id: "n", priority: 3 }, { id: "n", priority: 2 }, { id: "n", priority: 1 }, { id: "n", priority: 0 }]);
      expect(f.cmds.available("task.setPriority", { id: "n", priority: 3 })).toBe(false);
    });

    it("set forms act on the tasks of a mixed selection and title them so", () => {
      const f = on([top("a", "a"), top("b", "b"), nt("n", "c")]);
      pick(f, "a", "b", "n");
      const items = [{ id: "a" }, { id: "b" }, { id: "n" }];
      expect(f.cmds.title("task.toggleDone", { items })).toBe("Complete 2 tasks");
      expect(f.cmds.run("task.toggleDone", { items })).toBe("ran");
      expect([statusOf(f, "a"), statusOf(f, "b"), statusOf(f, "n")]).toEqual([DONE, DONE, NOTE]);
      expect(f.cmds.title("task.toggleDone", { items })).toBe("Mark 2 tasks as not done");
      undoDepth(f);

      expect(f.cmds.title("task.setPriority", { items, priority: 3 })).toBe("Priority: High (2)");
      expect(f.cmds.run("task.setPriority", { items, priority: 3 })).toBe("ran");
      expect([get(f, "a").priority, get(f, "b").priority, get(f, "n").priority]).toEqual([3, 3, 0]);
      undoDepth(f);

      expect(f.cmds.title("task.toggleBacklog", { items })).toBe("Move 2 tasks to backlog");
      expect(f.cmds.run("task.toggleBacklog", { items })).toBe("ran");
      expect([statusOf(f, "a"), statusOf(f, "b"), statusOf(f, "n")]).toEqual([BL, BL, NOTE]);
      undoDepth(f);

      expect(f.cmds.title("task.schedulePreset", { items, preset: "today" })).toBe("Date: Today (2)");
      expect(f.cmds.run("task.schedulePreset", { items, preset: "today" })).toBe("ran");
      expect([get(f, "a").scheduleKind, get(f, "b").scheduleKind]).toEqual([ScheduleKind.ALL_DAY, ScheduleKind.ALL_DAY]);
      expect(get(f, "n").scheduleKind).not.toBe(ScheduleKind.ALL_DAY);
      undoDepth(f);

      const g = on([top("a", "a", allDay), top("b", "b", allDay), nt("n", "c")]);
      expect(g.cmds.title("task.shift", { items, days: 1 })).toBe("Move 2 tasks to the next day");
      expect(g.cmds.run("task.shift", { items, days: 1 })).toBe("ran");
      expect(g.engine.calls[0]).toHaveLength(2);
      expect(f.cmds.available("task.setSchedule", { items: [{ id: "n", schedule: day("2026-11-17") }], session: "s" })).toBe(false);
      expect(f.cmds.run("task.setSchedule", { items: [{ id: "a", schedule: day("2026-11-17") }, { id: "n", schedule: day("2026-11-17") }], session: "s" })).toBe("ran");
      expect(f.engine.calls.at(-1)).toHaveLength(1);
      expect(get(f, "n").scheduleKind).not.toBe(ScheduleKind.ALL_DAY);
    });

    it("a selection of only notes offers none of them", () => {
      const f = on([nt("n", "a"), nt("m", "b")]);
      pick(f, "n", "m");
      expect(f.cmds.available("task.toggleDone", { items: [{ id: "n" }, { id: "m" }] })).toBe(false);
      expect(f.cmds.available("task.toggleBacklog", { items: [{ id: "n" }, { id: "m" }] })).toBe(false);
      expect(f.cmds.available("task.setPriority", { items: [{ id: "n" }, { id: "m" }], priority: 2 })).toBe(false);
    });
  });
});

// Won't do 2026-11-22 (ADR 0035, spec §5.1–§5.3): `task.toggleWontDo`, and `task.toggleDone` on a won't-do task.
describe("task.toggleWontDo", () => {
  const NOW = new Date("2026-11-16T12:00:00Z");
  const WEEKLY = "FREQ=WEEKLY;BYDAY=MO";
  const WONT = TaskStatus.WONT_DO;
  const NOTE = TaskStatus.NOTE;
  const BL = TaskStatus.BACKLOG;
  const press = (f: Fakes, k: string, over: Partial<KeyEventLike> = {}) =>
    f.cmds.handleKey({ key: k, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, target: null, preventDefault: () => {}, ...over });
  const select = (f: Fakes, id: string) => f.ctx.ui.setSelection({ id, surface: "sidebar", key: `t:${id}` });
  const pick = (f: Fakes, ...ids: string[]) =>
    f.ctx.ui.setSelection({ id: ids[0]!, surface: "sidebar", key: `t:${ids[0]}`, items: ids.map((id) => ({ id, surface: "sidebar" as const, key: `t:${id}` })) });
  const series = (rrule = WEEKLY, over: Partial<Task> = {}) => repeating("w", rrule, "2026-11-16", { listId: INBOX, sortKey: "m", title: "Stand-up", ...over });
  const on = (tasks: Task[]) => setup({ tasks, now: NOW });
  const status = (f: Fakes, id: string) => f.engine.tasks.get(id)!.status;
  const w = (f: Fakes) => f.engine.tasks.get("w")!;
  const copies = (f: Fakes) => [...f.engine.tasks.values()].filter((t) => t.id !== "w" && t.title === "Stand-up" && !t.deletedAt);
  const undoNotice = (message: string) => ({ message, action: { label: "Undo", command: "app.undo" } });
  const rows = (f: Fakes) => [...f.engine.tasks.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
  const oneStepUndone = (f: Fakes, before: Task[]) => {
    expect(f.engine.calls).toHaveLength(1);
    f.cmds.undo();
    expect(rows(f)).toEqual(before);
    expect(f.cmds.canUndo).toBe(false);
  };
  const nt = (id: string, sortKey: string) => top(id, sortKey, { status: NOTE });

  it("is registered after task.toggleDone, titled, with keywords and the key shift+x", () => {
    const f = setup({ tasks: [top("a", "a")] });
    const at = (id: CommandId) => f.cmds.ids().indexOf(id);
    expect(at("task.toggleWontDo")).toBe(at("task.toggleDone") + 1);
    expect(f.cmds.keywords("task.toggleWontDo")).toEqual(["won't do", "wont", "abandon"]); // no "cancel": it caught ⌘K searches meant for other commands
    select(f, "a");
    expect(f.cmds.keyFor("task.toggleWontDo", { id: "a" })).toBe("shift+x");
    expect(sheet(f.cmds, "task.toggleWontDo")).toEqual([{ shortcut: "shift+x", title: "Won't do" }]);
    f.ctx.ui.setSelection(null);
    expect(sheet(f.cmds, "task.toggleWontDo")).toEqual([{ shortcut: "shift+x", title: "Won't do or reopen" }]);
  });

  it("a to-do task becomes won't do by one UPDATE; undo gives the task back as it was", () => {
    const f = setup({ tasks: [top("a", "a")] });
    const before = rows(f);
    expect(f.cmds.title("task.toggleWontDo", { id: "a" })).toBe("Won't do");
    expect(f.cmds.run("task.toggleWontDo", { id: "a" })).toBe("ran");
    expect(status(f, "a")).toBe(WONT);
    expect(f.engine.calls[0]!.map((m) => [m.op, m.id])).toEqual([[Op.UPDATE, "a"]]);
    oneStepUndone(f, before);
  });

  it("a scheduled task with reminders comes back equal from undo", () => {
    const sched = top("a", "a", { scheduleKind: ScheduleKind.ALL_DAY, startDate: "2026-11-18", endDate: "2026-11-18", reminders: reminders("d1m540") });
    const f = setup({ tasks: [sched] });
    const before = rows(f);
    f.cmds.run("task.toggleWontDo", { id: "a" });
    expect(f.engine.tasks.get("a")).toMatchObject({ status: WONT, startDate: "2026-11-18" });
    oneStepUndone(f, before);
  });

  it("a backlog task becomes won't do", () => {
    const f = setup({ tasks: [top("a", "a", { status: BL })] });
    f.cmds.run("task.toggleWontDo", { id: "a" });
    expect(status(f, "a")).toBe(WONT);
  });

  it("on a parent it closes the open subtasks too, parents first; a done subtask stays done; one undo step", () => {
    const f = setup({ tasks: [top("p", "a"), sub("c1", "p", "a"), sub("c2", "p", "b", { status: DONE }), sub("g", "c1", "a", { status: BL })] });
    const before = rows(f);
    expect(f.cmds.run("task.toggleWontDo", { id: "p" })).toBe("ran");
    expect([status(f, "p"), status(f, "c1"), status(f, "c2"), status(f, "g")]).toEqual([WONT, WONT, DONE, WONT]);
    expect(f.engine.calls[0]![0]!.id).toBe("p");
    oneStepUndone(f, before);
  });

  it("on a done task it is one UPDATE to won't do; undo makes it done again", () => {
    const f = setup({ tasks: [top("a", "a", { status: DONE })] });
    const before = rows(f);
    expect(f.cmds.title("task.toggleWontDo", { id: "a" })).toBe("Won't do");
    f.cmds.run("task.toggleWontDo", { id: "a" });
    expect(f.engine.calls[0]).toHaveLength(1);
    expect(status(f, "a")).toBe(WONT);
    f.cmds.undo();
    expect(status(f, "a")).toBe(DONE);
    expect(rows(f)).toEqual(before);
  });

  it("on a won't-do task it is titled Reopen and reopens it as to-do, its date kept", () => {
    const f = setup({ tasks: [top("a", "a", { status: WONT, scheduleKind: ScheduleKind.ALL_DAY, startDate: "2026-11-18", endDate: "2026-11-18" })] });
    expect(f.cmds.title("task.toggleWontDo", { id: "a" })).toBe("Reopen");
    expect(f.cmds.run("task.toggleWontDo", { id: "a" })).toBe("ran");
    expect(f.engine.tasks.get("a")).toMatchObject({ status: T, startDate: "2026-11-18" });
    f.cmds.undo();
    expect(status(f, "a")).toBe(WONT);
  });

  it("reopens as backlog under a backlog parent, as reopening a done task does", () => {
    const f = setup({ tasks: [top("p", "a", { status: BL }), sub("c", "p", "a", { status: WONT })] });
    f.cmds.run("task.toggleWontDo", { id: "c" });
    expect(status(f, "c")).toBe(BL);
  });

  it("reopens the won't-do ancestors above a reopened subtask in the same step", () => {
    const f = setup({ tasks: [top("p", "a", { status: WONT }), sub("c", "p", "a", { status: WONT })] });
    f.cmds.run("task.toggleWontDo", { id: "c" });
    expect([status(f, "p"), status(f, "c")]).toEqual([T, T]);
    expect(f.engine.calls).toHaveLength(1);
  });

  it("is unavailable on a note, a trashed task and a missing id", () => {
    const f = setup({ tasks: [nt("n", "a"), top("t", "b", { deletedAt: ts(3) })] });
    for (const id of ["n", "t", "zzz"]) {
      expect(f.cmds.available("task.toggleWontDo", { id }), id).toBe(false);
      expect(f.cmds.run("task.toggleWontDo", { id }), id).toBe("unavailable");
    }
    expect(f.engine.calls).toHaveLength(0);
  });

  it("never celebrates: no completion moment on any form", () => {
    const f = on([top("a", "a"), top("b", "b"), top("c", "c", { status: WONT }), series()]);
    f.cmds.run("task.toggleWontDo", { id: "a" });
    f.cmds.run("task.toggleWontDo", { id: "c" });
    f.cmds.run("task.toggleWontDo", { items: [{ id: "a" }, { id: "b" }] });
    f.cmds.run("task.toggleWontDo", { id: "w" });
    expect(f.engine.calls.length).toBeGreaterThan(3);
    expect(f.ctx.ui.completed).not.toHaveBeenCalled();
  });

  describe("occurrences", () => {
    it("the current occurrence: a won't-do copy and the series' advance; the selection follows the copy; the notice", () => {
      const f = on([series()]);
      f.ctx.ui.setSelection({ id: "w", surface: "calendar", occurrence: "2026-11-16" });
      const before = rows(f);
      expect(press(f, "X", { shiftKey: true })).toBe(true);
      expect(copies(f)).toMatchObject([{ status: WONT, startDate: "2026-11-16", rrule: "" }]);
      expect(w(f)).toMatchObject({ startDate: "2026-11-23", status: T, rrule: WEEKLY });
      expect(f.ctx.ui.select).toHaveBeenCalledWith({ id: copies(f)[0]!.id });
      expect(f.ctx.ui.notify).toHaveBeenLastCalledWith(undoNotice("Won't do · next Mon 23 Nov"));
      expect(f.ctx.ui.completed).not.toHaveBeenCalled();
      oneStepUndone(f, before);
    });

    it("a virtual occurrence: a won't-do copy at its date and its exdate", () => {
      const f = on([series()]);
      expect(f.cmds.run("task.toggleWontDo", { id: "w", occurrence: "2026-11-23" })).toBe("ran");
      expect(copies(f)).toMatchObject([{ status: WONT, startDate: "2026-11-23", rrule: "" }]);
      expect(w(f)).toMatchObject({ startDate: "2026-11-16", exdates: ["2026-11-23"] });
      expect(f.ctx.ui.notify).toHaveBeenLastCalledWith(undoNotice("Won't do · next Mon 30 Nov"));
    });

    it("the last occurrence makes the task itself won't do; the notice says the series ended", () => {
      const f = on([series(`${WEEKLY};COUNT=1`)]);
      expect(f.cmds.run("task.toggleWontDo", { id: "w" })).toBe("ran");
      expect(w(f).status).toBe(WONT);
      expect(copies(f)).toEqual([]);
      expect(f.ctx.ui.notify).toHaveBeenLastCalledWith(undoNotice("Won't do · the series ended"));
      expect(f.cmds.title("task.toggleWontDo", { id: "w" })).toBe("Reopen");
    });

    it("a stale occurrence is unavailable", () => {
      const f = on([series()]);
      expect(f.cmds.available("task.toggleWontDo", { id: "w", occurrence: "2026-11-17" })).toBe(false);
    });
  });

  describe("the set form", () => {
    const set = (...ids: string[]) => ({ items: ids.map((id) => ({ id })) });

    it("2 to-do, 1 done and a note: titled for 3 tasks, three UPDATEs, one undo step, the notice", () => {
      const f = on([top("a", "a"), top("b", "b"), top("d", "c", { status: DONE }), nt("n", "d")]);
      pick(f, "a", "b", "d", "n");
      const before = rows(f);
      expect(f.cmds.title("task.toggleWontDo", set("a", "b", "d", "n"))).toBe("Mark 3 tasks won't do");
      expect(f.cmds.run("task.toggleWontDo", set("a", "b", "d", "n"))).toBe("ran");
      expect([status(f, "a"), status(f, "b"), status(f, "d"), status(f, "n")]).toEqual([WONT, WONT, WONT, NOTE]);
      expect(f.engine.calls[0]).toHaveLength(3);
      expect(f.ctx.ui.notify).toHaveBeenLastCalledWith(undoNotice("3 tasks marked won't do"));
      expect(f.ctx.ui.completed).not.toHaveBeenCalled();
      oneStepUndone(f, before);
    });

    it("when some are not won't do, the won't-do ones stay; when all are, all reopen", () => {
      const f = on([top("a", "a"), top("b", "b", { status: WONT }), top("c", "c", { status: WONT }), top("d", "d", { status: WONT })]);
      f.cmds.run("task.toggleWontDo", set("a", "b"));
      expect([status(f, "a"), status(f, "b")]).toEqual([WONT, WONT]);
      expect(f.engine.calls[0]!.map((m) => m.id)).toEqual(["a"]);
      expect(f.cmds.title("task.toggleWontDo", set("b", "c", "d"))).toBe("Reopen 3 tasks");
      f.ctx.ui.notify.mockClear();
      expect(f.cmds.run("task.toggleWontDo", set("b", "c", "d"))).toBe("ran");
      expect([status(f, "b"), status(f, "c"), status(f, "d")]).toEqual([T, T, T]);
      expect(f.engine.calls.at(-1)).toHaveLength(3);
      expect(f.ctx.ui.notify).not.toHaveBeenCalled();
    });

    it("a selection of only notes offers nothing", () => {
      const f = on([nt("n", "a"), nt("m", "b")]);
      expect(f.cmds.available("task.toggleWontDo", set("n", "m"))).toBe(false);
    });

    it("shift+x over a multi-selection runs the set form", () => {
      const f = on([top("a", "a"), top("b", "b")]);
      pick(f, "a", "b");
      expect(press(f, "X", { shiftKey: true })).toBe(true);
      expect([status(f, "a"), status(f, "b")]).toEqual([WONT, WONT]);
      expect(f.engine.calls).toHaveLength(1);
    });
  });

  it("a won't-do task is closed like a done one: no new subtask, no backlog, no repeat, and a move under a closed parent reopens nothing", () => {
    const f = setup({ tasks: [top("a", "a", { status: WONT }), top("p", "b", { status: DONE }), top("m", "c", { status: WONT })] });
    expect(f.cmds.available("task.newSubtask", { id: "a" })).toBe(false);
    expect(f.cmds.available("task.toggleBacklog", { id: "a" })).toBe(false);
    expect(f.cmds.available("task.setRepeat", { id: "a", rrule: "FREQ=DAILY" })).toBe(false);
    expect(f.cmds.run("task.move", { id: "m", listId: INBOX, parentId: "p", index: 0 })).toBe("ran");
    expect([status(f, "m"), status(f, "p")]).toEqual([WONT, DONE]);
  });

  describe("task.toggleDone on a won't-do task (x never marks one done)", () => {
    it("x on a won't-do task is titled Reopen and reopens it; DONE is never written", () => {
      const f = setup({ tasks: [top("a", "a", { status: WONT })] });
      select(f, "a");
      expect(f.cmds.title("task.toggleDone", { id: "a" })).toBe("Reopen");
      expect(sheet(f.cmds, "task.toggleDone")).toEqual([{ shortcut: "x", title: "Reopen" }]);
      expect(press(f, "x")).toBe(true);
      expect(status(f, "a")).toBe(T);
      expect(f.ctx.ui.completed).not.toHaveBeenCalled();
      expect(f.engine.calls.flat().some((m) => (m.patch.value as Task).status === DONE)).toBe(false);
    });

    it("a set of 2 to-do and 1 won't do completes the 2 to-do only", () => {
      const f = on([top("a", "a"), top("b", "b"), top("c", "c", { status: WONT })]);
      const s = { items: [{ id: "a" }, { id: "b" }, { id: "c" }] };
      expect(f.cmds.title("task.toggleDone", s)).toBe("Complete 2 tasks");
      f.cmds.run("task.toggleDone", s);
      expect([status(f, "a"), status(f, "b"), status(f, "c")]).toEqual([DONE, DONE, WONT]);
      expect(f.ctx.ui.completed).toHaveBeenCalledWith({ ids: ["a", "b"] });
    });

    it("a set of only won't-do tasks is titled Reopen 3 tasks and reopens them", () => {
      const f = on([top("a", "a", { status: WONT }), top("b", "b", { status: WONT }), top("c", "c", { status: WONT })]);
      const s = { items: [{ id: "a" }, { id: "b" }, { id: "c" }] };
      expect(f.cmds.title("task.toggleDone", s)).toBe("Reopen 3 tasks");
      f.cmds.run("task.toggleDone", s);
      expect([status(f, "a"), status(f, "b"), status(f, "c")]).toEqual([T, T, T]);
      expect(f.ctx.ui.completed).not.toHaveBeenCalled();
    });

    it("a set of a done and a won't-do task reopens both, titled as not done", () => {
      const f = on([top("a", "a", { status: DONE }), top("b", "b", { status: WONT })]);
      const s = { items: [{ id: "a" }, { id: "b" }] };
      expect(f.cmds.title("task.toggleDone", s)).toBe("Mark 2 tasks as not done");
      f.cmds.run("task.toggleDone", s);
      expect([status(f, "a"), status(f, "b")]).toEqual([T, T]);
    });

    it("completing a parent leaves a won't-do subtask won't do", () => {
      const f = setup({ tasks: [top("p", "a"), sub("c", "p", "a", { status: WONT }), sub("d", "p", "b")] });
      f.cmds.run("task.toggleDone", { id: "p" });
      expect([status(f, "p"), status(f, "c"), status(f, "d")]).toEqual([DONE, WONT, DONE]);
    });
  });
});

describe("a list's goal: tasks created in or moved into the list take it (ADR 0076)", () => {
  const goals = [goal("g1"), goal("g2")];
  const lists = [cl("launch", "b", { goalId: "g1" }), cl("posts", "c", { parentId: "launch" }), cl("plain", "d")];
  const made = (f: Fakes) => f.engine.calls.at(-1)!.find((m) => m.op === Op.CREATE)!.patch.value as Task;
  const pathsOf = (f: Fakes, id: string) => f.engine.calls.at(-1)!.filter((m) => m.id === id).flatMap((m) => [...(m.mask?.paths ?? [])]);

  it("task.create in the list or a sublist links its goal; an explicit goal wins; another list links none", () => {
    const f = setup({ goals, lists });
    expect(f.cmds.run("task.create", { title: "Release", listId: "launch" })).toBe("ran");
    expect(made(f).goalId).toBe("g1");
    f.cmds.run("task.create", { title: "Post", listId: "posts" });
    expect(made(f).goalId).toBe("g1");
    f.cmds.run("task.create", { title: "Step", listId: "launch", goalId: "g2" });
    expect(made(f).goalId).toBe("g2");
    f.cmds.run("task.create", { title: "Milk", listId: "plain" });
    expect(made(f).goalId).toBe("");
    // A subtask is in its parent's list.
    const p = made(f).id;
    f.cmds.run("task.create", { title: "Child", parentId: p });
    expect(made(f).goalId).toBe("");
  });

  it("task.move into the list links a task without a live goal; one with a goal keeps it; one undo puts it back", () => {
    const f = setup({
      goals,
      lists,
      tasks: [top("free", "a", { listId: "plain" }), top("own", "b", { listId: "plain", goalId: "g2" }), top("stale", "c", { listId: "plain", goalId: "gone" })],
    });
    f.cmds.run("task.move", { id: "free", listId: "launch", parentId: null, index: 0 });
    expect(pathsOf(f, "free")).toContain("goal_id");
    expect(f.engine.tasks.get("free")).toMatchObject({ listId: "launch", goalId: "g1" });
    f.cmds.undo();
    expect(f.engine.tasks.get("free")).toMatchObject({ listId: "plain", goalId: "" });
    f.cmds.run("task.move", { id: "own", listId: "launch", parentId: null, index: 0 });
    expect(pathsOf(f, "own")).not.toContain("goal_id");
    expect(f.engine.tasks.get("own")!.goalId).toBe("g2");
    f.cmds.run("task.move", { id: "stale", listId: "launch", parentId: null, index: 0 });
    expect(f.engine.tasks.get("stale")!.goalId).toBe("g1");
  });

  it("the link is an UPDATE of its own beside the move: a link refused (its goal trashed elsewhere) never takes the move with it", () => {
    const f = setup({
      goals,
      lists,
      tasks: [top("p", "a", { listId: "plain" }), task("k", { listId: "plain", parentTaskId: "p", sortKey: "a", status: T })],
    });
    f.cmds.run("task.move", { id: "p", listId: "launch", parentId: null, index: 0 });
    const step = f.engine.calls.at(-1)!;
    for (const m of step) {
      const paths = [...(m.mask?.paths ?? [])];
      expect(paths.includes("goal_id") && paths.includes("list_id")).toBe(false);
    }
    expect(step.filter((m) => m.mask?.paths.includes("goal_id")).map((m) => m.id).sort()).toEqual(["k", "p"]);
  });

  it("a note moved into the list takes no goal (a note is never a step)", () => {
    const f = setup({ goals, lists, tasks: [top("n", "a", { listId: "plain", status: TaskStatus.NOTE })] });
    f.cmds.run("task.move", { id: "n", listId: "launch", parentId: null, index: 0 });
    expect(f.engine.tasks.get("n")).toMatchObject({ listId: "launch", goalId: "" });
  });

  it("a reorder within the list writes no goal", () => {
    const f = setup({ goals, lists, tasks: [top("a", "a", { listId: "launch" }), top("b", "b", { listId: "launch" })] });
    f.cmds.run("task.move", { id: "b", listId: "launch", parentId: null, index: 0 });
    expect(pathsOf(f, "b")).not.toContain("goal_id");
    expect(f.engine.tasks.get("b")!.goalId).toBe("");
  });

  it("a moved parent's subtasks without a goal take the list's; a subtask with one keeps it", () => {
    const f = setup({
      goals,
      lists,
      tasks: [
        top("p", "a", { listId: "plain" }),
        task("k1", { listId: "plain", parentTaskId: "p", sortKey: "a", status: T }),
        task("k2", { listId: "plain", parentTaskId: "p", sortKey: "b", status: T, goalId: "g2" }),
      ],
    });
    f.cmds.run("task.move", { id: "p", listId: "launch", parentId: null, index: 0 });
    expect(f.engine.tasks.get("k1")).toMatchObject({ listId: "launch", goalId: "g1" });
    expect(f.engine.tasks.get("k2")).toMatchObject({ listId: "launch", goalId: "g2" });
  });

  it("task.unlinkGoalTo onto a list with a goal: a step of another goal takes it; a step of the same goal stays", () => {
    const f = setup({ goals, lists, tasks: [top("s", "a", { goalId: "g2" }), top("t", "b", { goalId: "g1" })] });
    const to = { kind: "task-move" as const, listId: "launch", parentTaskId: null, index: 0 };
    f.cmds.run("task.unlinkGoalTo", { id: "s", to });
    expect(f.engine.tasks.get("s")).toMatchObject({ listId: "launch", goalId: "g1" });
    f.cmds.undo();
    expect(f.engine.tasks.get("s")).toMatchObject({ listId: INBOX, goalId: "g2" });
    f.cmds.run("task.unlinkGoalTo", { id: "t", to });
    expect(pathsOf(f, "t")).not.toContain("goal_id");
    expect(f.engine.tasks.get("t")).toMatchObject({ listId: "launch", goalId: "g1" });
  });
});
