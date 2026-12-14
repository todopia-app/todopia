import { describe, expect, it } from "vitest";
import { createKeymap, inTextField, isApplePlatform, matchesShortcut, selecting, toggleKey, type KeyEventLike, type KeyMatch } from "./keymap";
import { createRegistry } from "./registry";
import type { AnyCommand } from "./types";

const stub = (id: AnyCommand["id"], shortcut: string): AnyCommand =>
  ({ id, title: id, shortcut, run: () => null }) as AnyCommand;

const reg = createRegistry([
  stub("task.new", "c"),
  stub("app.undo", "mod+z"),
  stub("app.redo", "shift+mod+z"),
  stub("nav.home", "g i"),
  stub("nav.calendar", "g c"),
  stub("calendar.zoomIn", "d"),
  stub("calendar.today", "?"),
  stub("calendar.zoomOut", "mod+/"),
]);

/**
 * A duck-typed element: `closest` matches only the selectors listed in `inside`, `matches` only
 * those listed in `is` (each part of a selector list is compared as written).
 */
function el(o: {
  tagName?: string;
  type?: string;
  isContentEditable?: boolean;
  value?: string;
  attrs?: string[];
  inside?: string[];
  is?: string[];
}) {
  const any = (sel: string, list: string[] | undefined) => sel.split(",").some((s) => (list ?? []).includes(s.trim()));
  return {
    tagName: o.tagName ?? "DIV",
    type: o.type,
    isContentEditable: o.isContentEditable ?? false,
    value: o.value,
    hasAttribute: (a: string) => (o.attrs ?? []).includes(a),
    closest: (sel: string) => (any(sel, o.inside) ? {} : null),
    matches: (sel: string) => any(sel, o.is),
  };
}

function key(k: string, over: Partial<KeyEventLike> = {}): KeyEventLike {
  return {
    key: k,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    target: el({ tagName: "BODY" }),
    ...over,
  };
}

/** The matched id (the `{id}` of a `KeyMatch` unwrapped), or the other answer as is. */
function unwrap(r: KeyMatch): string | undefined {
  return typeof r === "object" ? r.id : r;
}
function plain(km: ReturnType<typeof createKeymap>) {
  return { match: (e: KeyEventLike) => unwrap(km.match(e)), reset: () => km.reset() };
}

const apple = plain(createKeymap(reg, true));
const other = plain(createKeymap(reg, false));

