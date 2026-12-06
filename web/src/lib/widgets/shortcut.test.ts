import { describe, expect, it } from "vitest";
import { ariaShortcut, formatShortcut } from "./shortcut";

describe("ariaShortcut", () => {
  it("names the keys as aria-keyshortcuts does: modifiers first, the platform's mod, named keys as is", () => {
    expect(ariaShortcut("mod+k", true)).toBe("Meta+K");
    expect(ariaShortcut("mod+k", false)).toBe("Control+K");
    expect(ariaShortcut("shift+mod+z", true)).toBe("Shift+Meta+Z");
    expect(ariaShortcut("alt+ArrowUp", false)).toBe("Alt+ArrowUp");
    expect(ariaShortcut("x", true)).toBe("X");
    expect(ariaShortcut("Backspace", true)).toBe("Backspace");
    expect(ariaShortcut("Space", false)).toBe("Space");
    expect(ariaShortcut("?", true)).toBe("?");
  });

  it("has nothing for a sequence (aria-keyshortcuts cannot say one)", () => {
    expect(ariaShortcut("g i", true)).toBeUndefined();
  });
});

describe("formatShortcut", () => {
  it("renders Apple symbols", () => {
    expect(formatShortcut("c", true)).toBe("C");
    expect(formatShortcut("mod+z", true)).toBe("⌘Z");
    expect(formatShortcut("shift+mod+z", true)).toBe("⇧⌘Z");
    expect(formatShortcut("shift+alt+mod+Enter", true)).toBe("⇧⌥⌘↵");
  });

  it("renders Ctrl names elsewhere", () => {
    expect(formatShortcut("c", false)).toBe("C");
    expect(formatShortcut("mod+z", false)).toBe("Ctrl+Z");
    expect(formatShortcut("shift+mod+z", false)).toBe("Ctrl+Shift+Z");
  });

  it("renders a sequence as its keys separated by a thin space", () => {
    expect(formatShortcut("g i", true)).toBe("G\u2009I");
    expect(formatShortcut("g i", false)).toBe("G\u2009I");
  });

  it("renders a symbol key as itself", () => {
    expect(formatShortcut("?", true)).toBe("?");
    expect(formatShortcut("?", false)).toBe("?");
    expect(formatShortcut("mod+/", true)).toBe("⌘/");
  });

  it("renders named keys as glyphs (Apple / other)", () => {
    expect(formatShortcut("alt+ArrowUp", true)).toBe("⌥↑");
    expect(formatShortcut("alt+ArrowUp", false)).toBe("Alt+↑");
    expect(formatShortcut("alt+ArrowDown", true)).toBe("⌥↓");
    expect(formatShortcut("shift+ArrowLeft", true)).toBe("⇧←");
    expect(formatShortcut("shift+ArrowLeft", false)).toBe("Shift+←");
    expect(formatShortcut("ArrowRight", false)).toBe("→");
    expect(formatShortcut("Enter", true)).toBe("↵");
    expect(formatShortcut("Enter", false)).toBe("Enter");
    expect(formatShortcut("Backspace", true)).toBe("⌫");
    expect(formatShortcut("Backspace", false)).toBe("Backspace");
    expect(formatShortcut("Delete", true)).toBe("⌦");
    expect(formatShortcut("Delete", false)).toBe("Del");
    expect(formatShortcut("Space", true)).toBe("Space");
    expect(formatShortcut("Space", false)).toBe("Space");
    expect(formatShortcut("Escape", true)).toBe("Esc");
    expect(formatShortcut("Escape", false)).toBe("Esc");
  });
});
