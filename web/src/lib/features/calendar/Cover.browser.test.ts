import { afterEach, describe, expect, it } from "vitest";
import "../../ui/tokens.css";
import { ScheduleKind, SidebarCovers, TaskStatus } from "../../core/pb/todopia/sync/v1/entities_pb";
import { indexedEngine, isoOf, mountCalendar, reactiveView, timed, today } from "../../../../test/calendar-harness";
import { cover, settings, task } from "../../../../test/sync-fixtures";

// A covered task's card and header bar (task cover spec §4, A1-A8): the `cover` class, the custom
// properties from `coverStyle` on the element itself, the checkbox's light variables, a theme dim and a
// white inner ring on the selected one; an uncovered one is as before. The photo is a local path (the
// test never reaches Unsplash). Runs in Chromium and WebKit.

let unmount: (() => void) | undefined;
afterEach(() => {
  unmount?.();
  unmount = undefined;
  document.documentElement.removeAttribute("data-theme");
  document.documentElement.removeAttribute("data-input");
});

const WHITE = "rgb(255, 255, 255)";

async function mountWith(tasks: ReturnType<typeof task>[]) {
  const m = await mountCalendar(indexedEngine(tasks), reactiveView({ view: "week" }));
  unmount = m.unmount;
  await m.untilQuiet();
  return m;
}