describe("keymap", () => {
  it("matches a single key", () => {
    expect(apple.match(key("c"))).toBe("task.new");
    expect(apple.match(key("C", { shiftKey: true }))).toBeUndefined();
    expect(apple.match(key("x"))).toBeUndefined();
  });

  it("mod is metaKey on Apple platforms and ctrlKey elsewhere", () => {
    expect(apple.match(key("z", { metaKey: true }))).toBe("app.undo");
    expect(apple.match(key("z", { ctrlKey: true }))).toBeUndefined();
    expect(other.match(key("z", { ctrlKey: true }))).toBe("app.undo");
    expect(other.match(key("z", { metaKey: true }))).toBeUndefined();
  });

  it("requires the exact modifier set", () => {
    expect(apple.match(key("Z", { metaKey: true, shiftKey: true }))).toBe("app.redo");
    expect(apple.match(key("z", { metaKey: true, ctrlKey: true }))).toBeUndefined();
    expect(apple.match(key("z", { metaKey: true, altKey: true }))).toBeUndefined();
    expect(apple.match(key("c", { metaKey: true }))).toBeUndefined();
  });

  it("ignores single keys in a text field", () => {
    expect(apple.match(key("c", { target: el({ tagName: "INPUT" }) }))).toBeUndefined();
    expect(apple.match(key("c", { target: el({ tagName: "TEXTAREA" }) }))).toBeUndefined();
    expect(apple.match(key("c", { target: el({ tagName: "SELECT" }) }))).toBeUndefined();
    expect(apple.match(key("c", { target: el({ isContentEditable: true }) }))).toBeUndefined();
  });

  it("every input that takes keys counts as a text field; only the click-only types do not", () => {
    const keyed = [undefined, "", "text", "search", "email", "password", "url", "tel", "number", "date", "time", "datetime-local", "month", "week", "range", "color", "DATE"];
    for (const type of keyed) {
      const target = el({ tagName: "INPUT", type, value: "" });
      expect(apple.match(key("c", { target })), `type ${type}`).toBeUndefined();
      expect(apple.match(key("z", { metaKey: true, target })), `type ${type}`).toBeUndefined();
    }
    for (const type of ["checkbox", "radio", "button", "submit", "reset", "file", "image", "hidden"]) {
      const target = el({ tagName: "INPUT", type });
      expect(apple.match(key("z", { metaKey: true, target })), `type ${type}`).toBe("app.undo");
      expect(apple.match(key("c", { target })), `type ${type}`).toBe("task.new");
    }
  });

  it("leaves mod+z and shift+mod+z to the browser in a text field", () => {
    const target = el({ tagName: "INPUT", value: "" });
    expect(apple.match(key("z", { metaKey: true, target }))).toBeUndefined();
    expect(apple.match(key("z", { metaKey: true, shiftKey: true, target }))).toBeUndefined();
  });

  it("lets mod+z through in an empty field marked data-app-undo", () => {
    const empty = el({ tagName: "INPUT", value: "", attrs: ["data-app-undo"] });
    expect(apple.match(key("z", { metaKey: true, target: empty }))).toBe("app.undo");
    expect(apple.match(key("z", { metaKey: true, shiftKey: true, target: empty }))).toBe(
      "app.redo",
    );
    expect(apple.match(key("c", { target: empty }))).toBeUndefined();
    const typed = el({ tagName: "INPUT", value: "x", attrs: ["data-app-undo"] });
    expect(apple.match(key("z", { metaKey: true, target: typed }))).toBeUndefined();
  });

  it("ignores shortcuts inside an open dialog or menu", () => {
    const inDialog = el({ tagName: "BUTTON", inside: ["[role=dialog]"] });
    expect(apple.match(key("c", { target: inDialog }))).toBeUndefined();
    expect(apple.match(key("z", { metaKey: true, target: inDialog }))).toBeUndefined();
    const inMenu = el({ tagName: "BUTTON", inside: ["[role=menu]"] });
    expect(apple.match(key("c", { target: inMenu }))).toBeUndefined();
  });

  it("lets mod+z through for a non-field control inside an element marked data-app-undo", () => {
    const inEditor = el({ tagName: "BUTTON", inside: ["[role=dialog]", "[data-app-undo]"] });
    expect(apple.match(key("z", { metaKey: true, target: inEditor }))).toBe("app.undo");
    expect(apple.match(key("z", { metaKey: true, shiftKey: true, target: inEditor }))).toBe(
      "app.redo",
    );
    // Other shortcuts stay ignored inside the dialog.
    expect(apple.match(key("c", { target: inEditor }))).toBeUndefined();
    // A text field inside the marked element keeps native text undo.
    const field = el({
      tagName: "TEXTAREA",
      value: "x",
      inside: ["[role=dialog]", "[data-app-undo]"],
    });
    expect(apple.match(key("z", { metaKey: true, target: field }))).toBeUndefined();
    const editable = el({
      isContentEditable: true,
      inside: ["[role=dialog]", "[data-app-undo]"],
    });
    expect(apple.match(key("z", { metaKey: true, target: editable }))).toBeUndefined();
    // A control in a dialog without the marker keeps native undo.
    const plain = el({ tagName: "BUTTON", inside: ["[role=dialog]"] });
    expect(apple.match(key("z", { metaKey: true, target: plain }))).toBeUndefined();
  });

  it("ignores composing key events", () => {
    expect(apple.match(key("c", { isComposing: true }))).toBeUndefined();
  });

  it("tolerates a target that is not an element", () => {
    expect(apple.match(key("c", { target: null }))).toBe("task.new");
    expect(apple.match(key("c", { target: {} }))).toBe("task.new");
  });
});

