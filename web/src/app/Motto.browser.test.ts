import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../lib/ui/tokens.css";
import { commandDefs, createCommands, createRegistry, type CommandContext } from "../lib/commands";
import { fakeContext, fakeEngine } from "../../test/commands-fixtures";
import { settings } from "../../test/sync-fixtures";
import Motto, { MOTTO_TIP } from "./Motto.svelte";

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
  it("shows the text; its tooltip is the app's own", async () => {
    const f = await setup("not to win, but not to lose");
    await expect.element(f.line()).toHaveTextContent("not to win, but not to lose");
    await expect.element(f.line()).toHaveAttribute("data-tip", MOTTO_TIP);
    await expect.element(f.line()).not.toHaveAttribute("title");
  });

  it("an empty motto shows the placeholder", async () => {
    const f = await setup("");
    await expect.element(f.line()).toHaveTextContent("Keep in mind…");
    expect(f.line().element().hasAttribute("data-empty")).toBe(true);
  });

  it("an empty line is unseen until the pointer is on the top bar; a line with text is always seen (owner 2026-12-22)", async () => {
    // In a header as the shell's bar is, with room beside the line to point at.
    const bar = document.body.appendChild(document.createElement("header"));
    bar.style.cssText = "display: flex; justify-content: center; width: 800px; height: 60px;";
    bar.append(target);
    const opacity = (f: Awaited<ReturnType<typeof setup>>) => Number(getComputedStyle(f.line().element()).opacity);
    try {
      const empty = await setup("");
      await userEvent.unhover(bar);
      await expect.poll(() => opacity(empty)).toBe(0);
      await userEvent.hover(bar, { position: { x: 10, y: 10 } });
      await expect.poll(() => opacity(empty)).toBe(1);
      expect(empty.screen.container.querySelectorAll("button")).toHaveLength(1); // no ×
      await userEvent.unhover(bar);
      await expect.poll(() => opacity(empty)).toBe(0);
      empty.screen.unmount();
      expect(opacity(await setup("keep going"))).toBe(1);
    } finally {
      document.body.append(target);
      bar.remove();
    }
  });

  it("beside a pinned goal an empty line takes no room, and edit() still opens it; a line with text stays (owner 2026-12-22)", async () => {
    target.style.cssText = "display: flex; width: 400px;";
    const f = await setup("");
    const wrap = f.line().element().parentElement!;
    const goal = document.createElement("span");
    goal.style.cssText = "margin-inline-start: var(--space-2)"; // `GoalPill`'s, beside the motto
    goal.textContent = "goal";
    wrap.after(goal);
    expect(goal.getBoundingClientRect().left).toBe(target.getBoundingClientRect().left);
    f.screen.component.edit();
    await expect.element(f.input()).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await f.screen.rerender({ text: "keep going" });
    await expect.element(f.line()).toBeVisible();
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

  it("the words stand still when a click opens the input: not a pixel aside or down (owner 2026-12-22)", async () => {
    // The drawn words, not the boxes: a button and an input centre the same text differently.
    const ink = async () => {
      const base64 = await page.elementLocator(target).screenshot({ save: false });
      const image = new Image();
      image.src = `data:image/png;base64,${base64}`;
      await image.decode();
      const canvas = new OffscreenCanvas(image.width, image.height).getContext("2d")!;
      canvas.drawImage(image, 0, 0);
      const { data } = canvas.getImageData(0, 0, image.width, image.height);
      const box = { left: Infinity, top: Infinity, right: -1, bottom: -1 };
      for (let i = 0; i < data.length; i += 4) {
        if (Math.abs(data[i]! - data[0]!) < 24) continue;
        const [x, y] = [(i / 4) % image.width, Math.floor(i / 4 / image.width)];
        box.left = Math.min(box.left, x);
        box.top = Math.min(box.top, y);
        box.right = Math.max(box.right, x);
        box.bottom = Math.max(box.bottom, y);
      }
      return box;
    };
    target.style.cssText = "display: flex; justify-content: center; position: absolute; left: 0; top: 0; width: 600px; background: #fff; --muted-foreground: #000; --foreground: #000; caret-color: transparent;";
    for (const text of ["asd", "not to win, but not to lose"]) {
      const f = await setup(text);
      const rest = await ink();
      f.screen.component.edit();
      await expect.element(f.input()).toHaveFocus();
      (f.input().element() as HTMLInputElement).setSelectionRange(0, 0);
      expect([text, await ink()]).toEqual([text, rest]);
      await userEvent.keyboard("{Escape}");
      f.screen.unmount();
    }
  });

  it("the input grows and shrinks with what is typed, and is as wide as the line it becomes (owner 2026-12-22: only the old words' width showed)", async () => {
    target.style.cssText = "display: flex; justify-content: center; width: 900px;";
    const f = await setup("asd");
    await f.line().click();
    const input = f.input().element() as HTMLInputElement;
    const short = input.getBoundingClientRect().width;
    await userEvent.keyboard("not to win, but not to lose, whatever the day brings");
    const long = input.getBoundingClientRect().width;
    expect(long).toBeGreaterThan(short);
    expect(input.scrollWidth).toBeLessThanOrEqual(input.clientWidth);
    await userEvent.keyboard("{Enter}");
    await f.screen.rerender({ text: f.engine.settings.get("s1")!.motto }); // as `Shell` does
    expect(f.line().element().getBoundingClientRect().width).toBeCloseTo(long, 0);
    await f.line().click();
    await userEvent.keyboard("asd");
    expect(f.input().element().getBoundingClientRect().width).toBeCloseTo(short, 0);
  });

  it("a text wider than the room stays inside it while typed", async () => {
    target.style.cssText = "display: flex; width: 200px;";
    const f = await setup("");
    await f.line().click();
    await userEvent.keyboard("not to win, but not to lose, whatever the day brings");
    expect(f.input().element().getBoundingClientRect().right).toBeLessThanOrEqual(target.getBoundingClientRect().right + 0.5);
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
