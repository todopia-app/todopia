import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cdp, page, server, userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../lib/ui/tokens.css";
import { commandDefs, createCommands, createRegistry } from "../lib/commands";
import { fakeContext, fakeEngine } from "../../test/commands-fixtures";
import SidebarResizerHarness from "../../test/SidebarResizerHarness.svelte";
import { createSidebarView, type AppSidebarView } from "./sidebar-view.svelte";

// The drag handle (the sidebar polish): a vertical separator with a window-splitter's keys, a
// double-click reset, and a drag that shows its width live (`--sidebar-w`) and commits it once,
// on release, through `sidebar.setWidth`.

let target: HTMLElement;
let view: AppSidebarView;

async function setup(width = 320) {
  view = createSidebarView(null);
  view.setWidth(width);
  const ctx = fakeContext(fakeEngine({ reactive: true }), { view });
  const commands = createCommands(ctx, createRegistry(commandDefs));
  await render(SidebarResizerHarness, { props: { commands, view }, target });
  return commands;
}

const handle = () => page.getByRole("separator", { name: "Resize sidebar" });
const panelWidth = () => document.querySelector<HTMLElement>('[data-testid="panel"]')!.getBoundingClientRect().width;

beforeEach(async () => {
  await page.viewport(1200, 800);
  target = document.body.appendChild(document.createElement("div"));
});
afterEach(() => {
  target.remove();
});