describe("keymap layouts and symbols", () => {
  const km = () => createKeymap(reg, true);
  it("reads letters from the code on a non-Latin layout", () => {
    expect(unwrap(km().match(key("с", { code: "KeyC" })))).toBe("task.new");
    expect(unwrap(km().match(key("в", { code: "KeyD" })))).toBe("calendar.zoomIn");
    expect(unwrap(km().match(key("я", { code: "KeyZ", metaKey: true })))).toBe("app.undo");
    expect(unwrap(km().match(key("Я", { code: "KeyZ", metaKey: true, shiftKey: true })))).toBe(
      "app.redo",
    );
  });

  it("builds shift+c from an upper-case non-Latin letter", () => {
    const only = createKeymap(createRegistry([stub("task.new", "shift+c")]), true);
    expect(unwrap(only.match(key("С", { code: "KeyC", shiftKey: true })))).toBe("task.new");
    expect(only.match(key("с", { code: "KeyC" }))).toBeUndefined();
  });

  it("reads digits from the code, and gives no key for any other code", () => {
    const d = createKeymap(createRegistry([stub("task.new", "1"), stub("app.undo", "mod+2")]), true);
    expect(unwrap(d.match(key("№", { code: "Digit1" })))).toBe("task.new");
    expect(unwrap(d.match(key("1", { code: "Digit1" })))).toBe("task.new");
    expect(unwrap(d.match(key("@", { code: "Digit2", metaKey: true })))).toBeUndefined();
    expect(unwrap(d.match(key("ё", { code: "Backquote" })))).toBeUndefined();
    expect(unwrap(d.match(key("ж", { code: "Semicolon" })))).toBeUndefined();
    expect(unwrap(d.match(key("с", { code: "" })))).toBeUndefined();
    expect(unwrap(d.match(key("с")))).toBeUndefined();
  });

  it("reads `]` from BracketRight on a non-Latin layout (a Russian `ъ`), and from the character on a Latin one", () => {
    const k = createKeymap(createRegistry([stub("sidebar.toggleHidden", "]")]), true);
    expect(unwrap(k.match(key("ъ", { code: "BracketRight" })))).toBe("sidebar.toggleHidden");
    expect(unwrap(k.match(key("Ъ", { code: "BracketRight", shiftKey: true })))).toBe("sidebar.toggleHidden");
    expect(unwrap(k.match(key("]", { code: "BracketRight" })))).toBe("sidebar.toggleHidden");
    expect(unwrap(k.match(key("]", { code: "Digit9" })))).toBe("sidebar.toggleHidden"); // AltGr+9 on a German layout
    expect(k.match(key("ъ", { code: "BracketLeft" }))).toBeUndefined();
  });

  it("uses an ASCII key as is, whatever the code (a Latin layout keeps its letters)", () => {
    expect(unwrap(km().match(key("z", { code: "KeyY", metaKey: true })))).toBe("app.undo");
    expect(km().match(key("y", { code: "KeyZ", metaKey: true }))).toBeUndefined();
    expect(unwrap(km().match(key("c", { code: "KeyQ" })))).toBe("task.new");
  });

  it("matches a symbol key by its character, with or without shift", () => {
    expect(unwrap(km().match(key("?", { code: "Slash", shiftKey: true })))).toBe("calendar.today");
    expect(unwrap(km().match(key("?", { code: "Digit7", shiftKey: true })))).toBe("calendar.today");
    expect(unwrap(km().match(key("?")))).toBe("calendar.today");
    expect(unwrap(km().match(key("/", { metaKey: true, code: "Slash" })))).toBe("calendar.zoomOut");
    expect(unwrap(km().match(key("/", { metaKey: true, shiftKey: true })))).toBe("calendar.zoomOut");
  });

  it("still keeps shift for a letter", () => {
    expect(km().match(key("C", { shiftKey: true }))).toBeUndefined();
  });
});

