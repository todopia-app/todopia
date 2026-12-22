import { afterEach, describe, expect, it, vi } from "vitest";
import { mountMascot3D } from "./engine";
import { createMascotStage } from "./stage";
import { loadMascotTheme } from "./themes";
import type { MascotHandle } from "./types";

// The engine in a real browser (WebGL): the app's big mascot grows by a CSS transform and resizes its canvas once,
// so the drawing buffer must follow the layout size, not the transformed rect, and a resize must not leave a
// cleared (blank) canvas on screen until the next loop tick.

const getContext = HTMLCanvasElement.prototype.getContext;
let handle: MascotHandle | null = null;
let host: HTMLElement | null = null;

function mount(size: number, style = "", options?: Parameters<typeof mountMascot3D>[3], onReady?: () => void): { container: HTMLElement; canvas: HTMLCanvasElement } {
  host = document.createElement("div");
  host.style.cssText = "position: fixed; left: 0; top: 0;";
  const container = document.createElement("div");
  container.style.cssText = `position: relative; width: ${size}px; height: ${size}px; ${style}`;
  host.append(container);
  document.body.append(host);
  handle = mountMascot3D(container, null, onReady, options);
  expect(handle, "WebGL is available in the test browser").not.toBeNull();
  const canvas = container.querySelector("canvas")!;
  canvas.style.cssText = "position: absolute; inset: 0; width: 100%; height: 100%;";
  return { container, canvas };
}

/** `mount`, once it has drawn: its shaders are compiled beside the page first. */
async function mounted(size: number, options?: Parameters<typeof mountMascot3D>[3]) {
  const ready = vi.fn();
  const place = mount(size, "", options, ready);
  await vi.waitFor(() => expect(ready).toHaveBeenCalled(), { timeout: 10_000 });
  return place;
}

const frame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));

