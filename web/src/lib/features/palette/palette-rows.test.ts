import { describe, expect, it } from "vitest";
import { __setCatalogForTests, t } from "../../core/i18n";
import { ListKind, TaskStatus } from "../../core/pb/todopia/sync/v1/entities_pb";
import type { CommandId } from "../../commands";
import { fakeEngine } from "../../../../test/commands-fixtures";
import { list, task, ts } from "../../../../test/sync-fixtures";
import {
  MAX_COMMANDS,
  MAX_LISTS,
  MAX_RECENT_SHOWN,
  MAX_TASKS,
  commandSnapshot,
  groupCommands,
  highlight,
  listSource,
  paletteGroupOf,
  rankRows,
  taskInfo,
  taskRows,
  type CommandEntry,
  type SnapshotSource,
  type TaskInfo,
} from "./palette-rows";

// The palette's rows (spec M4a §5.2–§5.4): the command snapshot, ranking of commands and lists,
// the recent section, and the task rows from the worker's hits.

type Def = {
  id: string;
  title: string | ((a: unknown) => string);
  shortcut?: string;
  internal?: boolean;
  keywords?: string[] | ((a: unknown) => string[]);
  searchOnly?: true;
  variants?: unknown[];
  /** Key bindings (ADR 0015): the arguments each key runs the command with now. */
  bindings?: Array<{ shortcut: string; args: unknown }>;
  /** `available(args)`; throws like a `when` reading a missing argument when it does. */
  when?: (a: unknown) => boolean;
};

function stub(defs: Def[]): SnapshotSource {
  const get = (id: CommandId) => defs.find((d) => d.id === id)!;
  return {
    ids: () => defs.map((d) => d.id as CommandId),
    meta: (id) => {
      const d = get(id);
      return { shortcut: d.shortcut, internal: d.internal, searchOnly: d.searchOnly };
    },
    keywords: (id, a) => {
      const k = get(id).keywords;
      return typeof k === "function" ? k(a) : (k ?? []);
    },
    variants: (id) => get(id).variants,
    // The runner's rule: the binding whose args equal these, else the plain shortcut for none.
    keyFor: (id, a) => {
      const d = get(id);
      const b = d.bindings?.find((x) => JSON.stringify(x.args) === JSON.stringify(a));
      return b?.shortcut ?? (a === undefined ? d.shortcut : undefined);
    },
    available: ((id: CommandId, a?: unknown) => get(id).when?.(a) ?? true) as SnapshotSource["available"],
    title: ((id: CommandId, a?: unknown) => {
      const t = get(id).title;
      return typeof t === "string" ? t : t(a);
    }) as SnapshotSource["title"],
  };
}

const needsArgs = (a: unknown) => (a as { id: string }).id !== "";

const DEFS: Def[] = [
  { id: "app.undo", title: "Undo", shortcut: "mod+z", when: () => false },
  { id: "app.palette", title: "Command palette", shortcut: "mod+k" },
  { id: "nav.inbox", title: "Go to Inbox", shortcut: "g i" },
  { id: "task.rename", title: "Rename task", when: needsArgs },
  { id: "list.trash", title: "Trash list", internal: true },
  {
    id: "calendar.view",
    title: (a) => ((a as { view: string }).view === "day" ? "Day view" : "Week view"),
    variants: [{ view: "day" }, { view: "week" }],
    bindings: [
      { shortcut: "d", args: { view: "day" } },
      { shortcut: "w", args: { view: "week" } },
    ],
    keywords: ["calendar"],
  },
  {
    id: "calendar.setDays",
    title: (a) => `${(a as { n: number }).n} days view`,
    variants: [{ n: 2 }, { n: 3 }, { n: 4 }],
    when: (a) => (a as { n: number }).n !== 4,
  },
  {
    id: "settings.weekStart",
    title: (a) => ((a as { day: number }).day === 1 ? "Week starts on Monday" : "Week starts on Sunday"),
    variants: [{ day: 1 }, { day: 7 }],
    keywords: ["first day"],
  },
];

