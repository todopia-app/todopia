import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import { createRawSnippet } from "svelte";
import "../../ui/tokens.css";
import { TOUCH_HOLD_MS } from "../../model/gesture";
import { createDrag, type Drag } from "./drag.svelte";
import DragGhost from "./DragGhost.svelte";
import { createDropZones, type DropZone } from "./zones";

// The drag layer's ⌥ (duplicate spec §6.1, plan R8) on real elements, Chromium and WebKit: synthetic
// mouse `PointerEvent`s (the session's listeners are on the window) and `KeyboardEvent`s for Alt.

type Item = { id: string };
type Target = { kind: "move" | "none" };

const frames = (n = 3): Promise<void> =>
  new Promise((res) => {
    const next = (i: number) => (i === 0 ? res() : requestAnimationFrame(() => next(i - 1)));
    next(n);
  });

let cleanup: (() => void)[] = [];
afterEach(() => {
  for (const fn of cleanup.reverse()) fn();
  cleanup = [];
});

interface Setup {
  drag: Drag<Item>;
  resolve: ReturnType<typeof vi.fn>;
  drop: ReturnType<typeof vi.fn>;
  source: HTMLElement;
  scroller: HTMLElement;
  zones: ReturnType<typeof createDropZones<Item>>;
}

function setup(copies?: (item: Item) => boolean): Setup {
  const scroller = document.createElement("div");
  scroller.style.cssText = "position:fixed;left:0;top:0;width:200px;height:200px;overflow:auto";
  const source = document.createElement("div");
  source.style.cssText = "height:40px";
  const other = document.createElement("div");
  other.style.cssText = "height:40px";
  scroller.append(source, other);
  document.body.append(scroller);
  const resolve = vi.fn((_item: Item, _y: number, _copy: boolean) => ({ target: { kind: "move" } as Target, indicator: { kind: "none" } as const }));
  const drop = vi.fn();
  const zones = createDropZones<Item>();
  const drag = createDrag<Item, Target>({ scroller: () => scroller, resolve, drop, zones, ...(copies ? { copies } : {}) });
  const action = drag.source(source, { item: { id: "a" }, enabled: true });
  cleanup.push(() => {
    drag.dispose();
    action?.destroy?.();
    scroller.remove();
  });
  return { drag, resolve, drop, source, scroller, zones };
}

const pointer = (type: string, x: number, y: number, init: PointerEventInit = {}) =>
  new PointerEvent(type, { pointerId: 1, pointerType: "mouse", isPrimary: true, button: 0, buttons: type === "pointerup" ? 0 : 1, clientX: x, clientY: y, bubbles: true, cancelable: true, ...init });
const down = (s: Setup, init: PointerEventInit = {}) => s.source.dispatchEvent(pointer("pointerdown", 10, 10, init));
const move = (x: number, y: number, init: PointerEventInit = {}) => window.dispatchEvent(pointer("pointermove", x, y, init));
const up = (x: number, y: number, init: PointerEventInit = {}) => window.dispatchEvent(pointer("pointerup", x, y, init));
const alt = (type: "keydown" | "keyup") => {
  const e = new KeyboardEvent(type, { key: "Alt", altKey: type === "keydown", bubbles: true, cancelable: true });
  window.dispatchEvent(e);
  return e;
};

/** A mouse drag begun on the source: down, then a move past the threshold. */
async function start(s: Setup, init: PointerEventInit = {}) {
  down(s, init);
  move(10, 60, init);
  await frames();
}

