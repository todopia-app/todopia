import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import { flushSync } from "svelte";
import "../lib/ui/tokens.css";
import type { MascotHandle, MascotMountOptions } from "../lib/mascot/index";
import AppMascot from "./AppMascot.svelte";
import { OVERHANG, SMALL } from "./mascot-geometry";
import MascotSlot from "./MascotSlot.svelte";

// The app's mascot (spec 2026-11-30-app-mascot-design): `MascotSlot` is the shell's 28 px slot (the logo, then the lazy
// `AppMascot` while Mascot is on); `AppMascot` mounts the engine (a fake here, injected as `loadEngine`), plays small in
// the bar, lifts into the big mode on a 450 ms press held still, and closes by a press outside its zone, Esc, or the
// mouse leaving the zone for 600 ms. One test mounts the real engine.

type EngineModule = typeof import("../lib/mascot/index");

interface Fake {
  handle: { [K in keyof MascotHandle]: ReturnType<typeof vi.fn> };
  mounts: { container: HTMLElement; theme: string | null; options?: MascotMountOptions }[];
  ready: () => void;
  module: EngineModule;
}

function fakeEngine(opts: { noWebGL?: boolean; software?: boolean } = {}): Fake {
  let onReady: (() => void) | undefined;
  const handle = {
    dispose: vi.fn(),
    setTheme: vi.fn(),
    celebrate: vi.fn(),
    preloadTheme: vi.fn(),
    nudge: vi.fn(),
    setFitHeight: vi.fn(),
    hush: vi.fn(),
    setMusicAllowed: vi.fn(),
    setSoundAllowed: vi.fn(),
    setPaused: vi.fn(),
    cancelPress: vi.fn(),
    setCompact: vi.fn(),
    setAdoring: vi.fn(),
  };
  const f: Fake = {
    handle,
    mounts: [],
    ready: () => onReady?.(),
    module: {
      isSoftwareWebGL: () => opts.software ?? false,
      loadMascotTheme: async () => null,
      mountMascot3D: (container: HTMLElement, theme: string | null = null, ready?: () => void, options?: MascotMountOptions) => {
        f.mounts.push({ container, theme, options });
        onReady = ready;
        return opts.noWebGL ? null : (handle as unknown as MascotHandle);
      },
    } as unknown as EngineModule,
  };
  return f;
}

/** `ms` pass on the page's clock, which runs by itself too (`beforeEach`); the swaps of its layout take two real frames. */
const sleep = async (ms: number) => {
  await vi.advanceTimersByTimeAsync(ms);
  await frames(3);
};
const frames = async (n: number) => {
  for (let i = 0; i < n; i++) await new Promise((r) => requestAnimationFrame(r));
};
const stage = () => document.querySelector<HTMLElement>("[data-mascot-stage]")!;
const logo = () => document.querySelector<HTMLElement>("[data-mascot-logo]");
const scrim = () => document.querySelector<HTMLElement>("[data-mascot-scrim]")!;
const isOpen = () => stage().classList.contains("open");

function press(el: Element, x: number, y: number, type = "pointerdown", pointerType = "mouse") {
  el.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX: x, clientY: y, pointerId: 1, isPrimary: true, button: 0, buttons: type === "pointerup" ? 0 : 1, pointerType }));
}
function centre(el: Element) {
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}
async function hold() {
  const c = centre(stage());
  press(stage(), c.x, c.y);
  await sleep(560);
  press(window as unknown as Element, c.x, c.y, "pointerup");
}
async function longPress() {
  await hold();
  await lifted();
}
const lifted = () => vi.waitFor(() => expect(isOpen()).toBe(true), { timeout: 5000 });
async function settle() {
  await sleep(700);
}