describe("commandSnapshot", () => {
  it("skips internal, unavailable and argful-without-variants commands, expands variants, in registry order", () => {
    const snap = commandSnapshot(stub(DEFS), true);
    expect(snap.map((e) => [e.id, e.args, e.title])).toEqual([
      ["app.palette", undefined, "Command palette"],
      ["nav.inbox", undefined, "Go to Inbox"],
      ["calendar.view", { view: "day" }, "Day view"],
      ["calendar.view", { view: "week" }, "Week view"],
      ["calendar.setDays", { n: 2 }, "2 days view"],
      ["calendar.setDays", { n: 3 }, "3 days view"],
      ["settings.weekStart", { day: 1 }, "Week starts on Monday"],
      ["settings.weekStart", { day: 7 }, "Week starts on Sunday"],
    ]);
  });

  it("carries the keywords, the formatted shortcut and the matchable text", () => {
    const snap = commandSnapshot(stub(DEFS), true);
    const week = snap.find((e) => e.id === "calendar.view" && e.title === "Week view")!;
    expect(week.keywords).toEqual(["calendar"]);
    expect(week.hint).toBe("W");
    expect(week.text).toBe("Week view");
    // A variant row shows the key binding that runs it (A24); a variant without one shows none.
    expect(snap.find((e) => e.title === "Day view")!.hint).toBe("D");
    expect(snap.find((e) => e.id === "calendar.setDays")!.hint).toBeUndefined();
    expect(snap.find((e) => e.id === "nav.inbox")!.hint).toBe("G I");
    expect(snap.find((e) => e.id === "calendar.setDays")!.keywords).toEqual([]);
    expect(commandSnapshot(stub(DEFS), false).find((e) => e.id === "app.palette")!.hint).toBe("Ctrl+K");
  });

  it("in another language the English title is among the words, whether made at module load or by the call (ADR 0098)", () => {
    __setCatalogForTests("ru", { Undo: "Отменить", "Week starts on {day}": "Неделя с {day}" });
    try {
      const rows = commandSnapshot(
        stub([
          { id: "app.undo", title: t("Undo"), keywords: ["назад"] },
          { id: "settings.weekStart", title: (a) => t("Week starts on {day}", { day: a as number }), variants: [1] },
        ]),
        true,
      );
      expect(rows.map((r) => [r.title, r.keywords])).toEqual([
        ["Отменить", ["назад", "Undo"]],
        ["Неделя с 1", ["Week starts on 1"]],
      ]);
    } finally {
      __setCatalogForTests("en", null);
    }
  });

  it("a variant whose title or availability throws is skipped, not fatal", () => {
    const snap = commandSnapshot(
      stub([
        { id: "a.one", title: () => { throw new Error("x"); }, variants: [{}] },
        { id: "a.two", title: "Two", variants: [{}], when: () => { throw new Error("y"); } },
        { id: "a.three", title: "Three" },
      ]),
      true,
    );
    expect(snap.map((e) => e.title)).toEqual(["Three"]);
  });
});

function entries(): CommandEntry[] {
  return commandSnapshot(stub(DEFS), true);
}

const LISTS = [
  { id: "inbox", text: "Inbox", color: "var(--pop-neutral-ink)", path: "" },
  { id: "l1", text: "Work", color: "var(--pop-blue-ink)", path: "" },
  { id: "l2", text: "Weekend", color: "var(--pop-green-ink)", path: "Home" },
];

const noTask = (): TaskInfo | undefined => undefined;