describe("keymap sequences", () => {
  const body = el({ tagName: "BODY" });
  const at = (t: number, k: string, over: Partial<KeyEventLike> = {}) => key(k, { timeStamp: t, ...over });

  it("completes a sequence and answers pending for its first key", () => {
    const km = createKeymap(reg, true);
    expect(km.match(at(100, "g"))).toBe("pending");
    expect(km.match(at(200, "i"))).toEqual({ id: "nav.home" });
    expect(km.match(at(300, "g"))).toBe("pending");
    expect(km.match(at(400, "c"))).toEqual({ id: "nav.calendar" });
  });

  it("is done after the sequence: the second key alone is a plain key again", () => {
    const km = createKeymap(reg, true);
    km.match(at(100, "g"));
    km.match(at(200, "i"));
    expect(km.match(at(300, "i"))).toBeUndefined();
    expect(km.match(at(400, "c"))).toEqual({ id: "task.new" });
  });

  it("lives 1000 ms by timeStamp", () => {
    const km = createKeymap(reg, true);
    expect(km.match(at(1000, "g"))).toBe("pending");
    expect(km.match(at(2000, "i"))).toEqual({ id: "nav.home" });
    expect(km.match(at(5000, "g"))).toBe("pending");
    expect(km.match(at(6001, "i"))).toBeUndefined();
    // The expired prefix is gone: a lone `c` after it is the plain command.
    expect(km.match(at(7000, "g"))).toBe("pending");
    expect(km.match(at(8500, "c"))).toEqual({ id: "task.new" });
  });

  it("uses performance.now() when the event has no timeStamp", () => {
    const km = createKeymap(reg, true);
    expect(km.match(key("g"))).toBe("pending");
    expect(km.match(key("i"))).toEqual({ id: "nav.home" });
  });

  it("consumes Escape that ends a pending prefix", () => {
    const km = createKeymap(reg, true);
    expect(km.match(at(100, "g"))).toBe("pending");
    expect(km.match(at(200, "Escape"))).toBe("consumed");
    expect(km.match(at(300, "i"))).toBeUndefined();
    // Without a prefix Escape is not ours.
    expect(km.match(at(400, "Escape"))).toBeUndefined();
  });

  it("matches the second key alone when it does not complete a sequence", () => {
    const km = createKeymap(reg, true);
    expect(km.match(at(100, "g"))).toBe("pending");
    expect(km.match(at(200, "d"))).toEqual({ id: "calendar.zoomIn" });
    expect(km.match(at(300, "g"))).toBe("pending");
    expect(km.match(at(400, "x"))).toBeUndefined();
    // g g: the second g starts a new prefix.
    expect(km.match(at(500, "g"))).toBe("pending");
    expect(km.match(at(600, "g"))).toBe("pending");
    expect(km.match(at(700, "i"))).toEqual({ id: "nav.home" });
  });

  it("a modifier-only keydown neither completes nor drops the prefix", () => {
    const km = createKeymap(reg, true);
    expect(km.match(at(100, "g"))).toBe("pending");
    for (const k of ["Shift", "Meta", "Control", "Alt"]) {
      expect(km.match(at(150, k, { shiftKey: k === "Shift", metaKey: k === "Meta" }))).toBeUndefined();
    }
    expect(km.match(at(200, "i"))).toEqual({ id: "nav.home" });
  });

  it("a modified second key does not complete a sequence", () => {
    const km = createKeymap(reg, true);
    expect(km.match(at(100, "g"))).toBe("pending");
    expect(km.match(at(200, "i", { metaKey: true }))).toBeUndefined();
    expect(km.match(at(300, "i"))).toBeUndefined();
  });

  it("works on a non-Latin layout through the code", () => {
    const km = createKeymap(reg, true);
    expect(km.match(at(100, "п", { code: "KeyG" }))).toBe("pending");
    expect(km.match(at(200, "ш", { code: "KeyI" }))).toEqual({ id: "nav.home" });
  });

  it("never starts in a text field, a dialog or a menu", () => {
    const km = createKeymap(reg, true);
    expect(km.match(at(100, "g", { target: el({ tagName: "INPUT" }) }))).toBeUndefined();
    expect(km.match(at(150, "i", { target: body }))).toBeUndefined();
    expect(km.match(at(200, "g", { target: el({ tagName: "BUTTON", inside: ["[role=dialog]"] }) }))).toBeUndefined();
    expect(km.match(at(300, "g", { target: el({ tagName: "BUTTON", inside: ["[role=menu]"] }) }))).toBeUndefined();
    expect(km.match(at(350, "i", { target: body }))).toBeUndefined();
  });

  it("drops a pending prefix when the second key lands in a text field or an overlay", () => {
    const km = createKeymap(reg, true);
    expect(km.match(at(100, "g"))).toBe("pending");
    expect(km.match(at(200, "i", { target: el({ tagName: "INPUT" }) }))).toBeUndefined();
    expect(km.match(at(300, "i"))).toBeUndefined();
    expect(km.match(at(400, "g"))).toBe("pending");
    const dlg = el({ tagName: "DIV", inside: ["[role=dialog]"] });
    expect(km.match(at(500, "i", { target: dlg }))).toBeUndefined();
    expect(km.match(at(600, "i"))).toBeUndefined();
  });

  it("a prefix dropped by a guarded target does not swallow the key: it is matched on its own", () => {
    const km = createKeymap(reg, true);
    const inEditor = el({ tagName: "BUTTON", inside: ["[role=dialog]", "[data-app-undo]"] });
    expect(km.match(at(100, "g"))).toBe("pending");
    expect(km.match(at(200, "z", { metaKey: true, target: inEditor }))).toEqual({ id: "app.undo" });
    // The prefix is gone.
    expect(km.match(at(300, "i"))).toBeUndefined();
    // A stale prefix, then mod+z in an empty field that carries data-app-undo.
    const empty = el({ tagName: "INPUT", value: "", attrs: ["data-app-undo"] });
    expect(km.match(at(1000, "g"))).toBe("pending");
    expect(km.match(at(900000, "z", { metaKey: true, target: empty }))).toEqual({ id: "app.undo" });
    // Single keys stay ignored there, and Escape is not consumed by a prefix in a guard.
    expect(km.match(at(1000000, "g"))).toBe("pending");
    expect(km.match(at(1000100, "Escape", { target: inEditor }))).toBeUndefined();
    expect(km.match(at(1000200, "i"))).toBeUndefined();
  });

  it("reset() drops a pending prefix", () => {
    const km = createKeymap(reg, true);
    expect(km.match(at(100, "g"))).toBe("pending");
    km.reset();
    expect(km.match(at(200, "i"))).toBeUndefined();
  });
});