describe("a covered card", () => {
  it("is `.cover` with the photo, its colour and its focal point as custom properties on the card itself", async () => {
    const now = today();
    const m = await mountWith([timed("t1", now, 600, 60, { cover: cover({ focusX: 30, focusY: 28 }) }), timed("t2", now, 720, 60)]);
    const card = (id: string) => m.el.querySelector<HTMLElement>(`.card[data-key="${id}"]`)!;
    const c = card("t1");
    expect(c.classList.contains("cover")).toBe(true);
    expect(c.style.getPropertyValue("--cover-img")).toBe('url("/fixtures/cover.jpg?ixid=fixture&w=480&q=60&auto=format")');
    expect(c.style.getPropertyValue("--cover-color")).toBe("#3a6ea5");
    expect([c.style.getPropertyValue("--cover-x"), c.style.getPropertyValue("--cover-y")]).toEqual(["30%", "28%"]);
    // The list's pastel surface and edge are still set (the edge stays), and no element or pseudo-element is added.
    expect(c.style.getPropertyValue("--edge")).not.toBe("");
    expect(c.children).toHaveLength(2); // the button and the checkbox, as an uncovered card
    expect(getComputedStyle(c, "::before").content).toBe("none");
    expect(getComputedStyle(c, "::after").content).toBe("none");
    expect(getComputedStyle(c).borderLeftWidth).toBe("3px");
    // Layers: the dim and the scrim (gradients), the photo, then the colour.
    const bg = getComputedStyle(c);
    expect(bg.backgroundImage.match(/linear-gradient/g)).toHaveLength(2);
    expect(bg.backgroundImage).toContain("/fixtures/cover.jpg");
    expect(bg.backgroundColor).toBe("rgb(58, 110, 165)");
    expect(bg.backgroundPosition).toContain("30% 28%"); // the photo layer, at its focal point
    expect(bg.filter).toBe("none");
    // The card's text and the checkbox turn light (inherited custom properties, no change to Checkbox).
    expect(bg.color).toBe(WHITE);
    expect(getComputedStyle(c.querySelector(".title")!).color).toBe(WHITE);
    expect(getComputedStyle(c.querySelector(".time")!).color).toBe("rgba(255, 255, 255, 0.86)");
    const box = c.querySelector<HTMLInputElement>("input.check")!;
    expect(getComputedStyle(box).backgroundColor).toBe("rgba(255, 255, 255, 0.16)");
    expect(getComputedStyle(box).borderTopColor).toBe("rgba(255, 255, 255, 0.92)");

    // An uncovered card is unchanged.
    const plain = card("t2");
    expect(plain.classList.contains("cover")).toBe(false);
    expect(plain.style.cssText).not.toContain("--cover");
    expect(getComputedStyle(plain).backgroundImage).toBe("none");
    expect(getComputedStyle(plain).color).not.toBe(WHITE);
    expect(getComputedStyle(plain.querySelector("input.check")!).backgroundColor).not.toBe("rgba(255, 255, 255, 0.16)");
  });

  it("dims the photo in dark only (`--cover-dim`: 0 in light, .15 in dark)", async () => {
    const now = today();
    const m = await mountWith([timed("t1", now, 600, 60, { cover: cover() })]);
    const c = m.el.querySelector<HTMLElement>(".card.cover")!;
    expect(getComputedStyle(c).getPropertyValue("--cover-dim").trim()).toBe("0");
    expect(getComputedStyle(c).backgroundImage).toContain("rgba(0, 0, 0, 0)");
    document.documentElement.dataset.theme = "dark";
    expect(getComputedStyle(c).getPropertyValue("--cover-dim").trim()).toBe("0.15");
    expect(getComputedStyle(c).backgroundImage).toContain("rgba(0, 0, 0, 0.15)");
  });

  it("the selected card keeps its ring and gains a white inner ring while the keyboard drives; none after a click", async () => {
    const now = today();
    const m = await mountWith([timed("t1", now, 600, 60, { cover: cover() })]);
    m.select("t1");
    await expect.poll(() => m.el.querySelector(".card.cover.selected")).not.toBeNull();
    const card = m.el.querySelector<HTMLElement>(".card.cover.selected")!;
    const open = card.querySelector<HTMLElement>(":scope > .open")!;
    document.documentElement.dataset.input = "keyboard";
    expect(getComputedStyle(card).outlineStyle).toBe("solid");
    expect(getComputedStyle(open).boxShadow).toContain("rgba(255, 255, 255, 0.95)");
    expect(getComputedStyle(open).boxShadow).toContain("inset");
    document.documentElement.dataset.input = "pointer";
    expect(getComputedStyle(card).outlineStyle).toBe("none");
    expect(getComputedStyle(open).boxShadow).toBe("none");
  });

  it("a hostile photo URL cannot end its declaration (the server refuses it too; the client does not rely on it)", async () => {
    const now = today();
    const hostile = '/x.jpg");background:red;--y:url("';
    const m = await mountWith([timed("t1", now, 600, 60, { cover: cover({ ref: hostile, color: "red;background:blue" }) })]);
    const c = m.el.querySelector<HTMLElement>(".card.cover")!;
    expect(c.style.getPropertyValue("--cover-color")).toBe("transparent");
    expect(c.style.getPropertyValue("--y")).toBe("");
    expect(c.style.getPropertyValue("background")).toBe("");
    expect(c.style.getPropertyValue("background-color")).toBe("");
  });
});

describe("a covered header bar", () => {
  it("is `.cover` with a uniform scrim and the checkbox restyled; an uncovered bar is unchanged", async () => {
    const now = today();
    const allDay = (id: string, over = {}) => task(id, { title: id, scheduleKind: ScheduleKind.ALL_DAY, startDate: isoOf(now), endDate: isoOf(now), ...over });
    const m = await mountWith([allDay("A", { cover: cover() }), allDay("B")]);
    const bar = (id: string) => [...m.el.querySelectorAll<HTMLElement>(".bar")].find((b) => b.dataset.key === id)!;
    const a = bar("A");
    expect(a.classList.contains("cover")).toBe(true);
    expect(a.style.getPropertyValue("--cover-img")).toContain("/fixtures/cover.jpg?ixid=fixture&w=480&q=60&auto=format");
    expect(a.style.getPropertyValue("--cover-color")).toBe("#3a6ea5");
    expect(a.style.getPropertyValue("--edge")).not.toBe("");
    expect(getComputedStyle(a, "::before").content).toBe("none");
    expect(getComputedStyle(a).backgroundImage.match(/linear-gradient/g)).toHaveLength(2);
    expect(getComputedStyle(a).backgroundImage).toMatch(/rgba\(0, 0, 0, 0\.56\)|color\(srgb 0 0 0 \/ 0\.56\)/);
    expect(getComputedStyle(a).borderLeftWidth).toBe("3px");
    expect(getComputedStyle(a.querySelector(".title")!).color).toBe(WHITE);
    expect(getComputedStyle(a.querySelector("input.check")!).backgroundColor).toBe("rgba(255, 255, 255, 0.16)");

    const b = bar("B");
    expect(b.classList.contains("cover")).toBe(false);
    expect(b.style.cssText).not.toContain("--cover");
    expect(getComputedStyle(b).backgroundImage).toBe("none");
  });
});