describe("SidebarResizer", () => {
  it("is a focusable vertical separator that reports its width and bounds", async () => {
    await setup();
    const el = handle().element();
    expect(el.getAttribute("aria-orientation")).toBe("vertical");
    expect(el.getAttribute("tabindex")).toBe("0");
    expect(el.getAttribute("aria-valuenow")).toBe("320");
    expect(el.getAttribute("aria-valuemin")).toBe("240");
    // 1200 px window: 560 fits (the calendar keeps 640).
    expect(el.getAttribute("aria-valuemax")).toBe("560");
    expect(panelWidth()).toBe(320);
  });

  it("the maximum leaves the calendar 360 px, and the panel follows the window", async () => {
    await page.viewport(800, 800);
    await setup(560);
    expect(handle().element().getAttribute("aria-valuemax")).toBe("440");
    expect(handle().element().getAttribute("aria-valuenow")).toBe("440");
    expect(panelWidth()).toBe(440);
    expect(view.width).toBe(560);
  });

  it("← widens and → narrows by 16 px (the panel is on the right), Home and End go to the ends", async () => {
    await setup();
    handle().element().focus();
    await userEvent.keyboard("{ArrowLeft}");
    expect(view.width).toBe(336);
    expect(panelWidth()).toBe(336);
    expect(handle().element().getAttribute("aria-valuenow")).toBe("336");
    await userEvent.keyboard("{ArrowRight}{ArrowRight}");
    expect(view.width).toBe(304);
    await userEvent.keyboard("{Home}");
    expect(view.width).toBe(240);
    await userEvent.keyboard("{ArrowRight}");
    expect(view.width).toBe(240);
    await userEvent.keyboard("{End}");
    expect(view.width).toBe(560);
    await userEvent.keyboard("{ArrowLeft}");
    expect(view.width).toBe(560);
  });

  it("End stops at what the window leaves the calendar", async () => {
    await page.viewport(900, 800);
    await setup();
    handle().element().focus();
    await userEvent.keyboard("{End}");
    expect(view.width).toBe(540);
    expect(handle().element().getAttribute("aria-valuemax")).toBe("540");
  });

  it("a double-click resets the width", async () => {
    await setup(450);
    expect(panelWidth()).toBe(450);
    await handle().dblClick();
    expect(view.width).toBe(320);
    expect(panelWidth()).toBe(320);
  });

  /** Drags the handle's centre by `dx` px (negative: left) with the real mouse. */
  async function dragBy(dx: number) {
    const box = handle().element().getBoundingClientRect();
    const goal = box.left + box.width / 2 + dx;
    // The drop target is the element under the goal: the calendar left of the handle, the panel right of it.
    const id = dx < 0 ? "main" : "panel";
    const under = document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!.getBoundingClientRect();
    await userEvent.dragAndDrop(handle(), page.getByTestId(id), {
      sourcePosition: { x: box.width / 2, y: 100 },
      targetPosition: { x: Math.min(under.width - 8, Math.max(1, goal - under.left)), y: 100 },
    });
  }

  it("dragging left widens the panel and commits once, on release", async () => {
    const commands = await setup();
    await dragBy(-80);
    expect(view.width).toBe(400);
    expect(panelWidth()).toBe(400);
    expect(commands.canUndo).toBe(false); // a view-state change is no undo step
  });

  it("dragging right narrows it", async () => {
    await setup(400);
    await dragBy(100);
    expect(Math.abs(view.width - 300)).toBeLessThanOrEqual(1);
    expect(Math.abs(panelWidth() - 300)).toBeLessThanOrEqual(1);
  });

  it("a drag takes no focus: it stays where it was, and the handle shows no ring after it (owner, 2026-11-22)", async () => {
    await setup();
    const before = target.appendChild(document.createElement("button"));
    before.textContent = "Card";
    before.focus();
    await dragBy(-80);
    expect(view.width).toBe(400);
    expect(document.activeElement).toBe(before);
    expect(handle().element().matches(":focus")).toBe(false);
  });

  it("a drag is held between the bounds", async () => {
    await setup();
    await dragBy(-700);
    expect(view.width).toBe(560);
    await dragBy(700);
    expect(view.width).toBe(240);
    expect(panelWidth()).toBe(240);
  });

  /**
   * The real mouse through CDP (Chromium only): `steps` are `[type, x]` in the test page's pixels, sent in order; the
   * test runs in an iframe that may be offset and scaled, and CDP input is in the top page's pixels.
   */
  async function mouse(steps: [type: "mousePressed" | "mouseMoved" | "mouseReleased", x: number][], clickCount = 1) {
    const frame = window.frameElement!.getBoundingClientRect();
    const scale = frame.width / innerWidth;
    const y = handle().element().getBoundingClientRect().top + 100;
    for (const [type, x] of steps)
      await cdp().send("Input.dispatchMouseEvent", {
        type,
        x: frame.left + x * scale,
        y: frame.top + y * scale,
        button: "left",
        buttons: type === "mouseReleased" ? 0 : 1,
        clickCount,
      });
  }
  const centre = () => {
    const box = handle().element().getBoundingClientRect();
    return box.left + box.width / 2;
  };

  // After a drag the handle sits under the pointer, so grabbing it again at once is the platform's second click
  // (clickCount 2): the browser ends that drag with a `dblclick`, which must not reset the width just committed.
  it.runIf(server.browser === "chromium")("a second drag straight after the first keeps its width (no double-click reset)", async () => {
    await setup();
    const x = centre();
    await mouse([["mousePressed", x], ["mouseMoved", x - 40], ["mouseMoved", x - 80], ["mouseReleased", x - 80]]);
    await expect.poll(() => view.width).toBe(400);
    // The handle moved with the panel: it is under the pointer again.
    await mouse([["mousePressed", x - 80], ["mouseMoved", x - 100], ["mouseMoved", x - 120], ["mouseReleased", x - 120]], 2);
    await expect.poll(() => view.width).toBe(440);
    await new Promise((r) => setTimeout(r, 50));
    expect(view.width).toBe(440);
  });

  // A quick flick: the release may come further on than the last move the page saw; the width is where it was let go.
  it.runIf(server.browser === "chromium")("a release beyond the last move commits the release's place", async () => {
    await setup();
    const x = centre();
    await mouse([["mousePressed", x], ["mouseMoved", x - 40], ["mouseReleased", x - 120]]);
    await expect.poll(() => view.width).toBe(440);
    expect(panelWidth()).toBe(440);
  });

  // A fast flick in Chrome (owner's log, 2026-12-16): the browser learns of the release from a move with no button held,
  // releases the capture itself and sends no `pointerup`. That `lostpointercapture` (no button held) is the release.
  it.runIf(server.browser === "chromium")("a capture lost with the button up is the release: the width is kept", async () => {
    await setup();
    const x = centre();
    await mouse([["mousePressed", x], ["mouseMoved", x - 40], ["mouseMoved", x - 80]]);
    const el = handle().element();
    el.dispatchEvent(new PointerEvent("lostpointercapture", { pointerId: 1, isPrimary: true, pointerType: "mouse", buttons: 0, clientX: x - 120 }));
    await expect.poll(() => view.width).toBe(440);
    await mouse([["mouseReleased", x - 120]]);
    expect(view.width).toBe(440);
    expect(panelWidth()).toBe(440);
  });

  it.runIf(server.browser === "chromium")("a capture lost while the button is held drops the drag", async () => {
    await setup();
    const x = centre();
    await mouse([["mousePressed", x], ["mouseMoved", x - 40], ["mouseMoved", x - 80]]);
    const el = handle().element();
    el.dispatchEvent(new PointerEvent("lostpointercapture", { pointerId: 1, isPrimary: true, pointerType: "mouse", buttons: 1, clientX: x - 80 }));
    await mouse([["mouseReleased", x - 80]]);
    await new Promise((r) => setTimeout(r, 50));
    expect(view.width).toBe(320);
    expect(panelWidth()).toBe(320);
  });
});