describe("rankRows", () => {
  it("empty query: up to 5 valid recent items, most recent first, then every command in registry order, no lists", () => {
    const tasks: Record<string, TaskInfo> = { t1: { id: "t1", title: "Buy milk", done: false, context: "Inbox" } };
    const r = rankRows(
      "",
      entries(),
      LISTS,
      [
        { type: "task", id: "t1" },
        { type: "command", id: "calendar.setDays", args: { n: 4 } }, // unavailable now
        { type: "command", id: "app.undo" }, // unavailable now
        { type: "list", id: "gone" }, // trashed or missing
        { type: "task", id: "gone" },
        { type: "command", id: "calendar.setDays", args: { n: 3 } },
        { type: "list", id: "l1" },
        { type: "command", id: "nav.inbox" },
        { type: "command", id: "app.palette" },
        { type: "command", id: "calendar.view", args: { view: "week" } }, // the sixth valid one
      ],
      (id) => tasks[id],
    );
    expect(r.recent.map((row) => [row.kind, row.id, row.title])).toEqual([
      ["task", "t1", "Buy milk"],
      ["command", "calendar.setDays", "3 days view"],
      ["list", "l1", "Work"],
      ["command", "nav.inbox", "Go to Inbox"],
      ["command", "app.palette", "Command palette"],
    ]);
    expect(r.recent).toHaveLength(MAX_RECENT_SHOWN);
    expect(r.commands.map((row) => row.title)).toEqual(entries().map((e) => e.title));
    expect(r.lists).toEqual([]);
  });

  it("a search-only command is left out of the empty list and found by a query, on its variant's own words", () => {
    const snapshot = commandSnapshot(
      stub([
        { id: "nav.settings", title: "Settings" },
        {
          id: "nav.settingsSection",
          title: (a) => `Settings: ${(a as { section: string }).section}`,
          variants: [{ section: "Calendar" }, { section: "Account" }],
          keywords: (a) => ((a as { section: string }).section === "Account" ? ["password"] : []),
          searchOnly: true,
        },
      ]),
      true,
    );
    expect(rankRows("", snapshot, [], [], noTask).commands.map((row) => row.title)).toEqual(["Settings"]);
    expect(rankRows("password", snapshot, [], [], noTask).commands.map((row) => row.title)).toEqual(["Settings: Account"]);
    expect(rankRows("settings", snapshot, [], [], noTask).commands.map((row) => row.title)).toEqual(["Settings", "Settings: Calendar", "Settings: Account"]);
  });

  it("a query ranks commands and lists, with the matched ranges; no recent section", () => {
    const r = rankRows("3 da", entries(), LISTS, [{ type: "command", id: "nav.inbox" }], noTask);
    expect(r.recent).toEqual([]);
    expect(r.commands[0]).toMatchObject({ kind: "command", id: "calendar.setDays", args: { n: 3 }, title: "3 days view" });
    expect(r.commands[0]!.kind === "command" && r.commands[0]!.match?.ranges).toEqual([
      [0, 1],
      [2, 4],
    ]);
    const l = rankRows("inb", entries(), LISTS, [], noTask);
    expect(l.lists.map((row) => row.id)).toEqual(["inbox"]);
    expect(l.lists[0]).toMatchObject({ kind: "list", title: "Inbox", color: "var(--pop-neutral-ink)" });
  });

  it("equal scores keep registry (or tree) order; a keyword finds a row", () => {
    const r = rankRows("week", entries(), LISTS, [], noTask);
    expect(r.commands.map((row) => row.title)).toEqual(["Week view", "Week starts on Monday", "Week starts on Sunday"]);
    expect(r.lists.map((row) => row.id)).toEqual(["l2"]);
    expect(rankRows("first", entries(), LISTS, [], noTask).commands.map((row) => row.title)).toEqual([
      "Week starts on Monday",
      "Week starts on Sunday",
    ]);
  });

  it("a recent item is boosted over an equal match", () => {
    const r = rankRows("week", entries(), LISTS, [{ type: "command", id: "settings.weekStart", args: { day: 7 } }], noTask);
    expect(r.commands.map((row) => row.title)).toEqual(["Week starts on Sunday", "Week view", "Week starts on Monday"]);
    const l = rankRows("w", entries(), LISTS, [{ type: "list", id: "l2" }], noTask);
    expect(l.lists.map((row) => row.id)).toEqual(["l2", "l1"]);
  });

  it("caps 8 commands and 5 lists with a query", () => {
    const many: Def[] = Array.from({ length: 12 }, (_, i) => ({ id: `x.c${i}`, title: `Zap ${i}` }));
    const lists = Array.from({ length: 9 }, (_, i) => ({ id: `l${i}`, text: `Zap list ${i}`, color: "", path: "" }));
    const r = rankRows("zap", commandSnapshot(stub(many), true), lists, [], noTask);
    expect(MAX_COMMANDS).toBe(8);
    expect(MAX_LISTS).toBe(5);
    expect(r.commands).toHaveLength(8);
    expect(r.lists).toHaveLength(5);
    expect(r.commands.map((row) => row.title)).toEqual(Array.from({ length: 8 }, (_, i) => `Zap ${i}`));
  });

  it("a blank query is the empty query", () => {
    const r = rankRows("   ", entries(), LISTS, [], noTask);
    expect(r.commands).toHaveLength(entries().length);
    expect(r.lists).toEqual([]);
  });
});