// Covers as thumbnails (the covers preference `sidebar_covers`, list covers spec §4.6, 2026-12-11): under Thumbnail a
// covered card and bar are plain ones (no `.cover`, the list's surface, the card's own text) with the photo in a small
// `.cover-thumb`; under Photo (the default) the photo is behind them and no thumbnail is drawn.
describe("covers as thumbnails", () => {
  it("draws the header bar and the card plain with a thumbnail under Thumbnail, and the photo form under Photo", async () => {
    const now = today();
    const allDay = (id: string, over = {}) => task(id, { title: id, scheduleKind: ScheduleKind.ALL_DAY, startDate: isoOf(now), endDate: isoOf(now), ...over });
    // 1 px a minute: the hour's card has room for the thumbnail, the quarter's (15 px) has not.
    const engine = indexedEngine([allDay("A", { cover: cover() }), allDay("B"), timed("c", now, 600, 60, { cover: cover() }), timed("q", now, 900, 15, { cover: cover() })]);
    const m = await mountCalendar(engine, reactiveView({ view: "week", pxPerMin: 1 }), { userId: "u1" });
    unmount = m.unmount;
    await m.untilQuiet();
    const bar = (id: string) => [...m.el.querySelectorAll<HTMLElement>(".bar")].find((b) => b.dataset.key === id)!;
    const card = (id: string) => m.el.querySelector<HTMLElement>(`.card[data-key="${id}"]`)!;

    // Photo, the default: the photo behind the bar and the card, no thumbnail.
    for (const el of [bar("A"), card("c")]) {
      expect(el.classList.contains("cover")).toBe(true);
      expect(el.querySelector(".cover-thumb")).toBeNull();
      expect(getComputedStyle(el).backgroundImage).toContain("/fixtures/cover.jpg");
    }

    engine.settings.set("s1", settings("s1", "u1", { sidebarCovers: SidebarCovers.THUMBNAIL }));
    await expect.poll(() => bar("A").classList.contains("cover")).toBe(false);
    for (const el of [bar("A"), card("c")]) {
      expect(el.classList.contains("cover")).toBe(false);
      // A plain bar's or card's look: no photo behind it, the card's own text colour.
      expect(getComputedStyle(el).backgroundImage).toBe("none");
      expect(getComputedStyle(el.querySelector(".title")!).color).not.toBe(WHITE);
      // The photo in the thumbnail, from the cover's custom properties (still on the element), under the dim.
      const thumb = el.querySelector<HTMLElement>(".cover-thumb")!;
      expect(thumb.getAttribute("aria-hidden")).toBe("true");
      expect(getComputedStyle(thumb).display).not.toBe("none");
      expect(getComputedStyle(thumb).backgroundImage).toContain("/fixtures/cover.jpg");
      expect(getComputedStyle(thumb).backgroundColor).toBe("rgb(58, 110, 165)");
      // Inside its bar or card, after the title.
      const r = thumb.getBoundingClientRect();
      const box = el.getBoundingClientRect();
      expect(r.top).toBeGreaterThanOrEqual(box.top);
      expect(r.bottom).toBeLessThanOrEqual(box.bottom);
      expect(r.right).toBeLessThanOrEqual(box.right);
      expect(el.querySelector(".title")!.getBoundingClientRect().right).toBeLessThanOrEqual(r.left);
    }
    // The bar keeps its list's surface, as an uncovered bar of that list; its thumbnail sits beside the title (sticky with it).
    expect(getComputedStyle(bar("A")).backgroundColor).toBe(getComputedStyle(bar("B")).backgroundColor);
    expect(bar("A").querySelector(".content .cover-thumb")).not.toBeNull();
    expect(bar("B").querySelector(".cover-thumb")).toBeNull();
    // A card too short for its time has no room: plain, without the thumbnail.
    expect(card("q").classList.contains("cover")).toBe(false);
    expect(getComputedStyle(card("q").querySelector(".cover-thumb")!).display).toBe("none");

    // Back to Photo.
    engine.settings.set("s1", settings("s1", "u1", { sidebarCovers: SidebarCovers.PHOTO }));
    await expect.poll(() => bar("A").classList.contains("cover")).toBe(true);
    expect(card("c").classList.contains("cover")).toBe(true);
    expect(m.el.querySelector(".cover-thumb")).toBeNull();
  });
});

