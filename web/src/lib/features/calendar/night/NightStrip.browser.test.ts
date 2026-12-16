import { afterEach, describe, expect, it, vi } from "vitest";
import { cdp, server, userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../../../ui/tokens.css";
import type { Commands } from "../../../commands";
import { axisOf, NIGHT_HOLD_DELAY_MS, NIGHT_HOLD_MS, STRIP_PX, yAt, type TimeAxis } from "../../../model/time-axis";
import NightChips from "./NightChips.svelte";
import NightGutter from "./NightGutter.svelte";
import NightStrip from "./NightStrip.svelte";

// The night chunk's parts on their own ("Hide the night", spec 2026-11-30 §2, §6, §8 cases 1, 2, 28, 30): each is
// mounted in a box that stands for the ribbon's body (or a day column, or the gutter) with the body's inherited
// `--vis-min` / `--strips`, sized by hand. Places come from `yAt` and the box's measured height, never design values.
// Chromium and WebKit (`browser-webkit`).

const H = 1000;
const night = (start: number, end: number, open = false) => axisOf({ hidden: true, start, end }, open);
const visMin = (a: TimeAxis) => 1440 - a.pieces.reduce((n, p) => n + p.to - p.from, 0);

afterEach(async () => {
  if (server.browser === "chromium") await cdp().send("Emulation.setEmulatedMedia", { features: [] });
});

/** Sizes the render's container as the body (collapsed: its `--vis-min` / `--strips`), and its box and px per minute. */
function asBody(container: HTMLElement, axis: TimeAxis) {
  container.style.cssText = `position: relative; width: 300px; height: ${H}px`;
  if (axis.collapsed) {
    container.style.setProperty("--vis-min", String(visMin(axis)));
    container.style.setProperty("--strips", String(axis.pieces.length));
  }
  const px = axis.collapsed ? (H - axis.pieces.length * STRIP_PX) / visMin(axis) : H / 1440;
  const box = (el: Element) => {
    const r = el.getBoundingClientRect();
    const top = container.getBoundingClientRect().top;
    return { top: r.top - top, bottom: r.bottom - top, height: r.height };
  };
  return { px, box };
}

const fadeOf = (el: Element) => {
  const s = getComputedStyle(el);
  return { name: s.animationName, duration: s.animationDuration };
};

describe("NightStrip", () => {
  it("draws one strip per collapsed piece, at the axis's place and STRIP_PX tall, hidden from assistive tech", async () => {
    const axis = night(60, 420);
    const screen = await render(NightStrip, { props: { axis, start: 60, end: 420 } });
    const { px, box } = asBody(screen.container as HTMLElement, axis);
    const strips = [...screen.container.querySelectorAll("[data-night-strip]")];
    expect(strips).toHaveLength(1);
    expect(Math.abs(box(strips[0]!).top - yAt(axis, 60, px))).toBeLessThanOrEqual(1);
    expect(Math.abs(box(strips[0]!).height - STRIP_PX)).toBeLessThanOrEqual(0.5);
    expect(strips[0]!.closest("[aria-hidden='true']")).not.toBeNull();
    expect(screen.container.querySelector("[data-night-wash]")).toBeNull();
  });

  it("a wrapped night (23:00–07:00) is two strips, 0–7 at the top and 23–24 at the bottom", async () => {
    const axis = night(1380, 420);
    const screen = await render(NightStrip, { props: { axis, start: 1380, end: 420 } });
    const { px, box } = asBody(screen.container as HTMLElement, axis);
    const strips = [...screen.container.querySelectorAll<HTMLElement>("[data-night-strip]")];
    expect(strips.map((s) => s.dataset.piece)).toEqual(["0", "1"]);
    expect(Math.abs(box(strips[0]!).top - yAt(axis, 0, px))).toBeLessThanOrEqual(1);
    expect(Math.abs(box(strips[1]!).top - yAt(axis, 1380, px))).toBeLessThanOrEqual(1);
    expect(Math.abs(box(strips[1]!).bottom - H)).toBeLessThanOrEqual(1);
  });

  it("a night ending at midnight is one strip at the bottom, never a zero-length second one", async () => {
    const axis = night(1320, 0);
    const screen = await render(NightStrip, { props: { axis, start: 1320, end: 0 } });
    asBody(screen.container as HTMLElement, axis);
    expect(screen.container.querySelectorAll("[data-night-strip]")).toHaveLength(1);
  });

  it("open, each piece is washed at its real height, and the wash fades in (120 ms)", async () => {
    const axis = night(1380, 420, true);
    const screen = await render(NightStrip, { props: { axis, start: 1380, end: 420 } });
    const { px, box } = asBody(screen.container as HTMLElement, axis);
    expect(screen.container.querySelector("[data-night-strip]")).toBeNull();
    const washes = [...screen.container.querySelectorAll<HTMLElement>("[data-night-wash]")];
    expect(washes).toHaveLength(2);
    expect(Math.abs(box(washes[0]!).top)).toBeLessThanOrEqual(1);
    expect(Math.abs(box(washes[0]!).bottom - 420 * px)).toBeLessThanOrEqual(1);
    expect(Math.abs(box(washes[1]!).top - 1380 * px)).toBeLessThanOrEqual(1);
    expect(fadeOf(washes[0]!).name).not.toBe("none");
    expect(fadeOf(washes[0]!).duration).toBe("0.12s");
  });

  it("open, the wash follows the range it is given (a handle's live preview)", async () => {
    const axis = night(60, 420, true);
    const screen = await render(NightStrip, { props: { axis, start: 60, end: 480 } });
    const { px, box } = asBody(screen.container as HTMLElement, axis);
    const wash = screen.container.querySelector("[data-night-wash]")!;
    expect(Math.abs(box(wash).bottom - 480 * px)).toBeLessThanOrEqual(1);
  });

  it("under reduced motion the wash does not fade", async ({ skip }) => {
    if (server.browser !== "chromium") skip(); // media emulation through CDP; WebKit: the stylesheet test below
    await cdp().send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
    const axis = night(60, 420, true);
    const screen = await render(NightStrip, { props: { axis, start: 60, end: 420 } });
    asBody(screen.container as HTMLElement, axis);
    expect(fadeOf(screen.container.querySelector("[data-night-wash]")!).name).toBe("none");
  });
});

// The collapse's motion (owner 2026-11-30, spec §2): the axis switches at once, anchored; a strip that has just
// collapsed from the open night settles in (one transform animation, ~200 ms), none on a first mount, a range change or
// under reduced motion. (The open's unfold is `NightReveal`'s, above the cards.)
describe("NightStrip: the collapse settles", () => {
  it("a strip that just collapsed from the open night settles in by a transform; a first mount does not", async () => {
    const screen = await render(NightStrip, { props: { axis: night(60, 420), start: 60, end: 420 } });
    asBody(screen.container as HTMLElement, night(60, 420));
    expect(screen.container.querySelector("[data-night-strip]")!.getAnimations()).toHaveLength(0);
    await screen.rerender({ axis: night(60, 420, true), start: 60, end: 420 });
    await screen.rerender({ axis: night(60, 420), start: 60, end: 420 });
    const strip = screen.container.querySelector<HTMLElement>("[data-night-strip]")!;
    expect(strip.hasAttribute("data-folding")).toBe(true);
    const anims = strip.getAnimations();
    expect(anims).toHaveLength(1);
    const keys = (anims[0]!.effect as KeyframeEffect).getKeyframes().flatMap((k) => Object.keys(k).filter((key) => !["offset", "computedOffset", "easing", "composite"].includes(key)));
    expect(new Set(keys)).toEqual(new Set(["transform"]));
    expect(getComputedStyle(strip).animationDuration).toBe("0.2s");
  });

  it("a range change while collapsed does not animate", async () => {
    const screen = await render(NightStrip, { props: { axis: night(60, 420), start: 60, end: 420 } });
    asBody(screen.container as HTMLElement, night(60, 420));
    await screen.rerender({ axis: night(60, 480), start: 60, end: 480 });
    const strip = screen.container.querySelector<HTMLElement>("[data-night-strip]")!;
    expect(strip.hasAttribute("data-folding")).toBe(false);
    expect(strip.getAnimations()).toHaveLength(0);
  });

  it("under reduced motion the collapse does not animate", async ({ skip }) => {
    if (server.browser !== "chromium") skip(); // media emulation through CDP; the stylesheet test below
    await cdp().send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
    const screen = await render(NightStrip, { props: { axis: night(60, 420, true), start: 60, end: 420 } });
    asBody(screen.container as HTMLElement, night(60, 420));
    await screen.rerender({ axis: night(60, 420), start: 60, end: 420 });
    expect(screen.container.querySelector("[data-night-strip]")!.getAnimations()).toHaveLength(0);
  });
});

// The open's motion (owner 2026-11-30, spec §2): the axis switches at once (anchored, as before); one mask per opened
// piece in the ground's colour, above the day columns, folds away by a transform (~200 ms, ease-out), so the night
// appears to unfold under it without animating a card's box or the layout. None on a first mount, a range change, a
// collapse, or under reduced motion.
describe("NightStrip: the open unfolds", () => {
  const masks = (c: Element) => [...c.querySelectorAll<HTMLElement>("[data-night-unfold]")];
  const animatedKeys = (el: Element) =>
    el.getAnimations().flatMap((a) => (a.effect as KeyframeEffect).getKeyframes().flatMap((k) => Object.keys(k).filter((key) => !["offset", "computedOffset", "easing", "composite"].includes(key))));

  it("opening a collapsed night masks each opened piece, above the columns, and folds the mask away by a transform over ~200 ms", async () => {
    const screen = await render(NightStrip, { props: { axis: night(1380, 420), start: 1380, end: 420 } });
    const { box } = asBody(screen.container as HTMLElement, night(1380, 420, true));
    expect(masks(screen.container)).toHaveLength(0);
    await screen.rerender({ axis: night(1380, 420, true), start: 1380, end: 420 });
    const m = masks(screen.container);
    expect(m).toHaveLength(2);
    // Each over its piece of the open (linear) day.
    expect(Math.abs(box(m[0]!).top)).toBeLessThanOrEqual(1);
    expect(Math.abs(box(m[0]!).bottom - (420 / 1440) * H)).toBeLessThanOrEqual(1);
    expect(Math.abs(box(m[1]!).top - (1380 / 1440) * H)).toBeLessThanOrEqual(1);
    for (const el of m) {
      expect(Number(getComputedStyle(el.parentElement!).zIndex)).toBeGreaterThan(0); // above the day columns
      expect(new Set(animatedKeys(el))).toEqual(new Set(["transform"]));
      expect(getComputedStyle(el).animationDuration).toBe("0.2s");
      expect(el.closest("[aria-hidden='true']")).not.toBeNull();
    }
  });

  it("the mask goes once its animation ends", async () => {
    const screen = await render(NightStrip, { props: { axis: night(60, 420), start: 60, end: 420 } });
    asBody(screen.container as HTMLElement, night(60, 420, true));
    await screen.rerender({ axis: night(60, 420, true), start: 60, end: 420 });
    expect(masks(screen.container)).toHaveLength(1);
    await expect.poll(() => masks(screen.container)).toHaveLength(0);
  });

  it("nothing on a first mount open, a range change, or a collapse", async () => {
    const screen = await render(NightStrip, { props: { axis: night(60, 420, true), start: 60, end: 420 } });
    asBody(screen.container as HTMLElement, night(60, 420, true));
    expect(masks(screen.container)).toHaveLength(0);
    await screen.rerender({ axis: night(60, 480, true), start: 60, end: 480 });
    expect(masks(screen.container)).toHaveLength(0);
    await screen.rerender({ axis: night(60, 480), start: 60, end: 480 });
    expect(masks(screen.container)).toHaveLength(0);
  });

  it("under reduced motion nothing unfolds", async ({ skip }) => {
    if (server.browser !== "chromium") skip(); // media emulation through CDP; the stylesheet test below
    await cdp().send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
    const screen = await render(NightStrip, { props: { axis: night(60, 420), start: 60, end: 420 } });
    asBody(screen.container as HTMLElement, night(60, 420, true));
    await screen.rerender({ axis: night(60, 420, true), start: 60, end: 420 });
    for (const el of masks(screen.container)) {
      expect(getComputedStyle(el).display).toBe("none");
      expect(el.getAnimations()).toHaveLength(0);
    }
  });
});

// The hold's visual (owner 2026-11-30, spec §5): while a drag's pointer rests on a collapsed strip (`hold`, the piece the
// gesture controller says it counts on), that strip is marked and a fill grows left → right across it over exactly
// `NIGHT_HOLD_MS`, by one transform animation (compositor-only, no layout per frame); under reduced motion the fill
// stands still and the mark stays.
describe("NightStrip: the hold's fill", () => {
  /** The properties a CSS animation's keyframes animate (no timing keys). */
  const animated = (el: Element) =>
    el.getAnimations().flatMap((a) => (a.effect as KeyframeEffect).getKeyframes().flatMap((k) => Object.keys(k).filter((key) => !["offset", "computedOffset", "easing", "composite"].includes(key))));

  it("the strip the drag rests on is marked and fills left to right over NIGHT_HOLD_MS by a transform; the other shows none", async () => {
    const axis = night(1380, 420);
    const screen = await render(NightStrip, { props: { axis, start: 1380, end: 420, hold: 1 } });
    asBody(screen.container as HTMLElement, axis);
    const strips = [...screen.container.querySelectorAll<HTMLElement>("[data-night-strip]")];
    expect(strips.map((s) => s.hasAttribute("data-holding"))).toEqual([false, true]);
    expect(strips[0]!.querySelector("[data-night-hold-fill]")).toBeNull();
    const fill = strips[1]!.querySelector<HTMLElement>("[data-night-hold-fill]")!;
    expect(fill).not.toBeNull();
    expect(fadeOf(fill).name).not.toBe("none");
    expect(fadeOf(fill).duration).toBe(`${(NIGHT_HOLD_MS - NIGHT_HOLD_DELAY_MS) / 1000}s`);
    expect(new Set(animated(fill))).toEqual(new Set(["transform"]));
    // It grows from the strip's left edge.
    expect(getComputedStyle(fill).transformOrigin.split(" ")[0]).toBe("0px");
    expect(Math.abs(fill.getBoundingClientRect().height - STRIP_PX)).toBeLessThanOrEqual(1);
  });

  it("no hold (the pointer left the strip): no mark and no fill, at once", async () => {
    const axis = night(60, 420);
    const screen = await render(NightStrip, { props: { axis, start: 60, end: 420, hold: 0 } });
    asBody(screen.container as HTMLElement, axis);
    expect(screen.container.querySelector("[data-night-strip][data-holding] [data-night-hold-fill]")).not.toBeNull();
    await screen.rerender({ axis, start: 60, end: 420, hold: undefined });
    expect(screen.container.querySelector("[data-holding]")).toBeNull();
    expect(screen.container.querySelector("[data-night-hold-fill]")).toBeNull();
  });

  it("under reduced motion the fill does not grow: the strip is marked and the fill stands still", async ({ skip }) => {
    if (server.browser !== "chromium") skip(); // media emulation through CDP; WebKit: the stylesheet test below
    await cdp().send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
    const axis = night(60, 420);
    const screen = await render(NightStrip, { props: { axis, start: 60, end: 420, hold: 0 } });
    asBody(screen.container as HTMLElement, axis);
    const fill = screen.container.querySelector<HTMLElement>("[data-night-strip][data-holding] [data-night-hold-fill]")!;
    expect(fadeOf(fill).name).toBe("none");
    expect(fill.getAnimations()).toHaveLength(0);
  });
});

describe("NightChips", () => {
  it("shows each piece's count of hidden items on its strip, none at 0", async () => {
    const axis = night(1380, 420);
    const items = [
      { startMin: 120, endMin: 180 },
      { startMin: 200, endMin: 260 },
      { startMin: 30, endMin: 500 }, // spans the piece: drawn, not counted
      { startMin: 540, endMin: 600 },
    ];
    const screen = await render(NightChips, { props: { axis, items } });
    const { px, box } = asBody(screen.container as HTMLElement, axis);
    const chips = [...screen.container.querySelectorAll<HTMLElement>("[data-night-chip]")];
    expect(chips.map((c) => [c.dataset.piece, c.textContent?.trim()])).toEqual([["0", "2"]]);
    // On its strip: inside the strip's band.
    const b = box(chips[0]!);
    expect(b.top).toBeGreaterThanOrEqual(yAt(axis, 0, px) - 1);
    expect(b.bottom).toBeLessThanOrEqual(yAt(axis, 0, px) + STRIP_PX + 1);
    expect(chips[0]!.closest("[aria-hidden='true']")).not.toBeNull();
    expect(chips[0]!.tabIndex).toBe(-1);
  });

  it("renders nothing when nothing is hidden", async () => {
    const screen = await render(NightChips, { props: { axis: night(60, 420), items: [{ startMin: 540, endMin: 600 }] } });
    expect(screen.container.querySelector("[data-night-chip]")).toBeNull();
  });
});

function gutter(props: { axis: TimeAxis; start: number; end: number; hour12?: boolean; hidden?: number }) {
  const commands = { run: vi.fn(() => true) } as unknown as Commands & { run: ReturnType<typeof vi.fn> };
  const items = () => Array.from({ length: props.hidden ?? 0 }, (_, i) => ({ startMin: props.start + i, endMin: props.start + i + 1 }));
  return { commands, props: { axis: props.axis, start: props.start, end: props.end, hour12: props.hour12 ?? false, commands, items, from: 0, to: 0 } };
}

describe("NightGutter", () => {
  it("collapsed: the label on the strip is a button naming the range and the hidden items (24-hour clock)", async () => {
    const g = gutter({ axis: night(60, 420), start: 60, end: 420, hidden: 3 });
    const screen = await render(NightGutter, { props: g.props });
    const { px, box } = asBody(screen.container as HTMLElement, night(60, 420));
    const label = screen.container.querySelector<HTMLButtonElement>("button[data-night-label]")!;
    expect(label.getAttribute("aria-label")).toBe("Show night hours, 01:00–07:00, 3 items hidden");
    expect(label.textContent?.trim()).toBe("☾");
    expect(label.dataset.tip).toContain("01:00–07:00");
    const cell = label.closest<HTMLElement>("[data-piece]")!;
    expect(Math.abs(box(cell).top - yAt(night(60, 420), 60, px))).toBeLessThanOrEqual(1);
    label.click();
    expect(g.commands.run).toHaveBeenCalledExactlyOnceWith("calendar.toggleNightOpen");
  });

  it("on a 12-hour clock the label reads bare figures and its name the clock's times; one item is singular", async () => {
    const g = gutter({ axis: night(60, 420), start: 60, end: 420, hour12: true, hidden: 1 });
    const screen = await render(NightGutter, { props: g.props });
    asBody(screen.container as HTMLElement, night(60, 420));
    const label = screen.container.querySelector<HTMLButtonElement>("button[data-night-label]")!;
    expect(label.textContent?.trim()).toBe("☾");
    expect(label.dataset.tip).toContain("1–7");
    expect(label.getAttribute("aria-label")).toBe("Show night hours, 1:00 AM–7:00 AM, 1 item hidden");
  });

  it("a wrapped night: the label only on the strip holding its start (23:00), the other shows the moon alone", async () => {
    const axis = night(1380, 420);
    const g = gutter({ axis, start: 1380, end: 420 });
    const screen = await render(NightGutter, { props: g.props });
    asBody(screen.container as HTMLElement, axis);
    const cells = [...screen.container.querySelectorAll<HTMLElement>("[data-piece]")];
    expect(cells.map((c) => c.dataset.piece)).toEqual(["0", "1"]);
    expect(cells[0]!.querySelector("button")).toBeNull();
    expect(cells[0]!.textContent?.trim()).toBe("☾");
    const label = cells[1]!.querySelector<HTMLButtonElement>("button[data-night-label]")!;
    expect(label).not.toBeNull();
    expect(label.textContent?.trim()).toBe("☾");
    expect(label.dataset.tip).toContain("23:00–07:00");
  });

  it("open: the two handles at the range's edges and the collapse icon on the wake handle, in Tab order", async () => {
    const axis = night(60, 420, true);
    const g = gutter({ axis, start: 60, end: 420, hour12: true });
    const screen = await render(NightGutter, { props: g.props });
    const { px, box } = asBody(screen.container as HTMLElement, axis);
    expect(screen.container.querySelector("button[data-night-label]")).toBeNull();
    const stops = [...screen.container.querySelectorAll<HTMLElement>("button, [tabindex]")].filter((e) => e.tabIndex >= 0);
    expect(stops.map((e) => e.getAttribute("aria-label"))).toEqual(["Night starts", "Night ends", "Collapse night hours"]);
    const [start, end, collapse] = stops as [HTMLElement, HTMLElement, HTMLElement];
    expect(start.getAttribute("role")).toBe("slider");
    expect(start.getAttribute("aria-valuetext")).toBe("1:00 AM");
    expect(end.getAttribute("aria-valuetext")).toBe("7:00 AM");
    expect(start.textContent).toContain("1 AM");
    expect(end.textContent).toContain("7 AM");
    const mid = (el: Element) => (box(el).top + box(el).bottom) / 2;
    expect(Math.abs(mid(start) - 60 * px)).toBeLessThanOrEqual(1);
    expect(Math.abs(mid(end) - 420 * px)).toBeLessThanOrEqual(1);
    // The collapse icon is attached to the wake handle: on its line, right after it, an icon with no text of its own.
    expect(collapse.closest("[data-night-wake]")).toBe(end.closest("[data-night-wake]"));
    expect(collapse.querySelector("svg")).not.toBeNull();
    expect(collapse.textContent?.trim()).toBe("");
    expect(Math.abs(mid(collapse) - 420 * px)).toBeLessThanOrEqual(1);
    expect(box(collapse).top).toBeGreaterThanOrEqual(box(end).top - 1);
    expect(collapse.getBoundingClientRect().left).toBeGreaterThanOrEqual(end.getBoundingClientRect().right - 1);
    collapse.click();
    expect(g.commands.run).toHaveBeenCalledExactlyOnceWith("calendar.toggleNightOpen");
  });

  it("a handle never leaves the body: at midnight the start hangs below the top line, a night ending at 00:00 has its wake handle above the bottom line", async () => {
    for (const [s, e, which] of [
      [0, 540, "Night starts"],
      [1320, 0, "Night ends"],
    ] as const) {
      const axis = night(s, e, true);
      const screen = await render(NightGutter, { props: gutter({ axis, start: s, end: e }).props });
      const { box } = asBody(screen.container as HTMLElement, axis);
      const handle = screen.container.querySelector<HTMLElement>(`[role=slider][aria-label="${which}"]`)!;
      const b = box(handle);
      expect(b.top).toBeGreaterThanOrEqual(-0.5);
      expect(b.bottom).toBeLessThanOrEqual(H + 0.5);
      // Still on its line: the top line at 00:00, the bottom line at 24:00.
      if (which === "Night starts") expect(b.top).toBeLessThanOrEqual(1);
      else expect(b.bottom).toBeGreaterThanOrEqual(H - 1);
      screen.unmount();
    }
  });

  it("a night ending at 00:00: the wake handle drags from the bottom line without jumping", async () => {
    const axis = night(1320, 0, true);
    const g = gutter({ axis, start: 1320, end: 0 });
    const onpreview = vi.fn();
    const screen = await render(NightGutter, { props: { ...g.props, onpreview } });
    const { px } = asBody(screen.container as HTMLElement, axis);
    const handle = screen.container.querySelector<HTMLElement>('[role=slider][aria-label="Night ends"]')!;
    const r = handle.getBoundingClientRect();
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    const ev = (type: string, cy: number) => new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 7, isPrimary: true, button: 0, buttons: type === "pointerup" ? 0 : 1, clientX: x, clientY: cy });
    handle.dispatchEvent(ev("pointerdown", y));
    window.dispatchEvent(ev("pointermove", y - 60 * px));
    window.dispatchEvent(ev("pointerup", y - 60 * px));
    expect(onpreview.mock.calls[0]![0]).toEqual({ start: 1320, end: 1380 });
    expect(g.commands.run).toHaveBeenCalledExactlyOnceWith("calendar.nightHours", { start: 1320, end: 1380 });
  });

  it("the handles and the collapse icon show only while the gutter is hovered or one has the focus, and stay focusable", async () => {
    const axis = night(60, 420, true);
    const screen = await render(NightGutter, { props: gutter({ axis, start: 60, end: 420 }).props });
    asBody(screen.container as HTMLElement, axis);
    const controls = [...screen.container.querySelectorAll<HTMLElement>("[role=slider], button")];
    expect(controls).toHaveLength(3);
    const opacities = () => controls.map((el) => getComputedStyle(el).opacity);
    // The pointer on an element of its own, away from the gutter.
    const away = document.createElement("div");
    away.style.cssText = "position: fixed; right: 0; bottom: 0; width: 40px; height: 40px";
    document.body.append(away);
    await userEvent.hover(away);
    await expect.poll(opacities).toEqual(["0", "0", "0"]);
    for (const el of controls) expect(el.tabIndex).toBe(0);
    // Hover over the gutter (the night layer's parent; the layer itself takes no pointer).
    await userEvent.hover(screen.container);
    await expect.poll(opacities).toEqual(["1", "1", "1"]);
    await userEvent.hover(away);
    await expect.poll(opacities).toEqual(["0", "0", "0"]);
    away.remove();
    // A focused control shows them all.
    controls[0]!.focus();
    await expect.poll(opacities).toEqual(["1", "1", "1"]);
    controls[0]!.blur();
    await expect.poll(opacities).toEqual(["0", "0", "0"]);
  });

  it("the controls fade in and out over 120 ms, not under reduced motion; on a coarse pointer they always show", async ({ skip }) => {
    const axis = night(60, 420, true);
    let screen = await render(NightGutter, { props: gutter({ axis, start: 60, end: 420 }).props });
    asBody(screen.container as HTMLElement, axis);
    for (const el of screen.container.querySelectorAll("[role=slider], button")) {
      expect(getComputedStyle(el).transitionProperty).toContain("opacity");
      expect(getComputedStyle(el).transitionDuration).toBe("0.12s");
    }
    screen.unmount();
    if (server.browser !== "chromium") skip(); // media emulation through CDP; the stylesheet test below
    await cdp().send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
    screen = await render(NightGutter, { props: gutter({ axis, start: 60, end: 420 }).props });
    asBody(screen.container as HTMLElement, axis);
    for (const el of screen.container.querySelectorAll("[role=slider], button")) expect(getComputedStyle(el).transitionDuration).toBe("0s");
    screen.unmount();
    try {
      await cdp().send("Emulation.setEmulatedMedia", { features: [{ name: "pointer", value: "coarse" }] });
    } catch {
      return; // not an emulated feature here: the stylesheet test covers it
    }
    screen = await render(NightGutter, { props: gutter({ axis, start: 60, end: 420 }).props });
    asBody(screen.container as HTMLElement, axis);
    if (!matchMedia("(pointer: coarse)").matches) return; // this Chromium does not emulate the pointer: the stylesheet test covers it
    await expect.poll(() => [...screen.container.querySelectorAll("[role=slider], button")].map((el) => getComputedStyle(el).opacity)).toEqual(["1", "1", "1"]);
  });

  it("on a coarse pointer the controls are always shown (`--night-shown: 1` declared under (pointer: coarse))", async () => {
    await render(NightGutter, { props: gutter({ axis: night(60, 420, true), start: 60, end: 420 }).props });
    const shown: CSSStyleRule[] = [];
    const walk = (list: CSSRule[]) => {
      for (const rule of list) {
        if (rule instanceof CSSStyleRule && /\.night-gutter\b/.test(rule.selectorText) && rule.style.getPropertyValue("--night-shown").trim() === "1" && rule.parentRule instanceof CSSMediaRule && /pointer:\s*coarse/.test(rule.parentRule.conditionText)) shown.push(rule);
        if (rule instanceof CSSGroupingRule) walk([...rule.cssRules]);
      }
    };
    walk(
      [...document.styleSheets].flatMap((sheet) => {
        try {
          return [...sheet.cssRules];
        } catch {
          return [];
        }
      }),
    );
    expect(shown.length).toBeGreaterThanOrEqual(1);
  });

  it("the fades are declared only under prefers-reduced-motion: no-preference", async () => {
    await render(NightStrip, { props: { axis: night(60, 420, true), start: 60, end: 420 } });
    await render(NightStrip, { props: { axis: night(60, 420), start: 60, end: 420, hold: 0 } });
    const rules = [...document.styleSheets].flatMap((sheet) => {
      try {
        return [...sheet.cssRules];
      } catch {
        return []; // a cross-origin sheet: not ours
      }
    });
    const declaring: CSSStyleRule[] = [];
    const walk = (list: CSSRule[]) => {
      for (const rule of list) {
        if (rule instanceof CSSStyleRule && /\.(wash|hold-fill|strip|unfold)\b/.test(rule.selectorText) && (rule.style.animationName !== "" || rule.style.getPropertyValue("animation") !== "")) declaring.push(rule);
        if (rule instanceof CSSGroupingRule) walk([...rule.cssRules]);
      }
    };
    walk(rules);
    expect(declaring.length).toBeGreaterThanOrEqual(4);
    for (const rule of declaring) {
      const parent = rule.parentRule;
      expect(parent instanceof CSSMediaRule && parent.conditionText.replace(/\s+/g, "")).toBe("(prefers-reduced-motion:no-preference)");
    }
  });
});
