import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import { createRawSnippet, flushSync } from "svelte";
import "./tokens.css";
import Dialog from "./Dialog.svelte";
import Popover from "./Popover.svelte";
import { loadTabOrder } from "./tab-order-chunk";

// The anchor is a plain element outside the component (the owner's task row), placed absolutely so
// its rect is known.
function makeAnchor(left: number, top: number, name = "row"): HTMLButtonElement {
  const el = document.createElement("button");
  el.textContent = name;
  el.setAttribute("style", `position:fixed;left:${left}px;top:${top}px;width:120px;height:24px`);
  document.body.append(el);
  return el;
}

const content = createRawSnippet(() => ({
  render: () => `<div style="width:200px"><input aria-label="Title" /><button type="button">Inside</button></div>`,
}));

function props(anchor: HTMLElement | null, extra: Record<string, unknown> = {}) {
  return { anchor, open: true, label: "Task", onclose: () => {}, children: content, ...extra };
}

beforeEach(async () => {
  await page.viewport(1000, 700);
});

afterEach(() => {
  document.querySelectorAll("body > button").forEach((el) => el.remove());
});

describe("Popover", () => {
  it("is a non-modal dialog named by its label", async () => {
    const screen = await render(Popover, { props: props(makeAnchor(100, 100)) });
    const dialog = screen.getByRole("dialog", { name: "Task" });
    await expect.element(dialog).toBeInTheDocument();
    await expect.element(dialog).not.toHaveAttribute("aria-modal");
  });

  it("renders nothing while closed", async () => {
    const screen = await render(Popover, { props: props(makeAnchor(100, 100), { open: false }) });
    await expect.element(screen.getByRole("dialog")).not.toBeInTheDocument();
  });

  it("is placed under the anchor", async () => {
    const anchor = makeAnchor(100, 100);
    const screen = await render(Popover, { props: props(anchor) });
    const el = screen.getByRole("dialog").element();
    await vi.waitFor(() => {
      const r = el.getBoundingClientRect();
      expect(Math.round(r.left)).toBe(100);
      expect(Math.round(r.top)).toBe(100 + 24 + 4);
    });
  });

  it("closes with 'outside' on a press outside the popover and the anchor", async () => {
    const onclose = vi.fn();
    const outside = makeAnchor(600, 300, "elsewhere");
    await render(Popover, { props: props(makeAnchor(100, 100), { onclose }) });
    await userEvent.click(outside);
    expect(onclose).toHaveBeenCalledExactlyOnceWith("outside");
  });

  it("does not close on a press inside the popover or on the anchor", async () => {
    const onclose = vi.fn();
    const anchor = makeAnchor(100, 100);
    const screen = await render(Popover, { props: props(anchor, { onclose }) });
    await userEvent.click(screen.getByRole("button", { name: "Inside" }));
    await userEvent.click(page.getByRole("button", { name: "row", exact: true }));
    expect(onclose).not.toHaveBeenCalled();
  });

  it("does not close on a press that isInside exempts (a task row)", async () => {
    const onclose = vi.fn();
    const row = makeAnchor(600, 300, "task row");
    row.dataset.row = "t1";
    await render(Popover, {
      props: props(makeAnchor(100, 100), { onclose, isInside: (t: Element) => !!t.closest("[data-row]") }),
    });
    await userEvent.click(row);
    expect(onclose).not.toHaveBeenCalled();
    await userEvent.click(makeAnchor(600, 400, "elsewhere"));
    expect(onclose).toHaveBeenCalledExactlyOnceWith("outside");
  });

  it("closes with 'escape' on Esc from inside", async () => {
    const onclose = vi.fn();
    const screen = await render(Popover, { props: props(makeAnchor(100, 100), { onclose }) });
    await userEvent.click(screen.getByRole("textbox", { name: "Title" }));
    await userEvent.keyboard("{Escape}");
    expect(onclose).toHaveBeenCalledExactlyOnceWith("escape");
  });

  it("leaves Esc to an inner layer that handled it", async () => {
    const onclose = vi.fn();
    const screen = await render(Popover, { props: props(makeAnchor(100, 100), { onclose }) });
    const field = screen.getByRole("textbox", { name: "Title" }).element();
    field.addEventListener("keydown", (e) => (e as KeyboardEvent).key === "Escape" && e.stopPropagation());
    await userEvent.click(field);
    await userEvent.keyboard("{Escape}");
    expect(onclose).not.toHaveBeenCalled();
  });

  it("stays at the last rect when the anchor leaves the DOM", async () => {
    const anchor = makeAnchor(100, 100);
    const screen = await render(Popover, { props: props(anchor) });
    const el = screen.getByRole("dialog").element();
    await vi.waitFor(() => expect(Math.round(el.getBoundingClientRect().top)).toBe(128));
    anchor.remove();
    // Let the tracking run again: a resize triggers autoUpdate.
    window.dispatchEvent(new Event("resize"));
    await new Promise((r) => setTimeout(r, 100));
    await expect.element(screen.getByRole("dialog")).toBeInTheDocument();
    const r = el.getBoundingClientRect();
    expect(Math.round(r.left)).toBe(100);
    expect(Math.round(r.top)).toBe(128);
  });

  it("stays at the last rect when the owner drops the anchor (bind:this → null)", async () => {
    const anchor = makeAnchor(100, 100);
    const screen = await render(Popover, { props: props(anchor) });
    const el = screen.getByRole("dialog").element();
    await vi.waitFor(() => expect(Math.round(el.getBoundingClientRect().top)).toBe(128));
    anchor.remove();
    await screen.rerender(props(null));
    await new Promise((r) => setTimeout(r, 100));
    await expect.element(screen.getByRole("dialog")).toBeInTheDocument();
    expect(Math.round(el.getBoundingClientRect().left)).toBe(100);
    expect(Math.round(el.getBoundingClientRect().top)).toBe(128);
  });

  it("does not trap focus: Tab leaves the popover and focus stays where it is put", async () => {
    const outside = makeAnchor(600, 300, "elsewhere");
    const screen = await render(Popover, { props: props(makeAnchor(100, 100)) });
    const inside = screen.getByRole("button", { name: "Inside" }).element() as HTMLElement;
    inside.focus();
    await userEvent.tab();
    expect(document.activeElement).not.toBe(inside);
    expect(screen.getByRole("dialog").element().contains(document.activeElement)).toBe(false);
    outside.focus();
    expect(document.activeElement).toBe(outside);
    flushSync();
    await expect.element(screen.getByRole("dialog")).toBeInTheDocument();
  });

  describe("the Tab order: the popover stands right after its anchor (owner, 2026-11-22)", () => {
    // The anchor, then the next stop after it, then (in the render container, last) the popover: as the app
    // mounts the task editor at the end of its shell, far from the card it opened from.
    async function setup(extra: Record<string, unknown> = {}) {
      await loadTabOrder(); // the app preloads the chunk when idle; a popover asks for it on open
      const anchor = makeAnchor(100, 100, "row");
      const next = makeAnchor(100, 400, "next");
      const screen = await render(Popover, { props: props(anchor, extra) });
      const title = screen.getByRole("textbox", { name: "Title" }).element() as HTMLElement;
      const inside = screen.getByRole("button", { name: "Inside" }).element() as HTMLElement;
      return { anchor, next, title, inside };
    }

    it("Tab from the anchor enters the popover; Shift+Tab from its first stop goes back", async () => {
      const { anchor, title } = await setup();
      anchor.focus();
      await userEvent.tab();
      expect(document.activeElement).toBe(title);
      await userEvent.tab({ shift: true });
      expect(document.activeElement).toBe(anchor);
    });

    it("inside, the browser's order runs; Tab from its last stop goes on to the stop after the anchor, Shift+Tab comes back", async () => {
      const { next, title, inside } = await setup();
      title.focus();
      await userEvent.tab();
      expect(document.activeElement).toBe(inside);
      await userEvent.tab();
      expect(document.activeElement).toBe(next);
      await userEvent.tab({ shift: true });
      expect(document.activeElement).toBe(inside);
    });

    it("stands after what returnFocus answers (the current task's row), else after the anchor's own control", async () => {
      const current = makeAnchor(300, 100, "current");
      const { title } = await setup({ returnFocus: () => current });
      current.focus();
      await userEvent.tab();
      expect(document.activeElement).toBe(title);
      await userEvent.tab({ shift: true });
      expect(document.activeElement).toBe(current);
    });

    it("leaves alone a Tab an inner control handled", async () => {
      const { title } = await setup();
      title.addEventListener("keydown", (e) => e.key === "Tab" && e.preventDefault());
      title.focus();
      await userEvent.tab({ shift: true });
      expect(document.activeElement).toBe(title);
    });
  });

  it("is focusable itself (tabindex -1), like Menu and Dialog", async () => {
    const screen = await render(Popover, { props: props(makeAnchor(100, 100)) });
    await expect.element(screen.getByRole("dialog")).toHaveAttribute("tabindex", "-1");
  });

  describe("stacking", () => {
    it("layers below a modal dialog and below a menu", () => {
      const z = (name: string) => Number(getComputedStyle(document.documentElement).getPropertyValue(name));
      expect(z("--z-popover")).toBeLessThan(z("--z-dialog"));
      expect(z("--z-popover")).toBeLessThan(z("--z-menu"));
    });

    it("paints under a modal Dialog opened over it", async () => {
      const screen = await render(Popover, { props: props(makeAnchor(100, 100)) });
      const el = screen.getByRole("dialog", { name: "Task" }).element();
      await vi.waitFor(() => expect(Math.round(el.getBoundingClientRect().top)).toBe(128));
      await render(Dialog, { props: { title: "Pick", onclose: () => {}, children: content } });
      const r = el.getBoundingClientRect();
      // A point of the popover that lies outside the dialog's panel but under its scrim.
      const hit = document.elementFromPoint(r.left + 10, r.top + 5);
      expect(hit).not.toBeNull();
      expect(el.contains(hit)).toBe(false);
    });

    it("does not close on a press on the backdrop of a Dialog opened over it (the palette over the compact editor)", async () => {
      const onclose = vi.fn();
      await render(Popover, { props: props(makeAnchor(100, 100), { onclose }) });
      const dialog = await render(Dialog, { props: { labelledby: "x", size: "md", placement: "top", padding: "none", sheet: true, onclose: () => {}, children: content } });
      const panel = document.querySelector('[aria-modal="true"]')!.getBoundingClientRect();
      // a point of the scrim below the panel
      const x = Math.round(panel.left + 20);
      const y = Math.round(panel.bottom + 40);
      const scrim = document.elementFromPoint(x, y)!;
      expect(scrim.closest('[aria-modal="true"]')).toBeNull();
      await userEvent.click(scrim, { position: { x: 5, y: 5 } });
      expect(onclose).not.toHaveBeenCalled();
      await dialog.unmount();
      await userEvent.click(makeAnchor(600, 500, "elsewhere"));
      expect(onclose).toHaveBeenCalledExactlyOnceWith("outside");
    });

    it("does not close on a press inside a modal element (a dialog opened over it)", async () => {
      const onclose = vi.fn();
      await render(Popover, { props: props(makeAnchor(100, 100), { onclose }) });
      const modal = document.createElement("div");
      modal.setAttribute("aria-modal", "true");
      modal.setAttribute("role", "dialog");
      modal.innerHTML = `<button type="button" style="position:fixed;left:600px;top:400px">Pick</button>`;
      document.body.append(modal);
      try {
        await userEvent.click(page.getByRole("button", { name: "Pick" }));
        expect(onclose).not.toHaveBeenCalled();
        await userEvent.click(makeAnchor(600, 500, "elsewhere"));
        expect(onclose).toHaveBeenCalledExactlyOnceWith("outside");
      } finally {
        modal.remove();
      }
    });
  });

  it("closes on a press inside the modal dialog it is mounted in, but outside itself (the schedule panel over the full editor)", async () => {
    const onclose = vi.fn();
    const modal = document.createElement("div");
    modal.setAttribute("aria-modal", "true");
    modal.setAttribute("role", "dialog");
    modal.innerHTML = `<button type="button" style="position:fixed;left:600px;top:400px">Behind</button>`;
    document.body.append(modal);
    try {
      const host = document.createElement("div");
      modal.append(host);
      await render(Popover, { props: props(makeAnchor(100, 100), { onclose }), target: host });
      await userEvent.click(page.getByRole("button", { name: "Inside" }));
      expect(onclose).not.toHaveBeenCalled();
      await userEvent.click(page.getByRole("button", { name: "Behind" }));
      expect(onclose).toHaveBeenCalledExactlyOnceWith("outside");
    } finally {
      modal.remove();
    }
  });

  describe("focus return (the rule of Menu and Dialog)", () => {
    it("returns focus to the element focused before opening when closed with focus inside", async () => {
      const opener = makeAnchor(500, 500, "opener");
      opener.focus();
      const screen = await render(Popover, { props: props(makeAnchor(100, 100)) });
      (screen.getByRole("textbox", { name: "Title" }).element() as HTMLElement).focus();
      await screen.rerender(props(makeAnchor(100, 100), { open: false }));
      expect(document.activeElement).toBe(opener);
    });

    it("falls back to the anchor when nothing was focused", async () => {
      const anchor = makeAnchor(100, 100);
      (document.activeElement as HTMLElement | null)?.blur();
      const screen = await render(Popover, { props: props(anchor) });
      (screen.getByRole("textbox", { name: "Title" }).element() as HTMLElement).focus();
      await screen.rerender(props(anchor, { open: false }));
      expect(document.activeElement).toBe(anchor);
    });

    it("does not take focus back when something else holds it", async () => {
      const opener = makeAnchor(500, 500, "opener");
      const other = makeAnchor(500, 600, "other");
      opener.focus();
      const screen = await render(Popover, { props: props(makeAnchor(100, 100)) });
      other.focus();
      await screen.rerender(props(makeAnchor(100, 100), { open: false }));
      expect(document.activeElement).toBe(other);
    });

    it("returnFocus, when it answers a connected element, is the target (the current task's row after a re-target)", async () => {
      const opener = makeAnchor(500, 500, "opener");
      const current = makeAnchor(500, 600, "current");
      opener.focus();
      const screen = await render(Popover, { props: props(makeAnchor(100, 100), { returnFocus: () => current }) });
      (screen.getByRole("textbox", { name: "Title" }).element() as HTMLElement).focus();
      await screen.rerender(props(makeAnchor(100, 100), { open: false, returnFocus: () => current }));
      expect(document.activeElement).toBe(current);
    });

    it("returnFocus answering nothing (or a detached element) falls back to the opener", async () => {
      const opener = makeAnchor(500, 500, "opener");
      const detached = document.createElement("button");
      opener.focus();
      const screen = await render(Popover, { props: props(makeAnchor(100, 100), { returnFocus: () => detached }) });
      (screen.getByRole("textbox", { name: "Title" }).element() as HTMLElement).focus();
      await screen.rerender(props(makeAnchor(100, 100), { open: false, returnFocus: () => null }));
      expect(document.activeElement).toBe(opener);
    });

    it("returns focus when the popover is unmounted with focus inside", async () => {
      const opener = makeAnchor(500, 500, "opener");
      opener.focus();
      const screen = await render(Popover, { props: props(makeAnchor(100, 100)) });
      (screen.getByRole("textbox", { name: "Title" }).element() as HTMLElement).focus();
      screen.unmount();
      expect(document.activeElement).toBe(opener);
    });
  });

  describe("touch", () => {
    function touch(type: string, target: Element, x: number, y: number) {
      target.dispatchEvent(
        new PointerEvent(type, { pointerType: "touch", pointerId: 7, clientX: x, clientY: y, bubbles: true, composed: true }),
      );
    }

    it("a press that becomes a scroll (pointercancel) does not close", async () => {
      const onclose = vi.fn();
      const outside = makeAnchor(600, 300, "elsewhere");
      await render(Popover, { props: props(makeAnchor(100, 100), { onclose }) });
      touch("pointerdown", outside, 610, 310);
      touch("pointercancel", outside, 610, 380);
      touch("pointerup", outside, 610, 380);
      expect(onclose).not.toHaveBeenCalled();
    });

    it("a touch that moves beyond the slop before lifting does not close", async () => {
      const onclose = vi.fn();
      const outside = makeAnchor(600, 300, "elsewhere");
      await render(Popover, { props: props(makeAnchor(100, 100), { onclose }) });
      touch("pointerdown", outside, 610, 310);
      touch("pointerup", outside, 610, 370);
      expect(onclose).not.toHaveBeenCalled();
    });

    it("a tap (lift within the slop) closes with 'outside'", async () => {
      const onclose = vi.fn();
      const outside = makeAnchor(600, 300, "elsewhere");
      await render(Popover, { props: props(makeAnchor(100, 100), { onclose }) });
      touch("pointerdown", outside, 610, 310);
      expect(onclose).not.toHaveBeenCalled();
      touch("pointerup", outside, 612, 311);
      expect(onclose).toHaveBeenCalledExactlyOnceWith("outside");
    });

    it("a tap inside the popover never closes", async () => {
      const onclose = vi.fn();
      const screen = await render(Popover, { props: props(makeAnchor(100, 100), { onclose }) });
      const inside = screen.getByRole("button", { name: "Inside" }).element();
      touch("pointerdown", inside, 150, 150);
      touch("pointerup", inside, 150, 150);
      expect(onclose).not.toHaveBeenCalled();
    });
  });
});
