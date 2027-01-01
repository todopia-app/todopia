import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import type { mountMascot3D } from "../../mascot/index";
import PaywallMascot from "./PaywallMascot.svelte";

// The paywall's mascot (owner 2026-12-21): the live 3D one fades in once drawn, never a swap that jumps; its framed
// picture stands in only for a slow engine, no GPU worth the name or a failure; it answers the choice and celebrates a
// purchase. A fake engine: no WebGL here.

type Handle = NonNullable<ReturnType<typeof mountMascot3D>>;

function fakeEngine(o: { software?: boolean; fail?: boolean } = {}) {
  let ready: (() => void) | undefined;
  const handle = { hop: vi.fn(), nudge: vi.fn(), celebrate: vi.fn(), setAdoring: vi.fn(), setSoundAllowed: vi.fn(), dispose: vi.fn() };
  const mount = vi.fn((_el: HTMLElement, _theme: string | null, onReady?: () => void) => {
    ready = onReady;
    return handle as unknown as Handle;
  });
  const load = o.fail
    ? () => Promise.reject(new Error("chunk failed"))
    : () => Promise.resolve({ isSoftwareWebGL: () => o.software ?? false, mountMascot3D: mount as unknown as typeof mountMascot3D });
  return { handle, mount, load, ready: () => ready?.() };
}

const frames = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))));
const still = () => document.querySelector(".mascot .still")!;
const stage = () => document.querySelector(".mascot .stage")!;

describe("PaywallMascot", () => {
  it("fades the live mascot in once drawn, silent; the picture never shows meanwhile", async () => {
    const e = fakeEngine();
    await render(PaywallMascot, { props: { load: e.load } });
    await vi.waitFor(() => expect(e.mount).toHaveBeenCalled());
    expect(e.handle.setSoundAllowed).toHaveBeenCalledWith(false);
    expect(stage().classList.contains("on")).toBe(false);
    e.ready();
    await frames();
    expect(stage().classList.contains("on")).toBe(true);
    expect(still().classList.contains("on")).toBe(false);
  });

  it("without a GPU worth the name, or when the engine fails, its picture stands in", async () => {
    const soft = fakeEngine({ software: true });
    const a = await render(PaywallMascot, { props: { load: soft.load } });
    await vi.waitFor(() => expect(still().classList.contains("on")).toBe(true));
    expect(soft.mount).not.toHaveBeenCalled();
    await a.unmount();

    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await render(PaywallMascot, { props: { load: fakeEngine({ fail: true }).load } });
    await vi.waitFor(() => expect(still().classList.contains("on")).toBe(true));
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("answers the choice: a hop for Lifetime, a nod for the year; nothing before it shows", async () => {
    const e = fakeEngine();
    const s = await render(PaywallMascot, { props: { load: e.load } });
    await vi.waitFor(() => expect(e.mount).toHaveBeenCalled());
    s.component.react("hop");
    expect(e.handle.hop).not.toHaveBeenCalled();
    e.ready();
    await frames();
    s.component.react("hop");
    s.component.react("nod");
    expect(e.handle.hop).toHaveBeenCalledTimes(1);
    expect(e.handle.nudge).toHaveBeenCalledTimes(1);
  });

  it("adores while asked (the buy button under the pointer or the focus), kept until it shows", async () => {
    const e = fakeEngine();
    const s = await render(PaywallMascot, { props: { load: e.load } });
    await vi.waitFor(() => expect(e.mount).toHaveBeenCalled());
    // Asked before it shows: held, then applied once it does.
    s.component.setAdoring(true);
    expect(e.handle.setAdoring).not.toHaveBeenCalled();
    e.ready();
    await frames();
    expect(e.handle.setAdoring).toHaveBeenLastCalledWith(true);
    s.component.setAdoring(false);
    expect(e.handle.setAdoring).toHaveBeenLastCalledWith(false);
  });

  it("celebrates a purchase once it shows, and lets the engine go on unmount", async () => {
    const e = fakeEngine();
    const s = await render(PaywallMascot, { props: { load: e.load, cheer: true } });
    await vi.waitFor(() => expect(e.mount).toHaveBeenCalled());
    e.ready();
    await frames();
    expect(e.handle.celebrate).toHaveBeenCalledTimes(1);
    await s.unmount();
    expect(e.handle.dispose).toHaveBeenCalled();
  });

  it("a site with a mark of its own shows that, and never fetches the mascot (ADR 0111)", async () => {
    const e = fakeEngine();
    const load = vi.fn(e.load);
    const s = await render(PaywallMascot, { props: { load, mark: "/chill/icon.svg" } });
    await frames();
    expect(s.container.querySelector("img")!.getAttribute("src")).toBe("/chill/icon.svg");
    expect(s.container.querySelectorAll("img, canvas")).toHaveLength(1);
    expect(load).not.toHaveBeenCalled();
  });
});