afterEach(() => {
  handle?.dispose();
  handle = null;
  host?.remove();
  host = null;
  HTMLCanvasElement.prototype.getContext = getContext;
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Counts the frames the engine asks for in `ms`. */
async function framesDuring(ms: number): Promise<number> {
  const raf = window.requestAnimationFrame;
  let n = 0;
  window.requestAnimationFrame = (cb) => {
    n++;
    return raf.call(window, cb);
  };
  await sleep(ms);
  window.requestAnimationFrame = raf;
  return n;
}

describe("mascot engine sizing", () => {
  it("the drawing buffer follows the layout size under a transform", async () => {
    const { canvas } = mount(46, "transform: scale(4); transform-origin: 0 0;");
    await frame();
    await frame();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    expect(canvas.width).toBe(Math.round(canvas.clientWidth * dpr));
    expect(canvas.width).toBe(Math.round(46 * dpr));
  });

  it("a resize draws the current pose before paint (no blank frame)", async () => {
    // Keep the buffer readable after compositing, so the test can look at it from a resize observer.
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, attrs?: object) {
      return getContext.call(this, type as "webgl2", { ...attrs, preserveDrawingBuffer: true });
    } as typeof getContext;
    const { container, canvas } = await mounted(120);
    for (let i = 0; i < 4; i++) await frame();
    const before = canvas.width;
    const seen = await new Promise<{ alpha: number; width: number }>((resolve) => {
      // Created after the engine's observer, so it is called after it, in the same delivery, before any paint.
      const ro = new ResizeObserver(() => {
        if (container.clientWidth !== 240) return; // the observation's first, initial delivery
        ro.disconnect();
        const gl = canvas.getContext("webgl2") as WebGL2RenderingContext;
        const px = new Uint8Array(4);
        gl.readPixels(Math.floor(canvas.width / 2), Math.floor(canvas.height / 2), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
        resolve({ alpha: px[3]!, width: canvas.width });
      });
      ro.observe(container);
      requestAnimationFrame(() => {
        container.style.width = "240px";
        container.style.height = "240px";
      });
    });
    expect(seen.width, "the engine resized its buffer before this observer ran").toBe(before * 2);
    expect(seen.alpha).toBeGreaterThan(0);
  });
});

/** A driver that compiles beside the page, whatever this browser's does, and says when it is `done`; it counts the draws. */
function slowDriver() {
  const PARALLEL_COMPILE = "KHR_parallel_shader_compile";
  const COMPLETION_STATUS = 0x91b1;
  const driver = { done: false, draws: 0 };
  HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, attrs?: object) {
    const gl = getContext.call(this, type as "webgl2", attrs) as WebGL2RenderingContext | null;
    if (!gl || !type.startsWith("webgl")) return gl;
    const extension = gl.getExtension.bind(gl) as (name: string) => unknown;
    gl.getExtension = ((name: string) => (name === PARALLEL_COMPILE ? {} : extension(name))) as typeof gl.getExtension;
    const status = gl.getProgramParameter.bind(gl);
    gl.getProgramParameter = (program, name) => (name === COMPLETION_STATUS ? driver.done : status(program, name));
    const elements = gl.drawElements.bind(gl);
    gl.drawElements = (...a) => (driver.draws++, elements(...a));
    return gl;
  } as typeof getContext;
  return driver;
}

describe("mascot engine start", () => {
  it("draws nothing and is not ready until its shaders are compiled, which the page does not wait for", async () => {
    const driver = slowDriver();
    const ready = vi.fn();
    mount(120, "", undefined, ready);
    driver.draws = 0; // the studio light it is lit by is drawn at the mount
    await sleep(300);
    expect(driver.draws).toBe(0);
    expect(ready).not.toHaveBeenCalled();
    driver.done = true;
    await vi.waitFor(() => expect(ready).toHaveBeenCalledOnce(), { timeout: 5000 });
    expect(driver.draws).toBeGreaterThan(0);
  });

  it("disposed before its shaders are compiled, it stays away", async () => {
    const ready = vi.fn();
    const { container } = mount(120, "", undefined, ready);
    handle!.dispose();
    await sleep(300);
    expect(ready).not.toHaveBeenCalled();
    expect(container.querySelector("canvas")).toBeNull();
  });

  it("a context lost while they compile is not ready until it is restored", async () => {
    const driver = slowDriver();
    const ready = vi.fn();
    const { canvas } = mount(120, "", undefined, ready);
    const context = (canvas.getContext("webgl2") as WebGL2RenderingContext).getExtension("WEBGL_lose_context")!;
    const lost = new Promise((resolve) => canvas.addEventListener("webglcontextlost", resolve, { once: true }));
    context.loseContext();
    await lost;
    driver.done = true;
    await sleep(300);
    expect(ready).not.toHaveBeenCalled();
    context.restoreContext();
    await vi.waitFor(() => expect(ready).toHaveBeenCalledOnce(), { timeout: 5000 });
  });
});

describe("mascot engine idle stop and pause", () => {
  it("with idleStopMs the loop stops once still; a pointer move wakes it", async () => {
    await mounted(120, { idleStopMs: 300 });
    // Until it is still: on a loaded machine without a GPU its springs take seconds of slow frames.
    await expect.poll(() => framesDuring(400), { timeout: 10_000 }).toBe(0);
    window.dispatchEvent(new PointerEvent("pointermove", { clientX: 10, clientY: 10 }));
    expect(await framesDuring(200)).toBeGreaterThan(0);
  });

  it("without idleStopMs (the landing) it never stops", async () => {
    await mounted(120);
    await sleep(1500);
    expect(await framesDuring(400)).toBeGreaterThan(0);
  });

  it("paused, it draws nothing and ignores the pointer until resumed", async () => {
    await mounted(120);
    await sleep(300);
    handle!.setPaused(true);
    window.dispatchEvent(new PointerEvent("pointermove", { clientX: 10, clientY: 10 }));
    expect(await framesDuring(300)).toBe(0);
    handle!.setPaused(false);
    expect(await framesDuring(200)).toBeGreaterThan(0);
  });

  it("setAdoring wakes an idle-stopped mascot, keeps it alive while adoring, and lets it settle after", async () => {
    await mounted(120, { idleStopMs: 250 });
    await expect.poll(() => framesDuring(350), { timeout: 10_000 }).toBe(0);
    handle!.setAdoring(true);
    expect(await framesDuring(350)).toBeGreaterThan(0);
    await sleep(300);
    expect(await framesDuring(250)).toBeGreaterThan(0);
    handle!.setAdoring(false);
    await expect.poll(() => framesDuring(350), { timeout: 10_000 }).toBe(0);
  });
});

describe("mascot engine, the final review's findings", () => {

  it("a lost context calls onContextLost; a restored one calls onContextRestored", async () => {
    const lost = vi.fn();
    const restored = vi.fn();
    const { canvas } = await mounted(120, { onContextLost: lost, onContextRestored: restored });
    await sleep(100);
    const gl = (canvas.getContext("webgl2") ?? canvas.getContext("webgl")) as WebGLRenderingContext;
    const ext = gl.getExtension("WEBGL_lose_context")!;
    ext.loseContext();
    await vi.waitFor(() => expect(lost).toHaveBeenCalledTimes(1));
    ext.restoreContext();
    await vi.waitFor(() => expect(restored).toHaveBeenCalledTimes(1));
  });

  it("cancelPress ends a grab without its release: no grabbing look, the capture released, the release ignored", async () => {
    const { container } = await mounted(120);
    await sleep(100);
    // A synthetic pointer is never active, so the capture is the test's own.
    const captured = new Set<number>();
    container.setPointerCapture = (id) => void captured.add(id);
    container.releasePointerCapture = (id) => void captured.delete(id);
    container.hasPointerCapture = (id) => captured.has(id);
    const at = { clientX: 60, clientY: 60, pointerId: 7, pointerType: "mouse", button: 0, bubbles: true };
    container.dispatchEvent(new PointerEvent("pointerdown", at));
    expect(container.classList.contains("is-grabbing"), "the press lands on the mascot's body").toBe(true);
    expect(captured.has(7)).toBe(true);
    handle!.cancelPress();
    expect(container.classList.contains("is-grabbing")).toBe(false);
    expect(captured.has(7)).toBe(false);
    container.dispatchEvent(new PointerEvent("pointerup", at));
    expect(container.classList.contains("is-grabbing")).toBe(false);
  });

  for (const [how, lose] of [
    ["the mouse comes back with no button down", () => window.dispatchEvent(new PointerEvent("pointermove", { clientX: 90, clientY: 90, pointerId: 7, pointerType: "mouse", buttons: 0 }))],
    ["the capture is lost", (c: HTMLElement) => c.dispatchEvent(new PointerEvent("lostpointercapture", { clientX: 90, clientY: 90, pointerId: 7, pointerType: "mouse" }))],
  ] as const) {
    it(`lets go of a grab whose release never came: ${how}`, async () => {
      const { container } = await mounted(120);
      await sleep(100);
      container.setPointerCapture = () => {};
      container.hasPointerCapture = () => false;
      const at = { clientX: 60, clientY: 60, pointerId: 7, pointerType: "mouse", button: 0, buttons: 1, bubbles: true };
      container.dispatchEvent(new PointerEvent("pointerdown", at));
      container.dispatchEvent(new PointerEvent("pointermove", { ...at, clientY: 100 }));
      expect(container.classList.contains("is-grabbing")).toBe(true);
      lose(container);
      expect(container.classList.contains("is-grabbing")).toBe(false);
    });
  }

  it("a press anywhere wakes an idle mascot to look at it (a tap on a phone has no pointermove)", async () => {
    await mounted(120, { idleStopMs: 300 });
    await expect.poll(() => framesDuring(400), { timeout: 10_000 }).toBe(0);
    const raf = window.requestAnimationFrame;
    let n = 0;
    window.requestAnimationFrame = (cb) => {
      n++;
      return raf.call(window, cb);
    };
    window.dispatchEvent(new PointerEvent("pointerdown", { clientX: 5, clientY: 400, pointerType: "touch" }));
    await sleep(200);
    window.requestAnimationFrame = raf;
    expect(n).toBeGreaterThan(0);
  });
});

describe("mascot engine props", () => {
  it("over a prop beside the mascot it says so, and a press there takes no hold of the mascot", async () => {
    await loadMascotTheme("olive");
    const { container } = await mounted(400);
    handle!.setTheme("olive");
    container.setPointerCapture = () => {}; // a synthetic pointer is never active
    container.hasPointerCapture = () => false;
    await sleep(300);
    const press = (type: string, x: number, y: number) =>
      container.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, pointerId: 7, pointerType: "mouse", bubbles: true }));
    // Where the cruet stands is the theme's: the first spot of a sweep that is over a prop.
    const over = (kind: string) => {
      for (let y = 10; y < 400; y += 10)
        for (let x = 10; x < 400; x += 10) {
          press("pointermove", x, y);
          if (container.classList.contains(`is-over-${kind}`)) return [x, y] as const;
        }
      throw new Error(`nothing of the ${kind} under the pointer`);
    };
    const [x, y] = over("prop");
    expect(container.classList.contains("is-over-mascot")).toBe(false);
    press("pointerdown", x, y);
    expect(container.classList.contains("is-grabbing")).toBe(false);
    press("pointerup", x, y);
    press("pointerdown", ...over("mascot"));
    expect(container.classList.contains("is-over-prop")).toBe(false);
    expect(container.classList.contains("is-grabbing")).toBe(true);
  });
});