describe("keymap key bindings (ADR 0015)", () => {
  const bound = (id: AnyCommand["id"], ...keys: string[]): AnyCommand =>
    ({ id, title: id, keys: keys.map((shortcut) => ({ shortcut, title: shortcut, args: () => ({}) })), run: () => null }) as unknown as AnyCommand;
  const km = createKeymap(
    createRegistry([
      stub("task.new", "c"),
      bound("task.setPriority", "1", "2", "0"),
      bound("task.open", "Enter", "Space"),
      bound("task.delete", "Backspace", "Delete"),
      bound("task.indent", "alt+ArrowUp"),
      bound("task.startRename", "j"),
      stub("nav.inbox", "g i"),
    ]),
    true,
  );
  const body = el({ tagName: "BODY" });

  it("answers the binding's index; a plain shortcut answers {id} as before", () => {
    expect(km.match(key("1"))).toEqual({ id: "task.setPriority", binding: 0 });
    expect(km.match(key("2"))).toEqual({ id: "task.setPriority", binding: 1 });
    expect(km.match(key("0"))).toEqual({ id: "task.setPriority", binding: 2 });
    expect(km.match(key("Enter"))).toEqual({ id: "task.open", binding: 0 });
    expect(km.match(key("Delete"))).toEqual({ id: "task.delete", binding: 1 });
    expect(km.match(key("ArrowUp", { altKey: true }))).toEqual({ id: "task.indent", binding: 0 });
    expect(km.match(key("ArrowUp"))).toBeUndefined();
    expect(km.match(key("c"))).toEqual({ id: "task.new" });
  });

  it("reads e.key \" \" as the named key Space", () => {
    expect(km.match(key(" ", { code: "Space" }))).toEqual({ id: "task.open", binding: 1 });
    expect(km.match(key(" ", { shiftKey: true }))).toBeUndefined();
  });

  it("Enter and Space never fire on a control without data-task-open", () => {
    const controls = [
      el({ tagName: "BUTTON", is: ["button"] }),
      el({ tagName: "A", is: ["a[href]"] }),
      el({ tagName: "INPUT", type: "checkbox", is: ["input"] }),
      el({ is: ["[role=tab]"] }),
      el({ is: ["[role=option]"] }),
      el({ is: ["[role=checkbox]"] }),
      el({ tagName: "SUMMARY", is: ["summary"] }),
    ];
    for (const target of controls) {
      expect(km.match(key("Enter", { target }))).toBeUndefined();
      expect(km.match(key(" ", { target }))).toBeUndefined();
    }
  });

  it("Enter and Space fire on a task's open control, the body and a non-control", () => {
    const open = el({ tagName: "BUTTON", is: ["button", "[data-task-open]"], attrs: ["data-task-open"] });
    const scroller = el({ attrs: ["tabindex"] });
    for (const target of [open, body, scroller, null]) {
      expect(km.match(key("Enter", { target }))).toEqual({ id: "task.open", binding: 0 });
      expect(km.match(key(" ", { target }))).toEqual({ id: "task.open", binding: 1 });
    }
  });

  it("other keys are no activation keys: Backspace on a button still matches", () => {
    const button = el({ tagName: "BUTTON", is: ["button"] });
    expect(km.match(key("Backspace", { target: button }))).toEqual({ id: "task.delete", binding: 0 });
    expect(km.match(key("1", { target: button }))).toEqual({ id: "task.setPriority", binding: 0 });
  });

  it("a text field keeps mod+Backspace and mod+Delete (delete to the line's start / end); elsewhere they match", () => {
    const keymap = createKeymap(createRegistry([bound("task.delete", "mod+Backspace", "mod+Delete")]), true);
    for (const target of [el({ tagName: "INPUT" }), el({ tagName: "TEXTAREA", inside: ["[role=dialog]"] }), el({ isContentEditable: true })]) {
      expect(keymap.match(key("Backspace", { metaKey: true, target }))).toBeUndefined();
      expect(keymap.match(key("Delete", { metaKey: true, target }))).toBeUndefined();
    }
    for (const target of [body, el({ tagName: "BUTTON", is: ["button"], inside: ["[role=dialog]"] })]) {
      expect(keymap.match(key("Backspace", { metaKey: true, target }))).toEqual({ id: "task.delete", binding: 0 });
      expect(keymap.match(key("Delete", { metaKey: true, target }))).toEqual({ id: "task.delete", binding: 1 });
    }
  });

  it("a binding works on a non-Latin layout through the code", () => {
    expect(km.match(key("о", { code: "KeyJ" }))).toEqual({ id: "task.startRename", binding: 0 });
  });

  it("text fields and overlays guard bindings like plain shortcuts", () => {
    for (const target of [
      el({ tagName: "INPUT" }),
      el({ tagName: "TEXTAREA" }),
      el({ isContentEditable: true }),
      el({ tagName: "BUTTON", is: ["button"], inside: ["[role=dialog]"] }),
      el({ is: ["[role=menuitem]"], inside: ["[role=menu]"] }),
    ]) {
      for (const k of ["1", "j", "Backspace", "Enter", " "]) expect(km.match(key(k, { target })), k).toBeUndefined();
    }
  });

  it("Enter on a control drops a pending prefix: the next key completes no sequence", () => {
    const button = el({ tagName: "BUTTON", is: ["button"] });
    expect(km.match(key("g", { timeStamp: 100 }))).toBe("pending");
    expect(km.match(key("Enter", { timeStamp: 200, target: button }))).toBeUndefined();
    expect(km.match(key("i", { timeStamp: 300 }))).toBeUndefined();
  });

  it("a shared binding matches with `also`", () => {
    const shared = createKeymap(
      createRegistry([bound("task.delete", "Backspace", "Delete"), bound("list.delete", "Backspace"), bound("task.open", "Enter")]),
      true,
    );
    expect(shared.match(key("Backspace"))).toEqual({ id: "task.delete", binding: 0, also: [{ id: "list.delete", binding: 0 }] });
    expect(shared.match(key("Delete"))).toEqual({ id: "task.delete", binding: 1 });
  });

  it("a binding's key completes no sequence and is matched on its own after a dropped prefix", () => {
    expect(km.match(key("g", { timeStamp: 100 }))).toBe("pending");
    expect(km.match(key("1", { timeStamp: 200 }))).toEqual({ id: "task.setPriority", binding: 0 });
  });
});

