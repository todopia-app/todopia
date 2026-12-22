import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-svelte";
import "../../ui/tokens.css";
import Keys from "./Keys.svelte";

// A shortcut's caps (owner 2026-12-22): one per key, a sign drawn as an icon; the text stays the shortcut as written.
describe("Keys", () => {
  const caps = async (keys: string) => {
    const screen = await render(Keys, { keys });
    const kbd = screen.container.querySelector("kbd")!;
    expect(kbd.textContent).toBe(keys);
    return [...kbd.querySelectorAll<HTMLElement>(".cap")].map((c) => (c.querySelector("svg") ? `icon ${c.textContent}` : c.textContent));
  };

  it.each([
    ["C", ["C"]],
    ["?", ["?"]],
    ["⇧⌘Z", ["icon ⇧", "icon ⌘", "Z"]],
    ["⌫", ["icon ⌫"]],
    ["↑↓", ["icon ↑", "icon ↓"]],
    ["G\u2009I", ["G", "I"]],
    ["Ctrl+Shift+Z", ["Ctrl", "Shift", "Z"]],
    ["Alt+↑", ["Alt", "icon ↑"]],
    ["Ctrl++", ["Ctrl", "+"]],
    ["Backspace", ["Backspace"]],
  ])("%s: a cap per key", async (keys, want) => {
    expect(await caps(keys)).toEqual(want);
  });
});
