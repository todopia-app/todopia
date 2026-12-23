import { createRawSnippet } from "svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../lib/ui/tokens.css";
import type { DragItem } from "../lib/model/drop";
import { createDropZones } from "../lib/widgets";
import ListsSheet, { REST_MS, type SheetAt } from "./ListsSheet.svelte";

// A phone's lists under its calendar (ADR 0094): where the sheet stands, what a pull and a tap make of it, and what a
// dragged task opens by resting on it. The shell owns the place (`at`).

const TASK: DragItem = { kind: "task", id: "t1", offCalendar: true };
let body: HTMLElement;
afterEach(() => body.remove());

async function sheet(at: SheetAt, over: { away?: boolean; dragging?: boolean; storage?: Storage | null } = {}) {
  await page.viewport(375, 700);
  body = document.createElement("div");
  body.style.cssText = "position: relative; overflow: hidden; height: 600px; --strip: 44px; --lists: 40%;";
  document.body.append(body);
  const zones = createDropZones<DragItem>();
  const onat = vi.fn<(at: SheetAt) => void>();
  const ondropped = vi.fn<(y: number, top: number) => void>();
  const props = { on: true, at, onat, away: false, dragging: false, storage: null, label: "Inbox", count: 4, zones, ondropped, children: createRawSnippet(() => ({ render: () => `<p>Rows</p>` })), ...over };
  const s = await render(ListsSheet, { target: body, props });
  const handle = () => body.querySelector<HTMLElement>("[data-lists-handle]")!;
  /** How much of the sheet shows, px. */
  const seen = () => body.getBoundingClientRect().bottom - handle().getBoundingClientRect().top;
  const pointer = (type: string, y: number) => handle().dispatchEvent(new PointerEvent(type, { pointerId: 1, isPrimary: true, button: 0, clientX: 180, clientY: y, bubbles: true, cancelable: true }));
  const pull = (by: number) => {
    vi.spyOn(handle(), "setPointerCapture").mockImplementation(() => {});
    const y = handle().getBoundingClientRect().top + 10;
    pointer("pointerdown", y);
    pointer("pointermove", y + by / 2);
    pointer("pointermove", y + by);
    const during = seen();
    pointer("pointerup", y + by);
    return during;
  };
  const middle = () => {
    const r = handle().getBoundingClientRect();
    return [r.left + r.width / 2, r.top + r.height / 2] as const;
  };
  return { ...s, props, zones, onat, ondropped, handle, seen, pull, middle };
}

const near = (value: number, want: number) => expect(Math.abs(value - want)).toBeLessThanOrEqual(2);
const LISTS = 240; // 40 % of the body

describe("where it stands", () => {
  it("its strip, its lists over the calendar's lower part, or over all of it; off a phone it is no box", async () => {
    const s = await sheet("strip");
    const strip = s.handle().offsetHeight;
    near(s.seen(), strip);
    expect(body.querySelector(".lists")!.hasAttribute("inert")).toBe(true);
    await s.rerender({ at: "half" });
    await expect.poll(() => Math.abs(s.seen() - (strip + LISTS))).toBeLessThanOrEqual(2);
    expect(body.querySelector(".lists")!.hasAttribute("inert")).toBe(false);
    await s.rerender({ at: "full" });
    await expect.poll(() => Math.abs(s.seen() - 600)).toBeLessThanOrEqual(2);
    // At rest it has no transform: a row's menu inside is `position: fixed`.
    await expect.poll(() => getComputedStyle(body.querySelector(".side")!).transform).toBe("none");
    await s.rerender({ on: false });
    expect(s.handle()).toBeNull();
    expect(getComputedStyle(body.querySelector(".side")!).display).toBe("contents");
  });
});