describe("keymap auto-repeat (M4c ruling)", () => {
  const km = createKeymap(
    createRegistry([
      { ...stub("nav.next", "j"), repeat: true } as AnyCommand,
      stub("task.new", "c"),
      ({ id: "task.shift", title: "shift", repeat: true, keys: [{ shortcut: "shift+ArrowDown", title: "later", args: () => ({}) }], run: () => null }) as unknown as AnyCommand,
      ({ id: "task.setPriority", title: "p", keys: [{ shortcut: "1", title: "High", args: () => ({}) }], run: () => null }) as unknown as AnyCommand,
      stub("nav.inbox", "g i"),
    ]),
    true,
  );

  it("a held key runs only a repeatable command's shortcut or binding", () => {
    expect(km.match(key("j", { repeat: true }))).toEqual({ id: "nav.next" });
    expect(km.match(key("ArrowDown", { shiftKey: true, repeat: true }))).toEqual({ id: "task.shift", binding: 0 });
    expect(km.match(key("c", { repeat: true }))).toBeUndefined();
    expect(km.match(key("1", { repeat: true }))).toBeUndefined();
    // The first keydown of each runs as before.
    expect(km.match(key("c"))).toEqual({ id: "task.new" });
    expect(km.match(key("1"))).toEqual({ id: "task.setPriority", binding: 0 });
  });

  it("a repeat keeps the guards: a repeatable key in a text field or a dialog does nothing", () => {
    expect(km.match(key("j", { repeat: true, target: el({ tagName: "INPUT" }) }))).toBeUndefined();
    expect(km.match(key("j", { repeat: true, target: el({ inside: ["[role=dialog]"] }) }))).toBeUndefined();
  });

  it("a held key neither starts, completes nor drops a sequence", () => {
    expect(km.match(key("g", { timeStamp: 100 }))).toBe("pending");
    // Holding g: the repeats leave the prefix as it is, and i still completes it.
    expect(km.match(key("g", { timeStamp: 150, repeat: true }))).toBeUndefined();
    expect(km.match(key("i", { timeStamp: 200 }))).toEqual({ id: "nav.inbox" });
    expect(km.match(key("g", { timeStamp: 300, repeat: true }))).toBeUndefined();
    expect(km.match(key("i", { timeStamp: 400 }))).toBeUndefined();
  });
});

