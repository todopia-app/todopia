import { describe, expect, it } from "vitest";
import { createRegistry, normalizeShortcut } from "./registry";
import type { AnyCommand, Command } from "./types";

const stub = (id: AnyCommand["id"], shortcut?: string): AnyCommand =>
  ({ id, title: id, shortcut, run: () => null }) as AnyCommand;

/** A command with key bindings (ADR 0015) and no plain shortcut. */
const bound = (id: AnyCommand["id"], ...keys: string[]): AnyCommand =>
  ({ id, title: id, keys: keys.map((shortcut) => ({ shortcut, title: shortcut, args: () => ({}) })), run: () => null }) as unknown as AnyCommand;

describe("createRegistry", () => {
  it("returns a registered command by id", () => {
    const undo = stub("app.undo", "mod+z");
    const reg = createRegistry([undo, stub("task.new", "c")]);
    expect(reg.get("app.undo")).toBe(undo);
    expect(reg.get("app.redo")).toBeUndefined();
    expect(reg.all().map((c) => c.id)).toEqual(["app.undo", "task.new"]);
  });

  it("throws on a duplicate id", () => {
    expect(() => createRegistry([stub("app.undo"), stub("app.undo")])).toThrow(/app\.undo/);
  });

  it("throws on a duplicate shortcut", () => {
    expect(() => createRegistry([stub("app.undo", "mod+z"), stub("app.redo", "mod+z")])).toThrow(
      /mod\+z/,
    );
  });

  it("treats shortcuts that differ only in modifier order as duplicates", () => {
    expect(() =>
      createRegistry([stub("app.undo", "shift+mod+z"), stub("app.redo", "mod+shift+Z")]),
    ).toThrow(/shortcut/);
  });

  it("throws on a malformed shortcut", () => {
    expect(() => createRegistry([stub("app.undo", "cmd+z")])).toThrow(/cmd\+z/);
    expect(() => createRegistry([stub("app.undo", "mod+")])).toThrow();
  });

  it("normalizes a sequence and a symbol key", () => {
    expect(normalizeShortcut("g i")).toBe("g i");
    expect(normalizeShortcut("G I")).toBe("g i");
    expect(normalizeShortcut("?")).toBe("?");
    expect(normalizeShortcut("mod+/")).toBe("mod+/");
  });

  it("throws on shift with a symbol key", () => {
    expect(() => normalizeShortcut("shift+?")).toThrow(/shift\+\?/);
    expect(() => createRegistry([stub("app.undo", "shift+mod+/")])).toThrow();
  });

  it("throws on a malformed sequence", () => {
    expect(() => normalizeShortcut("mod+g i")).toThrow();
    expect(() => normalizeShortcut("g mod+i")).toThrow();
    expect(() => normalizeShortcut("shift+g i")).toThrow();
    expect(() => normalizeShortcut("g i j")).toThrow();
    expect(() => normalizeShortcut("g  i")).toThrow();
    expect(() => normalizeShortcut("g ")).toThrow();
    expect(() => normalizeShortcut(" g")).toThrow();
  });

  it("throws when a sequence starts with a single-key shortcut, in either order", () => {
    expect(() => createRegistry([stub("task.new", "g"), stub("nav.home", "g i")])).toThrow(/"g"/);
    expect(() => createRegistry([stub("nav.home", "g i"), stub("task.new", "g")])).toThrow(/"g"/);
  });

  it("allows sequences that share a prefix and modified keys on the prefix", () => {
    expect(() =>
      createRegistry([stub("nav.home", "g i"), stub("nav.calendar", "g c"), stub("app.undo", "mod+g")]),
    ).not.toThrow();
  });

  it("throws on a duplicate sequence", () => {
    expect(() => createRegistry([stub("nav.home", "g i"), stub("nav.calendar", "G I")])).toThrow(
      /g i/,
    );
  });

  it("normalizes the named key Space", () => {
    expect(normalizeShortcut("Space")).toBe("Space");
    expect(normalizeShortcut("shift+Space")).toBe("shift+Space");
  });
});

describe("createRegistry: key bindings (ADR 0015)", () => {
  it("accepts bindings unique together with every plain shortcut", () => {
    expect(() =>
      createRegistry([stub("task.new", "c"), bound("task.setPriority", "1", "2"), bound("task.delete", "Backspace", "Delete")]),
    ).not.toThrow();
  });

  it("throws on a binding that duplicates a plain shortcut, in either order, naming both ids", () => {
    expect(() => createRegistry([stub("task.new", "c"), bound("task.setPriority", "C")])).toThrow(
      'commands: duplicate shortcut "c" (task.new, task.setPriority)',
    );
    expect(() => createRegistry([bound("task.setPriority", "c"), stub("task.new", "c")])).toThrow(
      'commands: duplicate shortcut "c" (task.setPriority, task.new)',
    );
  });

  it("two commands may share a key binding (ADR 0039)", () => {
    expect(() => createRegistry([bound("task.delete", "Backspace"), bound("list.delete", "Backspace")])).not.toThrow();
  });

  it("a plain shortcut still collides with a key binding", () => {
    expect(() => createRegistry([stub("task.new", "x"), bound("task.setPriority", "x")])).toThrow('duplicate shortcut "x"');
    expect(() => createRegistry([bound("task.delete", "x"), bound("list.delete", "x"), stub("task.new", "x")])).toThrow(
      'duplicate shortcut "x"',
    );
  });

  it("throws on a command's own repeated binding", () => {
    expect(() => createRegistry([bound("task.setPriority", "alt+ArrowUp", "alt+ArrowUp")])).toThrow(/duplicate shortcut/);
  });

  it("a sequence still may not start with a shared key", () => {
    expect(() =>
      createRegistry([bound("task.delete", "g"), bound("list.delete", "g"), stub("nav.inbox", "g i")]),
    ).toThrow(/starts with the shortcut "g"/);
  });

  it("throws on a sequence in keys", () => {
    expect(() => createRegistry([bound("calendar.view", "g d")])).toThrow(
      'commands: key binding "g d" of calendar.view is a sequence',
    );
  });

  it("throws on a malformed binding and on a sequence that starts with a binding's key", () => {
    expect(() => createRegistry([bound("task.setPriority", "cmd+1")])).toThrow(/cmd\+1/);
    expect(() => createRegistry([bound("calendar.view", "g"), stub("nav.inbox", "g i")])).toThrow(/"g"/);
  });

  it("the type refuses keys on a void command (it uses shortcut)", () => {
    const voidWithKeys: Command<"calendar.today"> = {
      id: "calendar.today",
      title: "Go to today",
      // @ts-expect-error a binding's args can never resolve for a void command
      keys: [{ shortcut: "t", title: "Go to today", args: () => undefined }],
      run: () => null,
    };
    const argful: Command<"calendar.view"> = {
      id: "calendar.view",
      title: "View",
      keys: [{ shortcut: "d", title: "Day view", args: () => ({ view: "day" }) }],
      run: () => null,
    };
    expect([voidWithKeys.id, argful.keys?.length]).toEqual(["calendar.today", 1]);
  });
});