// A won't-do card or bar on a photo (Won't do 2026-11-22, spec §5.4): the ✕ and its border take the cover's light ink
// (`--cross-ink`, set by the cover rules), not the theme's muted grey, which nearly vanished on the scrim; a won't-do
// card without a photo keeps the muted ink. Colours are read through the variables, never as literals.
describe("a covered won't-do card and bar", () => {
  /** The computed colour of `expr` as it resolves inside `el`. */
  const inside = (el: HTMLElement, expr: string) => {
    const probe = document.createElement("span");
    probe.style.color = expr;
    el.append(probe);
    const v = getComputedStyle(probe).color;
    probe.remove();
    return v;
  };
  const cross = (el: HTMLElement) => {
    const box = el.querySelector<HTMLInputElement>('input.check[data-mark="cross"]')!;
    return { box, mark: el.querySelector<SVGElement>(".mark.cross")! };
  };

  it("draws the ✕ in the cover's --cross-ink; an uncovered won't-do card keeps --muted-foreground", async () => {
    const now = today();
    const W = { status: TaskStatus.WONT_DO };
    const allDay = (id: string, over = {}) => task(id, { title: id, scheduleKind: ScheduleKind.ALL_DAY, startDate: isoOf(now), endDate: isoOf(now), ...over });
    const m = await mountWith([timed("c", now, 600, 60, { ...W, cover: cover() }), timed("p", now, 720, 60, W), allDay("B", { ...W, cover: cover() })]);
    const card = m.el.querySelector<HTMLElement>('.card[data-key="c"]')!;
    const plain = m.el.querySelector<HTMLElement>('.card[data-key="p"]')!;
    const bar = [...m.el.querySelectorAll<HTMLElement>(".bar")].find((b) => b.dataset.key === "B")!;
    for (const el of [card, bar]) {
      expect(el.classList.contains("cover")).toBe(true);
      const ink = inside(el, "var(--cross-ink)");
      expect(ink).not.toBe(inside(el, "var(--muted-foreground)"));
      const { box, mark } = cross(el);
      expect(getComputedStyle(mark).color).toBe(ink);
      expect(getComputedStyle(box).borderTopColor).toBe(ink);
    }
    const { box, mark } = cross(plain);
    expect(plain.classList.contains("cover")).toBe(false);
    expect(getComputedStyle(mark).color).toBe(inside(plain, "var(--muted-foreground)"));
    expect(getComputedStyle(box).borderTopColor).toBe(inside(plain, "var(--muted-foreground)"));
  });
});
