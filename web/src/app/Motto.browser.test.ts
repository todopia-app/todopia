import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../lib/ui/tokens.css";
import { commandDefs, createCommands, createRegistry, isApplePlatform, type CommandContext } from "../lib/commands";
import { fakeContext, fakeEngine } from "../../test/commands-fixtures";
import { settings } from "../../test/sync-fixtures";
import Motto, { MOTTO_TIP } from "./Motto.svelte";

const mod = isApplePlatform() ? "Meta" : "Control";

// The motto line (Motto 2026-11-20): a button showing the text (or a placeholder), turned into an input
// by a click or `edit()`; Enter or blur saves through `settings.motto`, Esc cancels. A real registry over
// a fake engine; the window's keydown runs `commands.handleKey` as `Shell` does.

let target: HTMLElement;
let onkeydown: ((e: KeyboardEvent) => void) | undefined;
beforeEach(async () => {
  await page.viewport(1280, 800);
  target = document.body.appendChild(document.createElement("div"));
});
afterEach(() => {
  if (onkeydown) window.removeEventListener("keydown", onkeydown);
  onkeydown = undefined;
  target.remove();
  vi.restoreAllMocks();
});

async function setup(text: string) {
  const engine = fakeEngine({ reactive: true, settings: [settings("s1", "u1", { motto: text })] });
  const ctx = fakeContext(engine, { inboxId: () => "inbox", account: { account: { userId: "u1" } } as unknown as CommandContext["account"] });
  const commands = createCommands(ctx, createRegistry(commandDefs));
  const run = vi.spyOn(commands, "run");
  onkeydown = (e) => void (!e.defaultPrevented && commands.handleKey(e));
  window.addEventListener("keydown", onkeydown);
  const screen = await render(Motto, { props: { text, commands }, target });
  const line = () => screen.getByRole("button", { name: "Motto" });
  const input = () => screen.getByRole("textbox", { name: "Motto" });
  return { engine, ctx, commands, run, screen, line, input };
}

describe("Motto", () => {
  it("shows the text; its tooltip says what the line is for, in the app's own tooltip (owner 2026-11-30)", async () => {
    const f = await setup("not to win, but not to lose");
    await expect.element(f.line()).toHaveTextContent("not to win, but not to lose");
    await expect.element(f.line()).toHaveAttribute("data-tip", MOTTO_TIP);
    await expect.element(f.line()).not.toHaveAttribute("title");
  });

  it("an empty motto shows the placeholder", async () => {
    const f = await setup("");
    await expect.element(f.line()).toHaveTextContent("Write your motto…");
    expect(f.line().element().hasAttribute("data-empty")).toBe(true);
  });

  it("the × of an empty line hides it through settings.showMotto, with a notice; ⌘Z brings it back", async () => {
    const f = await setup("");
    await f.screen.getByRole("button", { name: "Hide motto" }).click();
    expect(f.run).toHaveBeenCalledWith("settings.showMotto", { on: false });
    expect(f.engine.settings.get("s1")?.mottoHidden).toBe(true);
    expect(f.ctx.ui.notify).toHaveBeenCalledWith({
      message: "Motto hidden. Show it again in Settings.",
      action: { label: "Undo", command: "app.undo" },
    });
    await userEvent.keyboard(`{${mod}>}z{/${mod}}`);
    expect(f.engine.settings.get("s1")?.mottoHidden).toBe(false);
  });

  it("a line with text has no × (owner, 2026-11-20: clear it first to hide it)", async () => {
    const f = await setup("keep going");
    await expect.element(f.line()).toBeVisible();
    expect(f.screen.container.querySelector("button.hide")).toBeNull();
  });

  it("a click opens the input with the text selected; Enter saves once", async () => {
    const f = await setup("first");
    await f.line().click();
    const input = f.input().element() as HTMLInputElement;
    await expect.element(f.input()).toHaveFocus();
    expect(input.maxLength).toBe(120);
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, 5]);
    await userEvent.keyboard("keep going{Enter}");
    expect(f.run).toHaveBeenCalledTimes(1);
    expect(f.run).toHaveBeenCalledWith("settings.motto", { text: "keep going" });
    expect(f.engine.settings.get("s1")?.motto).toBe("keep going");
    await expect.element(f.line()).toBeVisible();
  });

  it("the input opens exactly where the line was: same box for a short text, a long one and the empty line (owner 2026-11-30: it jumped left)", async () => {
    for (const text of ["short", "not to win, but not to lose — a longer line", ""]) {
      // A content-sized cell, as the top bar's centre column: any change of width would move the words.
      target.style.cssText = "display: inline-flex; position: absolute; left: 200px; top: 0;";
      const f = await setup(text);
      const rest = f.line().element().getBoundingClientRect();
      await f.line().click();
      await expect.element(f.input()).toHaveFocus();
      const edit = f.input().element().getBoundingClientRect();
      expect([text, edit.left, edit.width]).toEqual([text, rest.left, rest.width]);
      await userEvent.keyboard("{Escape}");
      f.screen.unmount();
    }
  });

  it("blur saves", async () => {
    const f = await setup("");
    await f.line().click();
    await userEvent.keyboard("stay calm");
    (f.input().element() as HTMLInputElement).blur();
    expect(f.run).toHaveBeenCalledWith("settings.motto", { text: "stay calm" });
  });

  it("Esc restores the line and saves nothing, and does not reach the window (Review Focus 2)", async () => {
    const f = await setup("first");
    const seen = vi.fn();
    window.addEventListener("keydown", seen);
    try {
      await f.line().click();
      await userEvent.keyboard("other{Escape}");
      expect(seen.mock.calls.some(([e]) => (e as KeyboardEvent).key === "Escape")).toBe(false);
    } finally {
      window.removeEventListener("keydown", seen);
    }
    await expect.element(f.line()).toHaveTextContent("first");
    expect(f.run).not.toHaveBeenCalled();
  });

  it("single-key shortcuts are typing in the input (Review Focus 1)", async () => {
    const f = await setup("");
    await f.line().click();
    await userEvent.keyboard("cxjdwm?");
    await userEvent.keyboard("{Backspace}");
    expect((f.input().element() as HTMLInputElement).value).toBe("cxjdwm");
    expect(f.run).not.toHaveBeenCalled();
  });

  it("a new text while editing leaves the draft alone; after Esc the line shows it (Review Focus 3)", async () => {
    const f = await setup("first");
    await f.line().click();
    await userEvent.keyboard("draft");
    await f.screen.rerender({ text: "from another device" });
    expect((f.input().element() as HTMLInputElement).value).toBe("draft");
    await userEvent.keyboard("{Escape}");
    await expect.element(f.line()).toHaveTextContent("from another device");
  });

  it("edit() opens the input with focus", async () => {
    const f = await setup("first");
    f.screen.component.edit();
    await expect.element(f.input()).toHaveFocus();
  });
});