describe("lists and tasks from the engine", () => {
  const engine = () =>
    fakeEngine({
      lists: [
        list("inbox", { kind: ListKind.INBOX, name: "Inbox", sortKey: "a" }),
        list("w", { name: "Work", color: "blue", sortKey: "b" }),
        list("w1", { name: "Q4", color: "nope", parentId: "w", sortKey: "a" }),
        list("old", { name: "Old", sortKey: "c", deletedAt: ts(5) }),
      ],
      tasks: [
        task("p", { title: "Ship M4", listId: "w", status: TaskStatus.TODO }),
        task("c", { title: "Write tests", listId: "w", parentTaskId: "p", status: TaskStatus.DONE }),
        task("x", { title: "Trashed", listId: "w", deletedAt: ts(5) }),
        task("i", { title: "In inbox", listId: "inbox" }),
        task("b", { title: "Someday", listId: "w", status: TaskStatus.BACKLOG }),
        task("n", { title: "A thought", listId: "w", status: TaskStatus.NOTE }),
        task("k", { title: "Skipped", listId: "w", status: TaskStatus.WONT_DO }),
      ],
    });

  it("listSource: the Inbox first, then the live lists in tree order, with the hue's ink and the path", () => {
    expect(listSource(engine())).toEqual([
      { id: "inbox", text: "Inbox", color: "var(--pop-neutral-ink)", path: "" },
      { id: "w", text: "Work", color: "var(--pop-blue-ink)", path: "" },
      { id: "w1", text: "Q4", color: "var(--pop-neutral-ink)", path: "Work" },
    ]);
  });

  it("taskInfo: a live task's title, done flag and context (its list; a subtask's parent too)", () => {
    const e = engine();
    expect(taskInfo(e, "p")).toEqual({ id: "p", title: "Ship M4", done: false, context: "Work" });
    expect(taskInfo(e, "c")).toEqual({ id: "c", title: "Write tests", done: true, context: "Work › Ship M4" });
    expect(taskInfo(e, "i")).toEqual({ id: "i", title: "In inbox", done: false, context: "Inbox" });
    // A backlog task is marked (M5a A17).
    expect(taskInfo(e, "b")).toEqual({ id: "b", title: "Someday", done: false, context: "Work", backlog: true });
    expect(taskInfo(e, "x")).toBeUndefined();
    expect(taskInfo(e, "missing")).toBeUndefined();
  });

  it("taskInfo: strips markdown link syntax and escapes from title and parent context", () => {
    const e = fakeEngine({
      lists: [list("w", { name: "Work", color: "blue", sortKey: "a" })],
      tasks: [
        task("p", { title: "[Parent\\. Site](https://parent.example)", listId: "w" }),
        task("c", { title: "Read [Millco — Partner\\. Remote](https://bymillco.com/)", listId: "w", parentTaskId: "p" }),
      ],
    });
    expect(taskInfo(e, "c")).toEqual({
      id: "c",
      title: "Read Millco — Partner. Remote",
      done: false,
      context: "Work › Parent. Site",
    });
  });

  it("taskInfo: a note is open (never done) and marked, and so is its row, hit or recent (notes spec §5.2)", () => {
    const e = engine();
    expect(taskInfo(e, "n")).toEqual({ id: "n", title: "A thought", done: false, context: "Work", note: true });
    const rows = taskRows({ open: [{ id: "n" }, { id: "p" }], done: [{ id: "c" }] }, (id) => taskInfo(e, id));
    expect(rows.map((r) => [r.id, r.done, r.note])).toEqual([["n", false, true], ["p", false, undefined], ["c", true, undefined]]);
    const recent = rankRows("", [], [], [{ type: "task", id: "n" }], (id) => taskInfo(e, id));
    expect(recent.recent).toEqual([{ kind: "task", id: "n", title: "A thought", done: false, context: "Work", note: true }]);
  });

  it("taskInfo: a won't-do task is closed (done) and marked wontDo, and so is its row, hit or recent (Won't do 2026-11-22)", () => {
    const e = engine();
    expect(taskInfo(e, "k")).toEqual({ id: "k", title: "Skipped", done: true, context: "Work", wontDo: true });
    expect(taskInfo(e, "c")!.wontDo).toBeUndefined();
    const rows = taskRows({ open: [{ id: "p" }], done: [{ id: "k" }, { id: "c" }] }, (id) => taskInfo(e, id));
    expect(rows.map((r) => [r.id, r.done, r.wontDo])).toEqual([["p", false, undefined], ["k", true, true], ["c", true, undefined]]);
    const recent = rankRows("", [], [], [{ type: "task", id: "k" }], (id) => taskInfo(e, id));
    expect(recent.recent).toEqual([{ kind: "task", id: "k", title: "Skipped", done: true, context: "Work", wontDo: true }]);
  });

  it("taskRows: live hits only, open before done (by the live task), the worker's order within each, at most 20", () => {
    const info: Record<string, TaskInfo> = {
      a: { id: "a", title: "A", done: true, context: "" },
      b: { id: "b", title: "B", done: false, context: "" },
      c: { id: "c", title: "C", done: true, context: "" },
      d: { id: "d", title: "D", done: false, context: "" },
      e: { id: "e", title: "E", done: true, context: "" }, // an open hit completed since the answer
    };
    const rows = taskRows({ open: [{ id: "b" }, { id: "gone" }, { id: "e" }, { id: "d" }], done: [{ id: "a" }, { id: "c" }] }, (id) => info[id]);
    expect(rows.map((r) => r.id)).toEqual(["b", "d", "e", "a", "c"]);
    expect(rows[0]).toEqual({ kind: "task", id: "b", title: "B", done: false, context: "" });
    // The backlog mark is carried to the row.
    const marked = taskRows({ open: [{ id: "k" }], done: [] }, (id) => ({ id, title: "K", done: false, context: "", backlog: true }));
    expect(marked[0]).toEqual({ kind: "task", id: "k", title: "K", done: false, context: "", backlog: true });
    expect(MAX_TASKS).toBe(20);
    const many = (p: string, n: number) => Array.from({ length: n }, (_, i) => ({ id: `${p}${i}` }));
    const mixed = taskRows({ open: many("o", 15), done: many("d", 15) }, (id) => ({ id, title: id, done: id.startsWith("d"), context: "" }));
    expect(mixed).toHaveLength(20);
    expect(mixed.map((r) => r.id).slice(14, 16)).toEqual(["o14", "d0"]);
  });
});

