import { describe, expect, it } from "vitest";
import type { CommandId } from "../../commands";
import { groupOf, shortcutGroups, type SheetSource } from "./groups";

// The cheat sheet's groups (spec M4a §6, M4c §8): General (app.*, account.*, other prefixes),
// Navigation (nav.*), Calendar (calendar.*), Tasks (task.*, list.*, tag.*); registry order within a
// group; one row per key binding, bindings of one command with the same title merged.

type Def = {
  id: string;
  shortcut?: string;
  /** A function title needs its arguments (it throws without them). */
  title?: string | ((a: unknown) => string);
  internal?: boolean;
  unavailable?: boolean;
  keys?: Array<{ shortcut: string; title: string; args?: unknown }>;
};

/** A stand-in for the runner's `ids` / `meta` / `title` / `available` / `bindings`. */
function stub(defs: Def[]): SheetSource {
  const get = (id: CommandId) => defs.find((x) => x.id === id)!;
  return {
    ids: () => defs.map((d) => d.id as CommandId),
    meta: (id) => ({ shortcut: get(id).shortcut, internal: get(id).internal }),
    title: ((id: CommandId, a?: unknown) => {
      const t = get(id).title;
      if (t === undefined) throw new Error("no title");
      return typeof t === "string" ? t : t(a);
    }) as SheetSource["title"],
    available: ((id: CommandId) => !get(id).unavailable) as unknown as SheetSource["available"],
    bindings: (id) => (get(id).keys ?? []).map((k) => ({ shortcut: k.shortcut, title: k.title, args: () => k.args })),
  };
}

describe("groupOf", () => {
  it("groups by id prefix", () => {
    expect(groupOf("app.undo")).toBe("General");
    expect(groupOf("account.signOut")).toBe("General");
    expect(groupOf("settings.weekStart")).toBe("General");
    expect(groupOf("sidebar.groupBy")).toBe("General");
    expect(groupOf("nav.inbox")).toBe("Navigation");
    expect(groupOf("calendar.today")).toBe("Calendar");
    expect(groupOf("task.new")).toBe("Tasks");
    expect(groupOf("list.reveal")).toBe("Tasks");
    expect(groupOf("tag.rename")).toBe("Tasks");
  });
});

describe("shortcutGroups", () => {
  it("only commands with a key, grouped in the fixed order, registry order within, keys formatted", () => {
    const s = stub([
      { id: "task.new", shortcut: "c", title: "New task" },
      { id: "app.undo", shortcut: "mod+z", title: "Undo" },
      { id: "calendar.today", shortcut: "t", title: "Go to today" },
      { id: "calendar.zoomIn", title: "Zoom in" },
      { id: "nav.inbox", shortcut: "g i", title: "Go to Inbox" },
      { id: "app.shortcuts", shortcut: "?", title: "Keyboard shortcuts" },
      { id: "nav.calendar", shortcut: "g c", title: "Go to calendar" },
      { id: "app.redo", shortcut: "shift+mod+z", title: "Redo" },
    ]);
    expect(shortcutGroups(s, true)).toEqual([
      {
        name: "General",
        rows: [
          { id: "app.undo", title: "Undo", keys: ["⌘Z"] },
          { id: "app.shortcuts", title: "Keyboard shortcuts", keys: ["?"] },
          { id: "app.redo", title: "Redo", keys: ["⇧⌘Z"] },
        ],
      },
      {
        name: "Navigation",
        rows: [
          { id: "nav.inbox", title: "Go to Inbox", keys: ["G I"] },
          { id: "nav.calendar", title: "Go to calendar", keys: ["G C"] },
        ],
      },
      { name: "Calendar", rows: [{ id: "calendar.today", title: "Go to today", keys: ["T"] }] },
      { name: "Tasks", rows: [{ id: "task.new", title: "New task", keys: ["C"] }] },
    ]);
    expect(shortcutGroups(s, false)[0]!.rows[0]!.keys).toEqual(["Ctrl+Z"]);
  });

  it("lists every key binding in its command's group, merging a command's bindings with the same title", () => {
    const s = stub([
      { id: "calendar.today", shortcut: "t", title: "Go to today" },
      {
        id: "calendar.view",
        keys: [
          { shortcut: "d", title: "Day view" },
          { shortcut: "w", title: "Week view" },
          { shortcut: "m", title: "3 days view" },
        ],
      },
      {
        id: "task.delete",
        keys: [
          { shortcut: "Backspace", title: "Delete task" },
          { shortcut: "Delete", title: "Delete task" },
        ],
      },
    ]);
    expect(shortcutGroups(s, true)).toEqual([
      {
        name: "Calendar",
        rows: [
          { id: "calendar.today", title: "Go to today", keys: ["T"] },
          { id: "calendar.view", title: "Day view", keys: ["D"] },
          { id: "calendar.view", title: "Week view", keys: ["W"] },
          { id: "calendar.view", title: "3 days view", keys: ["M"] },
        ],
      },
      { name: "Tasks", rows: [{ id: "task.delete", title: "Delete task", keys: ["⌫", "⌦"] }] },
    ]);
    expect(shortcutGroups(s, false)[1]!.rows[0]!.keys).toEqual(["Backspace", "Del"]);
  });

  it("drops empty groups, internal commands and a command without a key row", () => {
    const s = stub([
      { id: "task.new", shortcut: "c", title: "New task" },
      { id: "task.weird", shortcut: "x" },
      { id: "list.trash", shortcut: "y", title: "Trash", internal: true },
    ]);
    expect(shortcutGroups(s, true)).toEqual([{ name: "Tasks", rows: [{ id: "task.new", title: "New task", keys: ["C"] }] }]);
  });

  it("titles a binding by the command for its arguments when they resolve and are available, else by its own title", () => {
    const needs = (a: unknown) => {
      if (a === undefined) throw new Error("needs arguments");
      return `Priority ${(a as { priority: number }).priority}`;
    };
    const s = stub([
      { id: "task.setPriority", title: needs, keys: [{ shortcut: "1", title: "Priority: High", args: { id: "t1", priority: 3 } }, { shortcut: "3", title: "Priority: Low" }] },
      { id: "task.shift", title: needs, unavailable: true, keys: [{ shortcut: "shift+ArrowUp", title: "Move earlier", args: { id: "t1", priority: 0 } }] },
      { id: "task.open", title: needs, shortcut: "o" },
    ]);
    expect(shortcutGroups(s, true)).toEqual([
      {
        name: "Tasks",
        rows: [
          { id: "task.setPriority", title: "Priority 3", keys: ["1"] },
          { id: "task.setPriority", title: "Priority: Low", keys: ["3"] },
          { id: "task.shift", title: "Move earlier", keys: ["⇧↑"] },
        ],
      },
    ]);
  });
});
