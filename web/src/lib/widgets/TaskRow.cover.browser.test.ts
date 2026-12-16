import { createRawSnippet } from "svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../ui/tokens.css";
import { CoverSource, ListKind, TaskStatus } from "../core/pb/todopia/sync/v1/entities_pb";
import { commandDefs, createCommands, createRegistry } from "../commands";
import { fakeContext, fakeEngine } from "../../../test/commands-fixtures";
import { cover, covered, list, repeating, task } from "../../../test/sync-fixtures";
import TaskRow from "./TaskRow.svelte";

// A covered sidebar row (task cover spec §4, A3, A4, A5; plan Task 4): the photo is the row's `::before`,
// a 112 px box at its right end; the title runs over it with a halo of the sidebar's colour (UX polish 4); the photo is gone while the row is
// hovered (its actions show on the plain hovered row), fades while it is focused, on a done row and on a
// coarse pointer, and is nearly whole on the selected slot. The photo is a local path (no test reaches Unsplash). Runs in Chromium and WebKit.

const LONG = "A very long title that cannot possibly fit into the room a row of this sidebar has to show it";

let cleanup: (() => void) | undefined;
let rename: (() => void) | undefined;
afterEach(() => {
  cleanup?.();
  cleanup = undefined;
  rename = undefined;
  document.documentElement.removeAttribute("data-theme");
});

/** A row in a sidebar-wide box; `slot` classes the box (the sidebar's `.slot.selected` is the row's parent). */
async function row(
  t: ReturnType<typeof task>,
  o: { meta?: boolean; listCover?: boolean; slot?: string; subtasks?: { done: number; total: number }; covers?: "photo" | "thumbnail" } = {},
) {
  const engine = fakeEngine({ reactive: true, lists: [list("l1", { kind: ListKind.INBOX, name: "Inbox", ...(o.listCover ? { cover: cover() } : {}) })], tasks: [t] });
  const commands = createCommands(fakeContext(engine), createRegistry(commandDefs));
  const target = document.createElement("div");
  target.style.cssText = "width:300px";
  if (o.slot) target.className = o.slot;
  if (o.covers) target.dataset.sidebarCovers = o.covers;
  document.body.append(target);
  const meta = o.meta ? createRawSnippet(() => ({ render: () => "<span>Inbox</span>" })) : undefined;
  const screen = await render(TaskRow, { target, props: { task: t, commands, depth: 2, onopen: () => {}, ...(meta ? { meta } : {}), ...(o.subtasks ? { subtasks: o.subtasks } : {}) } });
  rename = () => (screen.component as { startEditing(): void }).startEditing();
  cleanup = () => {
    screen.unmount();
    target.remove();
  };
  return screen.container.querySelector<HTMLElement>(".row")!;
}

const before = (el: HTMLElement) => getComputedStyle(el, "::before");

/** A colour as the page computes it (the theme's `--brand`, say). */
function colour(value: string): string {
  const probe = document.createElement("i");
  probe.style.color = value;
  document.body.append(probe);
  const c = getComputedStyle(probe).color;
  probe.remove();
  return c;
}

/** The declarations of the rules inside `(pointer: coarse)` / `(hover: none)` media (a test cannot switch the pointer). */
function mediaRules(condition: string): CSSStyleRule[] {
  const out: CSSStyleRule[] = [];
  for (const sheet of document.styleSheets) {
    for (const rule of sheet.cssRules) {
      if (rule instanceof CSSMediaRule && rule.conditionText.replace(/\s+/g, "").includes(condition)) {
        out.push(...[...rule.cssRules].filter((r): r is CSSStyleRule => r instanceof CSSStyleRule));
      }
    }
  }
  return out;
}

describe("a sidebar row and list covers (list covers spec §4.3)", () => {
  it("shows only the task's own photo: an inherited cover and NONE leave the row plain", async () => {
    const inherits = await row(task("t1", { listId: "l1" }), { listCover: true });
    expect(inherits.classList.contains("cover")).toBe(false);
    cleanup?.();
    const none = await row(task("t2", { listId: "l1", cover: cover({ source: CoverSource.NONE }) }), { listCover: true });
    expect(none.classList.contains("cover")).toBe(false);
    expect(none.style.getPropertyValue("--cover-img")).toBe("");
    cleanup?.();
    const own = await row(covered("t3", { listId: "l1" }), { listCover: true });
    expect(own.classList.contains("cover")).toBe(true);
  });
});