describe("highlight", () => {
  it("splits a title into plain and matched (bold) parts", () => {
    expect(highlight("3 days view", [[0, 1], [2, 4]])).toEqual([
      { text: "3", bold: true },
      { text: " ", bold: false },
      { text: "da", bold: true },
      { text: "ys view", bold: false },
    ]);
    expect(highlight("Inbox", [])).toEqual([{ text: "Inbox", bold: false }]);
    expect(highlight("Inbox", undefined)).toEqual([{ text: "Inbox", bold: false }]);
    expect(highlight("Inbox", [[0, 5]])).toEqual([{ text: "Inbox", bold: true }]);
  });
});

describe("paletteGroupOf and groupCommands", () => {
  it("maps command id prefixes to domain groups and partitions rows in PALETTE_GROUPS order", () => {
    expect(paletteGroupOf("app.undo")).toBe("General");
    expect(paletteGroupOf("nav.inbox")).toBe("Navigation");
    expect(paletteGroupOf("goal.open")).toBe("Goals");
    expect(paletteGroupOf("calendar.today")).toBe("Calendar");
    expect(paletteGroupOf("sidebar.toggleHidden")).toBe("Sidebar");
    expect(paletteGroupOf("task.new")).toBe("Tasks");
    expect(paletteGroupOf("settings.weekStart")).toBe("Settings");
    expect(paletteGroupOf("theme.pick")).toBe("Settings");

    const sections = groupCommands([
      { kind: "command", id: "calendar.today", title: "Go to today", context: "Calendar" },
      { kind: "command", id: "goal.new", title: "New goal", context: "Goals" },
      { kind: "command", id: "calendar.view", title: "Day view", context: "Calendar" },
      { kind: "command", id: "nav.inbox", title: "Go to Inbox", context: "Navigation" },
    ]);
    expect(sections.map((s) => [s.label, s.rows.map((r) => r.title)])).toEqual([
      ["Navigation", ["Go to Inbox"]],
      ["Calendar", ["Go to today", "Day view"]],
      ["Goals", ["New goal"]],
    ]);
  });
});