describe("isApplePlatform", () => {
  it("prefers userAgentData and falls back to platform", () => {
    expect(isApplePlatform({ userAgentData: { platform: "macOS" } })).toBe(true);
    expect(isApplePlatform({ userAgentData: { platform: "Windows" }, platform: "MacIntel" })).toBe(
      false,
    );
    expect(isApplePlatform({ platform: "MacIntel" })).toBe(true);
    expect(isApplePlatform({ platform: "iPhone" })).toBe(true);
    expect(isApplePlatform({ platform: "iPad" })).toBe(true);
    expect(isApplePlatform({ platform: "Linux x86_64" })).toBe(false);
    expect(isApplePlatform({ userAgentData: { platform: "" }, platform: "Win32" })).toBe(false);
    expect(isApplePlatform({})).toBe(false);
  });
});

describe("toggleKey and selecting: the selection's platform rule (ADR 0023)", () => {
  const click = (o: Partial<{ metaKey: boolean; ctrlKey: boolean; shiftKey: boolean }> = {}) => ({ metaKey: false, ctrlKey: false, shiftKey: false, ...o });

  it("on Apple ⌘ toggles; Ctrl is the context menu's click, no toggle but still no plain click", () => {
    expect(toggleKey(click({ metaKey: true }), true)).toBe(true);
    expect(toggleKey(click({ ctrlKey: true }), true)).toBe(false);
    expect(selecting(click({ metaKey: true }), true)).toBe(true);
    expect(selecting(click({ ctrlKey: true }), true)).toBe(true);
    expect(selecting(click({ shiftKey: true }), true)).toBe(true);
    expect(selecting(click(), true)).toBe(false);
  });

  it("elsewhere Ctrl toggles and Win (meta) + click is a plain click", () => {
    expect(toggleKey(click({ ctrlKey: true }), false)).toBe(true);
    expect(toggleKey(click({ metaKey: true }), false)).toBe(false);
    expect(selecting(click({ ctrlKey: true }), false)).toBe(true);
    expect(selecting(click({ shiftKey: true }), false)).toBe(true);
    expect(selecting(click({ metaKey: true }), false)).toBe(false);
    expect(selecting(click(), false)).toBe(false);
  });
});