// The sidebar's Thumbnail look (list covers spec §4.6): an own cover is a small capsule at the row's end, before the
// trailing actions, also on hover; no `::before` photo. Photo (the default) keeps the photo and no capsule shows.
describe("a sidebar row in the Thumbnail look", () => {
  const thumb = (el: HTMLElement) => el.querySelector<HTMLElement>(".cover-thumb");
  const shown = (el: HTMLElement | null) => el !== null && getComputedStyle(el).display !== "none";

  it("an own cover shows the capsule of the photo and no `::before` photo, also while hovered", async () => {
    const el = await row(covered("t1", { title: LONG, listId: "l1" }), { covers: "thumbnail" });
    const t = thumb(el)!;
    expect(shown(t)).toBe(true);
    expect(t.getAttribute("aria-hidden")).toBe("true");
    expect(getComputedStyle(t).backgroundImage).toContain("/fixtures/cover.jpg");
    expect(before(el).content).toBe("none");
    expect(el.querySelector(".title")!.getBoundingClientRect().right).toBeLessThanOrEqual(t.getBoundingClientRect().left);
    await userEvent.hover(el);
    await expect.poll(() => el.matches(":hover")).toBe(true);
    expect(shown(t)).toBe(true);
  });

  it("an inherited cover shows none; in the Photo look an own cover shows no capsule", async () => {
    const inherits = await row(task("t1", { listId: "l1" }), { listCover: true, covers: "thumbnail" });
    expect(shown(thumb(inherits))).toBe(false);
    cleanup?.();
    const photo = await row(covered("t2", { listId: "l1" }), { covers: "photo" });
    expect(shown(thumb(photo))).toBe(false);
    expect(before(photo).content).not.toBe("none");
  });
});