let target: HTMLElement;
let errors: ReturnType<typeof vi.spyOn>;
beforeEach(async () => {
  await page.viewport(1280, 800);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
  document.documentElement.dataset.theme = "dark";
  target = document.body.appendChild(document.createElement("div"));
  target.style.cssText = "position: fixed; left: 16px; top: 8px; width: 28px; height: 28px;";
  errors = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  target.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function mascot(props: Partial<{ sounds: boolean; lighting: "classic" | "soft" }> = {}, fake = fakeEngine()) {
  const r = await render(AppMascot, { target, props: { sounds: true, lighting: "classic", loadEngine: () => Promise.resolve(fake.module), ...props } });
  await vi.waitFor(() => expect(fake.mounts.length).toBe(1), { timeout: 5000 });
  fake.ready();
  flushSync();
  return { r, fake };
}

describe("MascotSlot", () => {
  it("Mascot off shows the logo and never imports the mascot", async () => {
    const load = vi.fn(() => Promise.resolve({ default: AppMascot }));
    await render(MascotSlot, { target, props: { on: false, sounds: true, lighting: "classic", load } });
    await sleep(50);
    expect(logo()).not.toBeNull();
    expect(load).not.toHaveBeenCalled();
  });

  it("turning off before the chunk lands mounts nothing", async () => {
    // The slot loads the chunk in an idle period, which a busy page (a loaded CI runner) can hold off past any wait:
    // the test runs the idle callbacks itself.
    const idle: (() => void)[] = [];
    vi.spyOn(window, "requestIdleCallback").mockImplementation((cb) => (idle.push(() => cb({} as IdleDeadline)), idle.length));
    let resolve!: (m: { default: typeof AppMascot }) => void;
    const load = vi.fn(() => new Promise<{ default: typeof AppMascot }>((r) => (resolve = r)));
    const r = await render(MascotSlot, { target, props: { on: true, sounds: true, lighting: "classic", load } });
    expect(load).not.toHaveBeenCalled();
    while (idle.length) idle.shift()!();
    expect(load).toHaveBeenCalledTimes(1);
    await r.rerender({ on: false });
    resolve({ default: AppMascot });
    await sleep(50);
    expect(document.querySelector("[data-mascot-stage]")).toBeNull();
    expect(logo()).not.toBeNull();
  });

  it("Mascot off shows the current theme's mascot icon instead of the default logo, updating on theme and style changes", async () => {
    const load = vi.fn(() => Promise.resolve({ default: AppMascot }));
    const r = await render(MascotSlot, { target, props: { on: false, sounds: true, lighting: "classic", theme: "midnight", iconStyle: "plastic", load } });
    expect(logo()?.getAttribute("src")).toBe("/app-icons/plastic-midnight-64.png");
    await r.rerender({ theme: "blossom", iconStyle: "realistic" });
    expect(logo()?.getAttribute("src")).toBe("/app-icons/real-sakura-64.png");
    await r.rerender({ theme: "christmas", iconStyle: "standard" });
    expect(logo()?.getAttribute("src")).toBe("/app-icons/plastic-christmas-64.png");
    expect(load).not.toHaveBeenCalled();
  });

  it("reduces the right gap when Mascot is off, and restores 3D spacing when turned back on", async () => {
    const load = vi.fn(() => new Promise<{ default: typeof AppMascot }>(() => {}));
    const r = await render(MascotSlot, { target, props: { on: true, sounds: true, lighting: "classic", theme: "midnight", load } });
    const slotEl = document.querySelector<HTMLElement>(".mascot-slot")!;
    const marginOn = parseFloat(getComputedStyle(slotEl).marginInlineEnd);
    const widthOn = parseFloat(getComputedStyle(slotEl).width);
    expect(marginOn).toBeGreaterThan(0);
    expect(widthOn).toBe(28);

    await r.rerender({ on: false });
    expect(parseFloat(getComputedStyle(slotEl).marginInlineEnd)).toBe(0);
    expect(parseFloat(getComputedStyle(slotEl).width)).toBe(20);

    await r.rerender({ on: true });
    expect(parseFloat(getComputedStyle(slotEl).marginInlineEnd)).toBe(marginOn);
    expect(parseFloat(getComputedStyle(slotEl).width)).toBe(28);
  });

  it("a picture of the theme's 3D mascot stands in its place from the first frame, while its chunk loads", async () => {
    const load = vi.fn(() => new Promise<{ default: typeof AppMascot }>(() => {}));
    const r = await render(MascotSlot, { target, props: { on: true, sounds: true, lighting: "soft", theme: "midnight", load } });
    expect(logo()!.getAttribute("src")).toBe("/landing/bar-midnight.webp");
    // As large as the live one's canvas, which overhangs the slot.
    expect(logo()!.getBoundingClientRect().width).toBeCloseTo(SMALL * (1 + 2 * OVERHANG), 0);
    await r.rerender({ theme: "blossom" });
    expect(logo()!.getAttribute("src")).toBe("/landing/bar-blossom.webp");
    await r.rerender({ on: false });
    expect(logo()!.getAttribute("src")).toBe("/app-icons/plastic-sakura-64.png");
  });

  it("shows the theme's mascot and reduces the right gap when 3D falls back (software WebGL)", async () => {
    const fake = fakeEngine({ software: true });
    await render(MascotSlot, {
      target,
      props: {
        on: true,
        sounds: true,
        lighting: "classic",
        theme: "midnight",
        iconStyle: "plastic",
        load: () => Promise.resolve({ default: AppMascot }),
        loadEngine: () => Promise.resolve(fake.module),
      },
    });
    const slotEl = document.querySelector<HTMLElement>(".mascot-slot")!;
    await vi.waitFor(() => expect(parseFloat(getComputedStyle(slotEl).marginInlineEnd)).toBe(0), { timeout: 5000 });
    expect(parseFloat(getComputedStyle(slotEl).width)).toBe(20);
    expect(logo()?.getAttribute("src")).toBe("/app-icons/plastic-midnight-64.png");
  });
});

describe("AppMascot", () => {
  it("the logo stands until the engine is ready", async () => {
    const fake = fakeEngine();
    await render(AppMascot, { target, props: { sounds: true, lighting: "classic", loadEngine: () => Promise.resolve(fake.module) } });
    await vi.waitFor(() => expect(fake.mounts.length).toBe(1), { timeout: 5000 });
    expect(logo()!.classList.contains("faded")).toBe(false);
    fake.ready();
    flushSync();
    expect(logo()!.classList.contains("faded")).toBe(true);
    expect(fake.mounts[0]!.theme).toBe("dark");
    expect(fake.mounts[0]!.options).toMatchObject({ lighting: "classic", idleStopMs: 2000, powerPreference: "low-power" });
  });

  it("the picture stands where the live mascot will, as large, and goes once that one is drawn", async () => {
    const fake = fakeEngine();
    await render(MascotSlot, {
      target,
      props: { on: true, sounds: true, lighting: "classic", theme: "midnight", load: () => Promise.resolve({ default: AppMascot }), loadEngine: () => Promise.resolve(fake.module) },
    });
    const picture = () => logo()!.getBoundingClientRect();
    const before = picture();
    expect(logo()!.getAttribute("src")).toBe("/landing/bar-midnight.webp");
    await vi.waitFor(() => expect(fake.mounts.length).toBe(1), { timeout: 5000 });
    // The engine is a fake here: a canvas of ours takes the live one's box.
    const canvas = stage().appendChild(document.createElement("canvas")).getBoundingClientRect();
    for (const side of ["left", "top", "width", "height"] as const) {
      expect(picture()[side]).toBeCloseTo(before[side], 0);
      expect(canvas[side]).toBeCloseTo(before[side], 0);
    }
    fake.ready();
    flushSync();
    expect(getComputedStyle(logo()!).opacity).toBe("1");
    await vi.waitFor(() => expect(getComputedStyle(logo()!).opacity).toBe("0"), { timeout: 3000 });
  });

  it("the demo keeps its picture and its place without a GPU", async () => {
    const fake = fakeEngine({ software: true });
    await render(MascotSlot, {
      target,
      props: { on: true, sounds: true, lighting: "classic", theme: "dark", still: true, load: () => Promise.resolve({ default: AppMascot }), loadEngine: () => Promise.resolve(fake.module) },
    });
    const { width } = document.querySelector(".mascot-slot")!.getBoundingClientRect();
    await vi.waitFor(() => expect(document.querySelector("[data-mascot-stage]")).toBeNull(), { timeout: 5000 });
    expect(document.querySelector(".mascot-slot")!.getBoundingClientRect().width).toBe(width);
    expect(logo()!.getAttribute("src")).toBe("/landing/bar-dark.webp");
  });

  it("the theme's mascot loads before the mount: the default's never shows first", async () => {
    const fake = fakeEngine();
    let loaded!: (v: null) => void;
    const loadMascotTheme = vi.fn(() => new Promise<null>((ok) => (loaded = ok)));
    await render(AppMascot, { target, props: { sounds: true, lighting: "classic", loadEngine: () => Promise.resolve({ ...fake.module, loadMascotTheme } as EngineModule) } });
    await vi.waitFor(() => expect(loadMascotTheme).toHaveBeenCalledWith("dark"));
    await sleep(400);
    expect(fake.mounts.length).toBe(0);
    loaded(null);
    await vi.waitFor(() => expect(fake.mounts.length).toBe(1), { timeout: 5000 });
  });

  it("shows no focus ring, ever, focused by the keyboard too (owner 2026-11-30)", async () => {
    await mascot();
    await userEvent.keyboard("{Tab}");
    stage().focus({ focusVisible: true } as FocusOptions);
    expect(document.activeElement).toBe(stage());
    const st = getComputedStyle(stage());
    expect(st.boxShadow).toBe("none");
    expect(st.outlineStyle).toBe("none");
  });

  it("a 450 ms press held still opens the big mode; a moved press does not", async () => {
    await mascot();
    const c = centre(stage());
    press(stage(), c.x, c.y);
    press(window as unknown as Element, c.x + 10, c.y, "pointermove");
    await sleep(560);
    press(window as unknown as Element, c.x + 10, c.y, "pointerup");
    expect(isOpen()).toBe(false);
    await longPress();
    expect(isOpen()).toBe(true);
  });

  it("the long press only opens the big mode: the engine drops the press, so its release is no click (owner 2026-11-30)", async () => {
    const { fake } = await mascot();
    const c = centre(stage());
    press(stage(), c.x, c.y);
    press(window as unknown as Element, c.x, c.y, "pointerup");
    expect(fake.handle.cancelPress).not.toHaveBeenCalled();
    await longPress();
    expect(isOpen()).toBe(true);
    expect(fake.handle.cancelPress).toHaveBeenCalledTimes(1);
  });

  it("a press outside the zone closes it and the layout ends small", async () => {
    const { fake } = await mascot();
    await longPress();
    press(scrim(), 1200, 760);
    await settle();
    expect(isOpen()).toBe(false);
    expect(stage().style.width).toBe("46px");
    expect(fake.handle.setFitHeight).toHaveBeenLastCalledWith(null);
  });

  it("a press on the scrim inside the zone is play, not a close", async () => {
    await mascot();
    await longPress();
    press(scrim(), 20, 400);
    await sleep(100);
    expect(isOpen()).toBe(true);
  });

  it("Esc closes it", async () => {
    await mascot();
    await longPress();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await settle();
    expect(isOpen()).toBe(false);
  });

  it("the mouse 600 ms out of the zone closes it; coming back in time keeps it", async () => {
    await mascot();
    await longPress();
    vi.setTimerTickMode("manual"); // under load the clock's own pace would add to the 300 ms
    press(window as unknown as Element, 1200, 760, "pointermove");
    await sleep(300);
    press(window as unknown as Element, 100, 100, "pointermove");
    await sleep(500);
    expect(isOpen()).toBe(true);
    press(window as unknown as Element, 1200, 760, "pointermove");
    await sleep(750);
    expect(isOpen()).toBe(false);
  });

  it("a touch leaving the zone never closes it (nothing leaves on touch)", async () => {
    await mascot();
    await longPress();
    press(window as unknown as Element, 1200, 760, "pointermove", "touch");
    await sleep(750);
    expect(isOpen()).toBe(true);
  });

  it("hover in the bar keeps sound forbidden; a press allows it; leaving forbids it and hushes", async () => {
    const { fake } = await mascot();
    expect(fake.handle.setSoundAllowed).toHaveBeenLastCalledWith(false);
    stage().dispatchEvent(new PointerEvent("pointerenter", { pointerType: "mouse" }));
    expect(fake.handle.setSoundAllowed).toHaveBeenLastCalledWith(false);
    const c = centre(stage());
    press(stage(), c.x, c.y);
    flushSync();
    expect(fake.handle.setSoundAllowed).toHaveBeenLastCalledWith(true);
    press(window as unknown as Element, c.x, c.y, "pointerup");
    stage().dispatchEvent(new PointerEvent("pointerleave", { pointerType: "mouse" }));
    flushSync();
    expect(fake.handle.setSoundAllowed).toHaveBeenLastCalledWith(false);
    expect(fake.handle.hush).toHaveBeenCalled();
  });

  it("Mascot sounds off keeps the gate closed even when pressed or big", async () => {
    const { fake } = await mascot({ sounds: false });
    await longPress();
    expect(fake.handle.setSoundAllowed).not.toHaveBeenCalledWith(true);
  });

  it("music is allowed only while big; closing hushes and forbids it", async () => {
    const { fake } = await mascot();
    expect(fake.handle.setMusicAllowed).toHaveBeenLastCalledWith(false);
    await longPress();
    expect(fake.handle.setMusicAllowed).toHaveBeenLastCalledWith(true);
    const hushes = fake.handle.hush.mock.calls.length;
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    flushSync();
    expect(fake.handle.setMusicAllowed).toHaveBeenLastCalledWith(false);
    expect(fake.handle.hush.mock.calls.length).toBeGreaterThan(hushes);
  });

  it("play() opens and focuses it; Esc returns the focus where it was", async () => {
    const before = document.body.appendChild(document.createElement("button"));
    before.textContent = "before";
    before.focus();
    const { r } = await mascot();
    (r.component as unknown as { play(): void }).play();
    await sleep(150);
    expect(isOpen()).toBe(true);
    expect(document.activeElement).toBe(stage());
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await sleep(50);
    expect(document.activeElement).toBe(before);
    before.remove();
  });

  it("the stage is one Tab stop, a button labelled Play with mascot; a held Enter opens it", async () => {
    await mascot();
    expect(stage().getAttribute("role")).toBe("button");
    expect(stage().tabIndex).toBe(0);
    expect(stage().getAttribute("aria-label")).toBe("Play with mascot");
    stage().focus();
    stage().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await sleep(560);
    stage().dispatchEvent(new KeyboardEvent("keyup", { key: "Enter", bubbles: true }));
    await lifted();
    expect(isOpen()).toBe(true);
  });

  it("a press elsewhere pauses it until release", async () => {
    const { fake } = await mascot();
    press(document.body, 600, 400);
    flushSync();
    expect(fake.handle.setPaused).toHaveBeenLastCalledWith(true);
    press(window as unknown as Element, 600, 400, "pointerup");
    flushSync();
    expect(fake.handle.setPaused).toHaveBeenLastCalledWith(false);
  });

  it("a lighting change re-mounts the engine with the new lighting", async () => {
    const { r, fake } = await mascot();
    await r.rerender({ lighting: "soft" });
    await vi.waitFor(() => expect(fake.mounts.length).toBe(2));
    expect(fake.handle.dispose).toHaveBeenCalledTimes(1);
    expect(fake.mounts[1]!.options).toMatchObject({ lighting: "soft" });
  });

  it("a lighting change shows the logo until the new engine has drawn", async () => {
    const { r, fake } = await mascot();
    const faded = () => logo()!.classList.contains("faded");
    expect(faded()).toBe(true);
    await r.rerender({ lighting: "soft" });
    await vi.waitFor(() => expect(fake.mounts.length).toBe(2));
    expect(faded()).toBe(false);
    fake.ready();
    await vi.waitFor(() => expect(faded()).toBe(true));
  });

  // The final review's findings (each failed before its fix).
  it("small, the stage makes no layer over dialogs; big, it rises to the mascot layer", async () => {
    await mascot();
    expect(getComputedStyle(stage()).zIndex).toBe("auto");
    await longPress();
    const layer = Number(getComputedStyle(document.documentElement).getPropertyValue("--z-mascot"));
    expect(layer).toBeGreaterThan(0);
    expect(Number(getComputedStyle(stage()).zIndex)).toBe(layer + 1);
    expect(Number(getComputedStyle(scrim()).zIndex)).toBe(layer);
  });

  it("the focus moving elsewhere (a dialog, ⌘K) closes the big mode", async () => {
    await mascot();
    await longPress();
    const field = document.body.appendChild(document.createElement("input"));
    field.focus();
    await sleep(50);
    expect(isOpen()).toBe(false);
    field.remove();
  });

  it("a click on the small mascot keeps its sound open until the pointer leaves", async () => {
    const { fake } = await mascot();
    const c = centre(stage());
    press(stage(), c.x, c.y);
    press(window as unknown as Element, c.x, c.y, "pointerup");
    flushSync();
    expect(fake.handle.setSoundAllowed).toHaveBeenLastCalledWith(true);
    expect(fake.handle.hush).not.toHaveBeenCalled();
  });

  it("after the big mode closes the bar is quiet again (no hover sound next time)", async () => {
    const { fake } = await mascot();
    await longPress();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await settle();
    flushSync();
    expect(fake.handle.setSoundAllowed).toHaveBeenLastCalledWith(false);
  });

  it("the Esc that closes the big mode is not the shell's (prevented before window listeners)", async () => {
    await mascot();
    await longPress();
    let prevented: boolean | undefined;
    const shell = (e: KeyboardEvent) => (prevented = e.defaultPrevented);
    window.addEventListener("keydown", shell);
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    window.removeEventListener("keydown", shell);
    expect(prevented).toBe(true);
  });

  it("a lost WebGL context shows the logo and reports once; a restored one re-mounts", async () => {
    const { fake } = await mascot();
    const opts = fake.mounts[0]!.options!;
    opts.onContextLost!();
    flushSync();
    expect(logo()!.classList.contains("faded")).toBe(false);
    expect(errors).toHaveBeenCalledTimes(1);
    opts.onContextRestored!();
    await vi.waitFor(() => expect(fake.mounts.length).toBe(2));
  });

  it("on touch a tap on the canvas outside the frame closes the big mode", async () => {
    await mascot();
    await longPress();
    const r = stage().getBoundingClientRect();
    press(stage(), r.left + 4, r.top + r.height / 2, "pointerdown", "touch");
    await settle();
    expect(isOpen()).toBe(false);
  });

  it("the engine mounts in an idle period after its import, not in the import's callback", async () => {
    const queued: (() => void)[] = [];
    vi.spyOn(window, "requestIdleCallback").mockImplementation((cb) => (queued.push(() => cb({} as IdleDeadline)), queued.length));
    const fake = fakeEngine();
    await render(AppMascot, { target, props: { sounds: true, lighting: "classic", loadEngine: () => Promise.resolve(fake.module) } });
    await sleep(50);
    expect(fake.mounts.length).toBe(0);
    while (queued.length) queued.shift()!();
    await vi.waitFor(() => expect(fake.mounts.length).toBe(1), { timeout: 5000 });
  });

  // Review Focus (plan): the cases most likely to bite.
  it("theme switch while big keeps the mode", async () => {
    const { fake } = await mascot();
    await longPress();
    document.documentElement.dataset.theme = "christmas";
    await sleep(50);
    expect(fake.handle.setTheme).toHaveBeenLastCalledWith("christmas");
    expect(isOpen()).toBe(true);
  });

  it("resize while big re-anchors", async () => {
    await mascot();
    await longPress();
    const before = stage().style.left;
    target.style.left = "200px";
    window.dispatchEvent(new Event("resize"));
    await sleep(50);
    expect(stage().style.left).not.toBe(before);
  });

  it("turning off while big disposes", async () => {
    const fake = fakeEngine();
    const r = await render(MascotSlot, { target, props: { on: true, sounds: true, lighting: "classic", load: () => Promise.resolve({ default: AppMascot }), loadEngine: () => Promise.resolve(fake.module) } });
    await vi.waitFor(() => expect(fake.mounts.length).toBe(1), { timeout: 5000 });
    fake.ready();
    await longPress();
    await r.rerender({ on: false });
    await sleep(50);
    expect(fake.handle.dispose).toHaveBeenCalled();
    expect(document.querySelector("[data-mascot-scrim]")).toBeNull();
    expect(logo()).not.toBeNull();
  });

  it("no WebGL keeps the logo and reports once: no stage, no big mode, play() does nothing", async () => {
    const fake = fakeEngine({ noWebGL: true });
    const r = await render(AppMascot, { target, props: { sounds: true, lighting: "classic", loadEngine: () => Promise.resolve(fake.module) } });
    await vi.waitFor(() => expect(fake.mounts.length).toBe(1), { timeout: 5000 });
    await sleep(100);
    expect(logo()!.classList.contains("faded")).toBe(false);
    expect(errors).toHaveBeenCalledTimes(1);
    expect(fake.mounts.length).toBe(1);
    expect(document.querySelector("[data-mascot-stage]")).toBeNull();
    expect(document.querySelector("[data-mascot-scrim]")).toBeNull();
    (r.component as unknown as { play(): void }).play();
    await sleep(100);
    expect(document.querySelector("[data-mascot-stage]")).toBeNull();
  });

  it("a software WebGL keeps the logo alone, quietly: no mount, no stage, no error", async () => {
    const fake = fakeEngine({ software: true });
    await render(AppMascot, { target, props: { sounds: true, lighting: "classic", loadEngine: () => Promise.resolve(fake.module) } });
    await sleep(300);
    await vi.waitFor(() => expect(document.querySelector("[data-mascot-stage]")).toBeNull(), { timeout: 5000 });
    expect(fake.mounts.length).toBe(0);
    expect(logo()!.classList.contains("faded")).toBe(false);
    expect(errors).not.toHaveBeenCalled();
  });

  it("before the engine is ready a long press does nothing", async () => {
    const fake = fakeEngine();
    await render(AppMascot, { target, props: { sounds: true, lighting: "classic", loadEngine: () => Promise.resolve(fake.module) } });
    await vi.waitFor(() => expect(fake.mounts.length).toBe(1), { timeout: 5000 });
    await hold();
    expect(isOpen()).toBe(false);
  });

  it("unmount during load disposes (no engine is left mounted)", async () => {
    const fake = fakeEngine();
    let resolve!: (m: EngineModule) => void;
    const r = await render(AppMascot, { target, props: { sounds: true, lighting: "classic", loadEngine: () => new Promise<EngineModule>((res) => (resolve = res)) } });
    r.unmount();
    resolve(fake.module);
    await sleep(50);
    expect(fake.mounts.length).toBe(0);
  });

  it("the real engine mounts and becomes ready", async () => {
    await render(AppMascot, { target, props: { sounds: false, lighting: "classic", allowSoftwareGL: true } });
    await vi.waitFor(() => expect(logo()!.classList.contains("faded")).toBe(true), { timeout: 8000 });
    expect(stage().querySelector("canvas")).not.toBeNull();
  });

  it("mounts compact, toggles setCompact(false/true) on open/close, and preserves compact state across lighting remounts", async () => {
    const fake = fakeEngine();
    const { r } = await mascot({ lighting: "classic" }, fake);
    expect(fake.mounts[0]!.options).toMatchObject({ compact: true });
    expect(fake.handle.setCompact).toHaveBeenLastCalledWith(true);

    await longPress();
    expect(isOpen()).toBe(true);
    expect(fake.handle.setCompact).toHaveBeenLastCalledWith(false);

    // Changing lighting while open remounts with compact: false
    await r.rerender({ lighting: "soft" });
    await vi.waitFor(() => expect(fake.mounts.length).toBe(2), { timeout: 5000 });
    expect(fake.mounts[1]!.options).toMatchObject({ lighting: "soft", compact: false });

    // Closing toggles back to compact: true
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await settle();
    expect(isOpen()).toBe(false);
    expect(fake.handle.setCompact).toHaveBeenLastCalledWith(true);
  });
});