describe("the handle", () => {
  it("a tap opens the lists, closes them, and leads from the whole lists to the calendar", async () => {
    const s = await sheet("strip");
    s.handle().click();
    expect(s.onat).toHaveBeenLastCalledWith("half");
    await s.rerender({ at: "half" });
    s.handle().click();
    expect(s.onat).toHaveBeenLastCalledWith("strip");
    await s.rerender({ at: "full" });
    s.handle().click();
    expect(s.onat).toHaveBeenLastCalledWith("strip");
  });

  it("follows the finger, and let go goes where it was pulled; a short pull goes back", async () => {
    const s = await sheet("strip");
    const strip = s.seen();
    near(s.pull(-150), strip + 150);
    expect(s.onat).toHaveBeenLastCalledWith("half");
    s.onat.mockClear();
    await expect.poll(() => Math.abs(s.seen() - strip)).toBeLessThanOrEqual(2); // the shell did not move it
    s.pull(-20);
    expect(s.onat).not.toHaveBeenCalled();
    await expect.poll(() => Math.abs(s.seen() - strip)).toBeLessThanOrEqual(2);
    s.pull(-500);
    expect(s.onat).toHaveBeenLastCalledWith("full");
  });
});

describe("a dragged task", () => {
  it("resting on the strip opens the lists; passing over it, or let go before, opens nothing", async () => {
    const s = await sheet("strip");
    const zone = s.zones.at(TASK, ...s.middle())!;
    zone.over(TASK, ...s.middle(), false);
    zone.leave();
    await new Promise((r) => setTimeout(r, REST_MS + 60));
    expect(s.onat).not.toHaveBeenCalled();
    zone.over(TASK, ...s.middle(), false);
    zone.drop(TASK, ...s.middle(), false);
    await new Promise((r) => setTimeout(r, REST_MS + 60));
    expect(s.onat).not.toHaveBeenCalled();
    zone.over(TASK, ...s.middle(), false);
    await expect.poll(() => s.onat.mock.lastCall, { timeout: REST_MS + 1000 }).toEqual(["half"]);
  });

  it("over the calendar the lists make way; after the drop they are back, and the hint is learned", async () => {
    const kept = new Map<string, string>();
    const storage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) } as unknown as Storage;
    const s = await sheet("half", { storage });
    const strip = s.handle();
    expect(strip.textContent).toContain("Hold a task, then drag it to a day");
    await s.rerender({ away: true, dragging: true });
    await expect.poll(() => s.seen()).toBeLessThan(60);
    expect(s.onat).not.toHaveBeenCalled(); // the place is still the half
    await s.rerender({ away: false, dragging: false });
    (s.component as unknown as { settle(): void }).settle();
    await expect.poll(() => s.ondropped.mock.calls.length).toBe(1);
    expect(s.seen()).toBeGreaterThan(LISTS);
    expect(strip.textContent).not.toContain("Hold a task");
    expect(kept.size).toBe(1);
  });

  it("from the whole lists a bar leads to the calendar; the finger still there does not bring the lists back", async () => {
    const s = await sheet("full", { dragging: true });
    const bar = page.getByText("Hold here to open the calendar").element().getBoundingClientRect();
    const at = [bar.left + bar.width / 2, bar.top + bar.height / 2] as const;
    s.zones.at(TASK, ...at)!.over(TASK, ...at, false);
    await expect.poll(() => s.onat.mock.lastCall, { timeout: REST_MS + 1000 }).toEqual(["half"]);
    await s.rerender({ at: "half" });
    await expect.poll(() => s.seen()).toBeLessThan(60); // made way at once
    s.onat.mockClear();
    const strip = s.zones.at(TASK, ...s.middle())!;
    strip.over(TASK, ...s.middle(), false);
    await new Promise((r) => setTimeout(r, REST_MS + 60));
    expect(s.onat).not.toHaveBeenCalled();
    strip.leave();
    strip.over(TASK, ...s.middle(), false);
    await expect.poll(() => s.onat.mock.lastCall, { timeout: REST_MS + 1000 }).toEqual(["half"]);
  });
});