describe("a covered sidebar row", () => {
  it("is `.cover` with the photo, its colour and its focal point as custom properties, keeping its own style", async () => {
    const el = await row(covered("t1", { title: "Family dinner", listId: "l1" }, { focusX: 40, focusY: 60 }));
    expect(el.classList.contains("cover")).toBe(true);
    expect(el.style.getPropertyValue("--cover-img")).toBe('url("/fixtures/cover.jpg?ixid=fixture&w=480&q=60&auto=format")');
    expect(el.style.getPropertyValue("--cover-color")).toBe("#3a6ea5");
    expect([el.style.getPropertyValue("--cover-x"), el.style.getPropertyValue("--cover-y")]).toEqual(["40%", "60%"]);
    expect(el.style.getPropertyValue("--indent")).not.toBe(""); // the row's own `style:--indent` stays
  });

  it("paints the photo as the row's ::before: a 96 px box at the right end, 3 px inset, over the colour, under the dim", async () => {
    const el = await row(covered("t1", { title: "Family dinner", listId: "l1" }));
    const b = before(el);
    expect(b.content).not.toBe("none");
    expect(b.position).toBe("absolute");
    expect([b.width, b.top, b.bottom, b.right]).toEqual(["96px", "3px", "3px", "0px"]);
    expect(b.backgroundImage).toContain("/fixtures/cover.jpg");
    expect(b.backgroundImage).toContain("linear-gradient"); // the theme dim
    expect(b.backgroundColor).toBe("rgb(58, 110, 165)");
    expect(b.zIndex).toBe("-1"); // under the row's content, in the row's own stacking context
    expect(getComputedStyle(el).isolation).toBe("isolate");
    expect(el.getBoundingClientRect().height).toBe(32); // the row's height is unchanged
    // The title and the checkbox stay in the sidebar's colours.
    expect(getComputedStyle(el).color).not.toBe("rgb(255, 255, 255)");
    expect(getComputedStyle(el.querySelector("input.check")!).backgroundColor).not.toBe("rgba(255, 255, 255, 0.16)");
  });

  it("dims the photo in dark only (`--cover-dim`)", async () => {
    const el = await row(covered("t1", { listId: "l1" }));
    expect(before(el).backgroundImage).toContain("rgba(0, 0, 0, 0)");
    document.documentElement.dataset.theme = "dark";
    expect(before(el).backgroundImage).toContain("rgba(0, 0, 0, 0.15)");
  });

  it("the title runs over the photo box (UX polish 4), with a halo of the sidebar's colour; an uncovered title has none", async () => {
    const el = await row(covered("t1", { title: LONG, listId: "l1" }));
    const title = el.querySelector<HTMLElement>(".title")!;
    expect(title.getBoundingClientRect().right).toBeGreaterThan(el.getBoundingClientRect().right - 112);
    expect(getComputedStyle(title).textShadow).not.toBe("none");
    expect(getComputedStyle(el.querySelector(".actions")!).marginLeft).toBe("0px");
    cleanup?.();
    const plain = await row(task("t2", { title: LONG, listId: "l1" }));
    expect(getComputedStyle(plain.querySelector(".title")!).textShadow).toBe("none");
  });

  it("the repeat icon of a series runs over the photo box too, the title before the icon", async () => {
    const el = await row(repeating("t1", "FREQ=DAILY", "2026-11-18", { title: LONG, listId: "l1", cover: cover() }));
    const icon = el.querySelector(".repeat")!.getBoundingClientRect();
    expect(icon.width).toBeGreaterThan(0);
    expect(icon.right).toBeGreaterThan(el.getBoundingClientRect().right - 112);
    expect(el.querySelector(".title")!.getBoundingClientRect().right).toBeLessThanOrEqual(icon.left);
  });

  it("the rename input runs over the photo box, with the halo", async () => {
    const el = await row(covered("t1", { title: LONG, listId: "l1" }));
    rename!();
    const input = await vi.waitUntil(() => el.querySelector<HTMLInputElement>("input.edit"));
    expect(input.getBoundingClientRect().right).toBeGreaterThan(el.getBoundingClientRect().right - 112);
    expect(getComputedStyle(input).textShadow).not.toBe("none");
  });

  it("the subtask ring on the photo sits on a tile of the sidebar's colour, in the theme's colours (Paper round 2); no tile while the photo is gone", async () => {
    document.documentElement.dataset.theme = "light";
    const el = await row(covered("t1", { title: "Family dinner", listId: "l1" }), { subtasks: { done: 1, total: 2 } });
    const ring = el.querySelector<HTMLElement>(".progress-ring")!;
    const fill = ring.querySelector(".ring-fill")!;
    expect(getComputedStyle(ring).backgroundColor).toBe(colour("var(--sidebar)"));
    expect(getComputedStyle(ring).boxShadow).toContain(colour("var(--sidebar)"));
    expect(getComputedStyle(fill).stroke).toBe(colour("var(--brand)"));
    await userEvent.hover(el);
    await expect.poll(() => getComputedStyle(ring).backgroundColor).toBe("rgba(0, 0, 0, 0)");
    expect(getComputedStyle(ring).boxShadow).toBe("none");
  });

  it("the photo is 0.68 at rest; 0 while hovered or an action has focus; 30 % while focused; 45 % on a done row; 90 % on the selected slot", async () => {
    const el = await row(covered("t1", { title: "Family dinner", listId: "l1" }));
    expect(before(el).opacity).toBe("0.68");
    await userEvent.hover(el);
    await expect.poll(() => before(el).opacity).toBe("0");
    await userEvent.unhover(el);
    await expect.poll(() => before(el).opacity).toBe("0.68");
    el.querySelector<HTMLElement>(".title")!.focus();
    await expect.poll(() => before(el).opacity).toBe("0.3");
    el.querySelector<HTMLElement>(`.actions button[aria-label="Delete Family dinner"]`)!.focus();
    await expect.poll(() => before(el).opacity).toBe("0");
    cleanup?.();

    const done = await row(covered("t2", { title: "Done one", listId: "l1", status: TaskStatus.DONE }));
    expect(before(done).opacity).toBe("0.45");
    cleanup?.();

    const selected = await row(covered("t3", { title: "Selected", listId: "l1" }), { slot: "slot selected" });
    expect(before(selected).opacity).toBe("0.9");
  });

  it("on a touch screen (no hover) the photo is 30 %, as its actions are always shown", async () => {
    await row(covered("t1", { listId: "l1" }));
    const rule = mediaRules("(hover:none)").find((r) => r.selectorText.includes("cover") && r.selectorText.includes("::before"));
    expect(rule?.style.opacity).toBe("0.3");
  });

  it("a hostile photo URL or colour cannot end its declaration", async () => {
    const el = await row(covered("t1", { listId: "l1" }, { ref: '/x.jpg");background:red;--y:url("', color: "red;background:blue" }));
    expect(el.style.getPropertyValue("--y")).toBe("");
    expect(el.style.getPropertyValue("background")).toBe("");
    expect(el.style.getPropertyValue("--cover-color")).toBe("transparent");
    expect(getComputedStyle(el).backgroundColor).toBe("rgba(0, 0, 0, 0)");
  });
});

describe("a row without a cover", () => {
  it("is unchanged: no class, no custom properties, no ::before, no title margin", async () => {
    const el = await row(task("t1", { title: "Plain", listId: "l1" }));
    expect(el.classList.contains("cover")).toBe(false);
    expect(el.style.cssText).not.toContain("--cover");
    expect(before(el).content).toBe("none");
    expect(getComputedStyle(el).isolation).toBe("auto");
    expect(getComputedStyle(el.querySelector(".actions")!).marginLeft).toBe("0px");
  });

  it("a covered task's search result (two lines, `meta`) shows no cover (A30)", async () => {
    const el = await row(covered("t1", { title: "Result", listId: "l1" }), { meta: true });
    expect(el.classList.contains("cover")).toBe(false);
    expect(el.style.cssText).not.toContain("--cover");
    expect(before(el).content).toBe("none");
  });
});