describe("inTextField", () => {
  it("is a text-like input, a textarea, a select or a contenteditable; a checkbox, a button or no element is not", () => {
    expect(inTextField({ tagName: "INPUT", type: "text" })).toBe(true);
    expect(inTextField({ tagName: "input" })).toBe(true);
    expect(inTextField({ tagName: "TEXTAREA" })).toBe(true);
    expect(inTextField({ tagName: "SELECT" })).toBe(true);
    expect(inTextField({ tagName: "DIV", isContentEditable: true })).toBe(true);
    expect(inTextField({ tagName: "INPUT", type: "checkbox" })).toBe(false);
    expect(inTextField({ tagName: "BUTTON" })).toBe(false);
    expect(inTextField(null)).toBe(false);
    expect(inTextField({})).toBe(false);
  });
});

describe("matchesShortcut (the task editor's ⌘D, duplicate tasks R7)", () => {
  const key = (o: Partial<KeyEventLike> = {}): KeyEventLike => ({ key: "d", code: "KeyD", metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, target: null, ...o });

  it("mod+d is ⌘D on Apple and Ctrl+D elsewhere; ⌘⇧D, ⌥⌘D and a Russian-layout в (KeyD) by code", () => {
    expect(matchesShortcut(key({ metaKey: true }), "mod+d", true)).toBe(true);
    expect(matchesShortcut(key({ ctrlKey: true }), "mod+d", true)).toBe(false);
    expect(matchesShortcut(key({ ctrlKey: true }), "mod+d", false)).toBe(true);
    expect(matchesShortcut(key({ metaKey: true }), "mod+d", false)).toBe(false);
    expect(matchesShortcut(key(), "mod+d", true)).toBe(false);
    // Other modifiers make another shortcut.
    expect(matchesShortcut(key({ key: "D", metaKey: true, shiftKey: true }), "mod+d", true)).toBe(false);
    expect(matchesShortcut(key({ key: "∂", metaKey: true, altKey: true }), "mod+d", true)).toBe(false);
    expect(matchesShortcut(key({ key: "D", metaKey: true, shiftKey: true }), "shift+mod+d", true)).toBe(true);
    // A non-Latin layout: the letter by its code (the keymap's rule).
    expect(matchesShortcut(key({ key: "в", metaKey: true }), "mod+d", true)).toBe(true);
    expect(matchesShortcut(key({ key: "в", code: "KeyF", metaKey: true }), "mod+d", true)).toBe(false);
    // The shortcut is read in its canonical form.
    expect(matchesShortcut(key({ ctrlKey: true }), "mod+D", false)).toBe(true);
  });
});