describe("the drag layer's ⌥", () => {
  it("a mouse drag with altKey reports copy and passes it to resolve and drop", async () => {
    const s = setup(() => true);
    await start(s, { altKey: true });
    expect(s.drag.copy).toBe(true);
    expect(s.resolve).toHaveBeenLastCalledWith({ id: "a" }, expect.any(Number), true, expect.any(Number));
    up(10, 60, { altKey: true });
    expect(s.drop).toHaveBeenCalledWith({ id: "a" }, { kind: "move" }, true);
    expect(s.drag.copy).toBe(false);
  });

  it("a ⌥ keydown with a still pointer switches to copy and re-resolves once; keyup switches back", async () => {
    const s = setup(() => true);
    await start(s);
    expect(s.drag.copy).toBe(false);
    s.resolve.mockClear();
    alt("keydown");
    await frames();
    expect(s.drag.copy).toBe(true);
    expect(s.resolve).toHaveBeenCalledTimes(1);
    expect(s.resolve).toHaveBeenLastCalledWith({ id: "a" }, expect.any(Number), true, expect.any(Number));
    s.resolve.mockClear();
    alt("keyup");
    await frames();
    expect(s.drag.copy).toBe(false);
    expect(s.resolve).toHaveBeenCalledTimes(1);
    expect(s.resolve).toHaveBeenLastCalledWith({ id: "a" }, expect.any(Number), false, expect.any(Number));
    up(10, 60);
    expect(s.drop).toHaveBeenCalledWith({ id: "a" }, { kind: "move" }, false);
  });

  it("Alt keydown and keyup during a drag are prevented; outside a drag they are not", async () => {
    const s = setup(() => true);
    expect(alt("keydown").defaultPrevented).toBe(false);
    down(s); // pressing: no drag yet
    expect(alt("keydown").defaultPrevented).toBe(false);
    move(10, 60);
    await frames();
    expect(alt("keydown").defaultPrevented).toBe(true);
    expect(alt("keyup").defaultPrevented).toBe(true);
    up(10, 60);
    expect(alt("keyup").defaultPrevented).toBe(false);
  });

  it("copies: () => false keeps copy false with ⌥ held", async () => {
    const s = setup(() => false);
    await start(s, { altKey: true });
    alt("keydown");
    await frames();
    expect(s.drag.copy).toBe(false);
    up(10, 60, { altKey: true });
    expect(s.drop).toHaveBeenCalledWith({ id: "a" }, { kind: "move" }, false);
  });

  it("without copies a drag never copies", async () => {
    const s = setup();
    await start(s, { altKey: true });
    expect(s.drag.copy).toBe(false);
  });

  it("a touch drag never copies", async () => {
    const s = setup(() => true);
    down(s, { pointerType: "touch", altKey: true });
    await new Promise((res) => setTimeout(res, TOUCH_HOLD_MS + 60));
    move(10, 60, { pointerType: "touch", altKey: true });
    await frames();
    expect(s.drag.active).toBeDefined();
    alt("keydown");
    await frames();
    expect(s.drag.copy).toBe(false);
    up(10, 60, { pointerType: "touch", altKey: true });
    expect(s.drop).toHaveBeenCalledWith({ id: "a" }, { kind: "move" }, false);
  });

  it("a pen drag with ⌥ held never copies", async () => {
    const s = setup(() => true);
    await start(s, { pointerType: "pen", altKey: true });
    expect(s.drag.active).toBeDefined();
    alt("keydown");
    await frames();
    expect(s.drag.copy).toBe(false);
    up(10, 60, { pointerType: "pen", altKey: true });
    expect(s.drop).toHaveBeenCalledWith({ id: "a" }, { kind: "move" }, false);
  });

  it("over a zone, over and drop receive copy", async () => {
    const s = setup(() => true);
    const el = document.createElement("div");
    el.style.cssText = "position:fixed;left:300px;top:0;width:200px;height:200px";
    document.body.append(el);
    cleanup.push(() => el.remove());
    const zone: DropZone<Item> = {
      element: () => el,
      accepts: () => true,
      over: vi.fn(() => ({ allowed: true })),
      leave: vi.fn(),
      drop: vi.fn(),
    };
    s.zones.register(zone);
    await start(s);
    move(350, 100);
    await frames();
    expect(zone.over).toHaveBeenLastCalledWith({ id: "a" }, 350, 100, false);
    alt("keydown");
    await frames();
    expect(zone.over).toHaveBeenLastCalledWith({ id: "a" }, 350, 100, true);
    up(350, 100, { altKey: true });
    expect(zone.drop).toHaveBeenCalledWith({ id: "a" }, 350, 100, true);
  });
});

describe("DragGhost", () => {
  const ghost = { ghost: { x: 0, y: 0, width: 100 } };
  const children = createRawSnippet(() => ({ render: () => "<span>row</span>" }));
  const badge = () => document.querySelector("[data-drag-count]")?.textContent;

  it('badge "+" for one item and "+3" for a set while copying; "3" while moving', async () => {
    const s = await render(DragGhost, { props: { drag: ghost, children, copy: true } });
    expect(badge()).toBe("+");
    await s.rerender({ count: 3, copy: true });
    expect(badge()).toBe("+3");
    await s.rerender({ count: 3, copy: false });
    expect(badge()).toBe("3");
    await s.rerender({ count: 1, copy: false });
    expect(badge()).toBeUndefined();
  });
});

describe("a zone that refuses the item (notes 2026-11-21)", () => {
  /** A zone right of the scroller (x 300-500) that never accepts: the calendar under a note or a list. */
  function refusing(s: Setup) {
    const el = document.createElement("div");
    el.style.cssText = "position:fixed;left:300px;top:0;width:200px;height:200px";
    document.body.append(el);
    const zone: DropZone<Item> = { element: () => el, accepts: () => false, over: vi.fn(() => ({ allowed: true })), leave: vi.fn(), drop: vi.fn() };
    cleanup.push(s.zones.register(zone), () => el.remove());
    return zone;
  }

  it("a release over it drops nothing, nor does the zone: the item stays where it was", async () => {
    const s = setup();
    const zone = refusing(s);
    await start(s);
    move(400, 120);
    await frames();
    s.resolve.mockClear();
    move(400, 150);
    await frames();
    expect(s.resolve).not.toHaveBeenCalled();
    up(400, 150);
    expect(s.drop).not.toHaveBeenCalled();
    expect(zone.drop).not.toHaveBeenCalled();
    expect(zone.over).not.toHaveBeenCalled();
  });

  it("back over the scroller the drag resolves and drops again; outside both it still drops by height", async () => {
    const s = setup();
    refusing(s);
    await start(s);
    move(400, 120);
    await frames();
    move(100, 120);
    await frames();
    up(100, 120);
    expect(s.drop).toHaveBeenCalledTimes(1);
    const t = setup();
    refusing(t);
    await start(t);
    move(250, 120); // right of the scroller, left of the zone: no zone there
    await frames();
    up(250, 120);
    expect(t.drop).toHaveBeenCalledTimes(1);
  });
});
