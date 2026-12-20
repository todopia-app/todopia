import { describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../ui/tokens.css";
import type { CommandId, Commands } from "../commands";
import CommandMenu from "./CommandMenu.svelte";
import type { MenuEntry } from "./CommandMenuView.svelte";

// What the menu makes of its entries (context menus 2026-12-20): groups between hairlines without the unavailable
// commands, every action with its icon, a row's own key while the menu is open.

async function open(entries: MenuEntry[], { off = [], keys = {} }: { off?: CommandId[]; keys?: Partial<Record<CommandId, string>> } = {}) {
  const run = vi.fn();
  const onclose = vi.fn();
  const commands = {
    meta: (id: string) => ({ danger: id.endsWith(".delete") }),
    available: (id: CommandId) => !off.includes(id),
    title: (id: string, args?: { priority?: number }) => (args?.priority === undefined ? id : `priority ${args.priority}`),
    keyFor: (id: CommandId) => keys[id],
    run,
  } as unknown as Commands;
  await render(CommandMenu, { props: { commands, entries, at: { x: 10, y: 10 }, onclose } });
  return { run, onclose };
}

/** The menu top to bottom: the rows' labels, "—" a hairline. */
const shown = () => [...document.querySelectorAll('[role="menu"] :is([role^="menuitem"], [role="separator"])')].map((el) => (el.getAttribute("role") === "separator" ? "—" : el.querySelector(".label")!.textContent));

const entries: MenuEntry[] = [
  { id: "task.toggleDone" },
  { divider: true },
  { id: "task.startRename" },
  { id: "task.duplicate" },
  { divider: true },
  { header: "Move" },
  { id: "task.pickList" },
  { divider: true },
  { id: "task.delete" },
];

describe("CommandMenu", () => {
  it.each<[string, CommandId[], string[]]>([
    ["everything available", [], ["task.toggleDone", "—", "task.startRename", "task.duplicate", "—", "task.pickList", "—", "task.delete"]],
    ["an empty first group", ["task.toggleDone"], ["task.startRename", "task.duplicate", "—", "task.pickList", "—", "task.delete"]],
    ["an empty middle group", ["task.startRename", "task.duplicate"], ["task.toggleDone", "—", "task.pickList", "—", "task.delete"]],
    ["two empty groups in a row", ["task.startRename", "task.duplicate", "task.pickList"], ["task.toggleDone", "—", "task.delete"]],
    ["an empty last group", ["task.delete"], ["task.toggleDone", "—", "task.startRename", "task.duplicate", "—", "task.pickList"]],
  ])("one hairline between two groups with rows, none elsewhere: %s", async (_name, off, rows) => {
    await open(entries, { off });
    expect(shown()).toEqual(rows);
    // A header goes with its group.
    expect(document.querySelector('[role="group"][aria-label="Move"]') !== null).toBe(!off.includes("task.pickList"));
  });

  it("a hairline ends a header's group", async () => {
    await open(entries);
    expect([...document.querySelectorAll('[role="group"][aria-label="Move"] [role="menuitem"] .label')].map((e) => e.textContent)).toEqual(["task.pickList"]);
  });

  it("draws each action's icon, another one for a closing command that reopens, the priorities' flags in their tones", async () => {
    await open([{ id: "task.toggleDone" }, { id: "task.toggleWontDo", reopens: true }, { id: "task.delete" }, ...[3, 2, 1, 0].map((priority) => ({ id: "task.setPriority" as const, args: { priority }, inline: "Priority" }))]);
    const icons = [...document.querySelectorAll('[role^="menuitem"]')].map((el) => el.querySelector(".icon svg")?.innerHTML);
    expect(icons.every((i) => i !== undefined)).toBe(true);
    expect(new Set(icons.slice(0, 4)).size).toBe(4);
    const flags = [...document.querySelectorAll('[role="group"][aria-label="Priority"] .icon')].map((el) => getComputedStyle(el).color);
    expect(new Set(flags).size).toBe(4);
    expect(new Set(icons.slice(3)).size).toBe(2); // a flag, and for None the crossed-out one
  });

  it("a row's own key chooses it while the menu is open and goes no further; another key does nothing", async () => {
    const s = await open(entries, { keys: { "task.toggleDone": "x", "task.duplicate": "mod+d" } });
    const outside = vi.fn();
    window.addEventListener("keydown", outside);
    try {
      await userEvent.keyboard("z");
      expect(s.run).not.toHaveBeenCalled();
      outside.mockClear();
      await userEvent.keyboard("x");
      expect(s.run).toHaveBeenCalledExactlyOnceWith("task.toggleDone", undefined);
      expect(s.onclose).toHaveBeenCalledOnce();
      expect(outside).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("keydown", outside);
    }
    await expect.element(page.getByRole("menuitem", { name: "task.toggleDone" })).toHaveAttribute("aria-keyshortcuts", "X");
  });

  it("an entry's `short` makes a tile: the title its name, the key in its tooltip and working while the menu is open", async () => {
    const tiles = (["task.toggleDone", "task.duplicate", "task.delete"] as const).map((id) => ({ id, inline: "Quick actions", short: id.slice(5) }));
    const s = await open(tiles, { off: ["task.toggleDone"], keys: { "task.delete": "Backspace" } });
    expect(shown()).toEqual(["task.duplicate", "task.delete"]);
    const del = page.getByRole("group", { name: "Quick actions" }).getByRole("menuitem", { name: "task.delete", exact: true });
    await expect.element(del).toHaveAttribute("data-tip-key", "Backspace");
    await expect.element(del).toHaveAttribute("aria-keyshortcuts", "Backspace");
    expect(del.element().querySelector(".short")!.textContent).toBe("delete");
    await userEvent.keyboard("{Backspace}");
    expect(s.run).toHaveBeenCalledExactlyOnceWith("task.delete", undefined);
  });
});