describe("mascot engine compact mode", () => {
  it("mounts compact with idleStopMs, wakes on setCompact(false), settles, and reverses mid-reveal", async () => {
    // Each stop is waited for: a frame moves the springs by 50 ms at most, so a runner drawing without a GPU (3 to 13
    // frames a second) settles seconds later than a laptop.
    const stopped = () => expect.poll(() => framesDuring(400), { timeout: 10_000 }).toBe(0);
    const running = () => expect.poll(() => framesDuring(180), { timeout: 10_000 }).toBeGreaterThan(0);
    await mounted(120, { idleStopMs: 300, compact: true });
    await stopped();

    handle!.setCompact(false);
    await running();
    await stopped();

    // Mid-reveal reversal back to compact settles cleanly too.
    handle!.setCompact(false);
    await sleep(60);
    handle!.setCompact(true);
    await running();
    await stopped();
  });

  it("under prefers-reduced-motion: reduce, setCompact renders immediately without starting a loop", async () => {
    const matchMedia = window.matchMedia;
    window.matchMedia = ((query: string) => {
      if (query === "(prefers-reduced-motion: reduce)") {
        return {
          matches: true,
          media: query,
          onchange: null,
          addEventListener: () => {},
          removeEventListener: () => {},
          addListener: () => {},
          removeListener: () => {},
          dispatchEvent: () => false,
        } as unknown as MediaQueryList;
      }
      return matchMedia.call(window, query);
    }) as typeof window.matchMedia;

    try {
      await mounted(120, { compact: true });
      handle!.setCompact(false);
      expect(await framesDuring(200)).toBe(0);
    } finally {
      window.matchMedia = matchMedia;
    }
  });
});


