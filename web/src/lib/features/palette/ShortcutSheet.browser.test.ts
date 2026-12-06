import { beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../../ui/tokens.css";
import { commandDefs, createCommands, createRegistry, isApplePlatform, type AnyCommand } from "../../commands";
import { fakeContext, fakeEngine } from "../../../../test/commands-fixtures";
import ShortcutSheet from "./ShortcutSheet.svelte";

// The cheat sheet (spec M4a §6): every command with a shortcut, available or not, grouped by id
// prefix (General, Navigation, Calendar, Tasks), registry order within, keys formatted for the
// platform; `Esc` closes; the footer switches to the palette.

const apple = isApplePlatform();
const effect = { kind: "effect" } as const;

// A stub registry: real ids, stub behaviour; one command unavailable, one without a shortcut, two
// with key bindings (ADR 0015): one whose bindings resolve (titled by the command), one whose
// bindings do not (their static titles, merged into one row with both keys).
const DEFS = [
  { id: "task.new", title: "New task", shortcut: "c", run: () => effect },
  {
    id: "task.delete",
    title: "Delete task",
    keys: [
      { shortcut: "Backspace", title: "Delete task", args: () => undefined },
      { shortcut: "Delete", title: "Delete task", args: () => undefined },
    ],
    run: () => effect,
  },
  {
    id: "calendar.view",
    title: (_ctx: unknown, a: { view: string }) => (a.view === "day" ? "Day view" : "Week view"),
    keys: [
      { shortcut: "d", title: "Day", args: () => ({ view: "day" }) },
      { shortcut: "w", title: "Week", args: () => ({ view: "week" }) },
    ],
    run: () => effect,
  },
  { id: "app.undo", title: "Undo", shortcut: "mod+z", when: () => false, run: () => effect },
  { id: "calendar.today", title: "Go to today", shortcut: "t", run: () => effect },
  { id: "calendar.zoomIn", title: "Zoom in", run: () => effect },
  { id: "nav.inbox", title: "Go to Inbox", shortcut: "g i", run: () => effect },
  { id: "app.shortcuts", title: "Keyboard shortcuts", shortcut: "?", run: () => effect },
] as unknown as AnyCommand[];

async function setup() {
  const commands = createCommands(fakeContext(fakeEngine()), createRegistry(DEFS));
  const onclose = vi.fn();
  const onpalette = vi.fn();
  const screen = await render(ShortcutSheet, { props: { commands, onclose, onpalette } });
  return { onclose, onpalette, screen };
}

const sheet = () => document.querySelector<HTMLElement>('[data-overlay="shortcuts"]')!;

beforeEach(async () => {
  await page.viewport(1280, 800);
});

describe("ShortcutSheet", () => {
  it("is a dialog titled Keyboard shortcuts", async () => {
    await setup();
    expect(sheet().getAttribute("role")).toBe("dialog");
    expect(sheet().getAttribute("aria-modal")).toBe("true");
    await expect.element(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeVisible();
  });

  it("lists only commands with a shortcut, grouped, in registry order, with formatted keys", async () => {
    await setup();
    const groups = [...sheet().querySelectorAll<HTMLElement>("section")].map((s) => ({
      name: s.querySelector("h3")!.textContent,
      rows: [...s.querySelectorAll("li")].map((li) => [
        li.querySelector(".title")!.textContent,
        [...li.querySelectorAll("kbd")].map((k) => k.textContent).join(" "),
      ]),
    }));
    expect(groups).toEqual([
      {
        name: "General",
        rows: [
          ["Undo", apple ? "⌘Z" : "Ctrl+Z"],
          ["Keyboard shortcuts", "?"],
        ],
      },
      { name: "Navigation", rows: [["Go to Inbox", "G I"]] },
      {
        name: "Calendar",
        rows: [
          ["Day view", "D"],
          ["Week view", "W"],
          ["Go to today", "T"],
        ],
      },
      {
        name: "Tasks",
        rows: [
          ["New task", "C"],
          ["Delete task", apple ? "⌫ ⌦" : "Backspace Del"],
        ],
      },
    ]);
    expect(sheet().textContent).not.toContain("Zoom in");
  });

  it("lists the selection keys of the real registry: shift+j extends, Esc clears (multi-selection spec §4.2)", async () => {
    const commands = createCommands(fakeContext(fakeEngine()), createRegistry(commandDefs));
    await render(ShortcutSheet, { props: { commands, onclose: vi.fn(), onpalette: vi.fn() } });
    const rows = [...sheet().querySelectorAll<HTMLElement>("li")].map((li) => [
      li.querySelector(".title")!.textContent,
      [...li.querySelectorAll("kbd")].map((k) => k.textContent).join(" "),
    ]);
    expect(rows).toContainEqual(["Add the next task to the selection", apple ? "⇧J" : "Shift+J"]);
    expect(rows).toContainEqual(["Add the previous task to the selection", apple ? "⇧K" : "Shift+K"]);
    expect(rows).toContainEqual(["Clear selection", "Esc"]);
  });

  it("Esc closes it", async () => {
    const s = await setup();
    await userEvent.keyboard("{Escape}");
    expect(s.onclose).toHaveBeenCalledOnce();
  });

  it("⌘K (Ctrl+K) opens the command palette and is not left to the browser", async () => {
    const s = await setup();
    const seen: KeyboardEvent[] = [];
    const spy = (e: KeyboardEvent) => seen.push(e);
    window.addEventListener("keydown", spy);
    try {
      await userEvent.keyboard(apple ? "{Meta>}k{/Meta}" : "{Control>}k{/Control}");
      expect(s.onpalette).toHaveBeenCalledOnce();
      expect(seen.find((e) => e.key === "k")?.defaultPrevented).toBe(true);
      // also with the Russian layout (л on KeyK)
      document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "л", code: "KeyK", metaKey: apple, ctrlKey: !apple, bubbles: true, cancelable: true }));
      expect(s.onpalette).toHaveBeenCalledTimes(2);
      expect(s.onclose).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("keydown", spy);
    }
  });

  it("the footer opens the command palette", async () => {
    const s = await setup();
    const link = page.getByRole("button", { name: /Open the command palette/ });
    expect(link.element().querySelector("kbd")!.textContent).toBe(apple ? "⌘K" : "Ctrl+K");
    await userEvent.click(link);
    expect(s.onpalette).toHaveBeenCalledOnce();
    expect(s.onclose).not.toHaveBeenCalled();
  });
});