describe("mascots on a shared stage", () => {
  const drawn = (canvas: HTMLCanvasElement) =>
    canvas.getContext("2d")!.getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data[3]! > 0;

  it("several draw into their own 2D canvases on one WebGL context, sleep, and wake one by one", async () => {
    const contexts = new Set<HTMLCanvasElement>();
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, attrs?: object) {
      if (type.startsWith("webgl")) contexts.add(this);
      return getContext.call(this, type as "webgl2", attrs);
    } as typeof getContext;

    const stage = createMascotStage()!;
    host = document.createElement("div");
    host.style.cssText = "position: fixed; left: 0; top: 0; display: flex;";
    document.body.append(host);
    const all = [0, 1, 2].map(() => {
      const slot = document.createElement("div");
      slot.style.cssText = "position: relative; width: 80px; height: 80px;";
      host!.append(slot);
      const seat = stage.seat();
      const draw = vi.spyOn(seat, "draw");
      const mascot = mountMascot3D(slot, "dark", undefined, { seat, lowDetail: true, compact: true, idleStopMs: 200 })!;
      return { mascot, draw, canvas: slot.querySelector("canvas")! };
    });
    try {
      for (const { canvas } of all) await expect.poll(() => drawn(canvas), { timeout: 5000 }).toBe(true);
      expect(contexts.size).toBe(1);

      const drawnDuring = async (ms: number) => {
        for (const { draw } of all) draw.mockClear();
        await sleep(ms);
        return all.map(({ draw }) => draw.mock.calls.length);
      };
      await expect.poll(() => drawnDuring(300), { timeout: 10_000 }).toEqual([0, 0, 0]);

      all[1]!.mascot.look(1, 0);
      await vi.waitFor(() => expect(all[1]!.draw).toHaveBeenCalled(), { timeout: 5000 });
      expect(all[0]!.draw).not.toHaveBeenCalled();
    } finally {
      for (const { mascot } of all) mascot.dispose();
      stage.dispose();
    }
  });
});
