import { afterEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../ui/tokens.css";
import { ListKind } from "../core/pb/todopia/sync/v1/entities_pb";
import { commandDefs, createCommands, createRegistry, type Commands } from "../commands";
import { fakeContext, fakeEngine } from "../../../test/commands-fixtures";
import { cover, list } from "../../../test/sync-fixtures";
import ListRow from "./ListRow.svelte";

// A list's cover on its sidebar row (list covers spec §3.2, §4.6): the sidebar's `data-sidebar-covers` picks the
// look in CSS. Photo (the default): the task row's photo as the row's `::before`, the name and the count on the
// sidebar's halo, gone while the row is hovered. Thumbnail: a small capsule of the photo after the name, before the
// count and the trailing actions, in place on hover and focus (`+` takes the count's place); no `::before` photo. The row's `⋯` menu sets, changes and removes the cover, on the
// Inbox too. The photo is a local path (no test reaches Unsplash).

let cleanup: (() => void) | undefined;
afterEach(() => {
  cleanup?.();
  cleanup = undefined;
  vi.restoreAllMocks();
});

async function setup(o: { covered?: boolean; inbox?: boolean; covers?: "photo" | "thumbnail"; openCount?: number } = {}) {
  const over = o.covered ? { cover: cover() } : {};
  const row = o.inbox ? list("inbox", { kind: ListKind.INBOX, name: "Inbox", ...over }) : list("w", { name: "Work", ...over });
  const engine = fakeEngine({ reactive: true, lists: [row] });
  const commands = createCommands(fakeContext(engine), createRegistry(commandDefs));
  const target = document.createElement("div");
  target.style.cssText = "width:300px";
  if (o.covers) target.dataset.sidebarCovers = o.covers;
  document.body.append(target);
  const screen = await render(ListRow, { target, props: { list: row, depth: 0, collapsed: false, openCount: o.openCount ?? 3, inbox: o.inbox === true, commands } });
  cleanup = () => {
    screen.unmount();
    target.remove();
  };
  return { el: screen.container.querySelector<HTMLElement>(".row")!, commands, name: row.name };
}

const before = (el: HTMLElement) => getComputedStyle(el, "::before");
const thumb = (el: HTMLElement) => el.querySelector<HTMLElement>(".cover-thumb");
const shown = (el: HTMLElement | null) => el !== null && getComputedStyle(el).display !== "none";
const menuItems = () => [...document.querySelectorAll('[role="menuitem"] .label, [role="menuitemradio"] .label')].map((el) => el.textContent?.trim() ?? "");

async function openMenu(el: HTMLElement) {
  el.querySelector<HTMLElement>("[data-list-name]")!.focus();
  await userEvent.keyboard("{Shift>}{F10}{/Shift}");
  await expect.poll(() => menuItems().length).toBeGreaterThan(0);
  return menuItems();
}

describe("a list row's cover, Photo (the default)", () => {
  it("is `.cover` with the cover's custom properties, the photo as `::before`, the name and the count on the halo; no thumbnail shows", async () => {
    const { el } = await setup({ covered: true });
    expect(el.classList.contains("cover")).toBe(true);
    expect(el.style.getPropertyValue("--cover-img")).toContain("/fixtures/cover.jpg");
    expect(el.style.getPropertyValue("--hue-ink")).not.toBe(""); // the row's own style stays
    expect(before(el).content).not.toBe("none");
    expect(before(el).backgroundImage).toContain("/fixtures/cover.jpg");
    expect(getComputedStyle(el.querySelector(".name")!).textShadow).not.toBe("none");
    expect(getComputedStyle(el.querySelector(".count")!).textShadow).not.toBe("none");
    expect(shown(thumb(el))).toBe(false);
  });

  it("an empty covered list reserves no room for the count (the slot is the Thumbnail look's)", async () => {
    const { el } = await setup({ covered: true, openCount: 0 });
    expect(shown(el.querySelector(".count-slot"))).toBe(false);
  });

  it("the photo is gone while the row is hovered", async () => {
    const { el } = await setup({ covered: true });
    expect(before(el).opacity).toBe("1");
    await userEvent.hover(el);
    await expect.poll(() => before(el).opacity).toBe("0");
  });
});

describe("a list row's cover, Thumbnail", () => {
  it("shows the capsule of the photo after the name, before the count and the trailing actions, and no `::before` photo", async () => {
    const { el } = await setup({ covered: true, covers: "thumbnail" });
    const t = thumb(el)!;
    expect(shown(t)).toBe(true);
    expect(t.getAttribute("aria-hidden")).toBe("true");
    expect(getComputedStyle(t).backgroundImage).toContain("/fixtures/cover.jpg");
    expect(before(el).content).toBe("none");
    expect(el.querySelector(".name")!.getBoundingClientRect().right).toBeLessThanOrEqual(t.getBoundingClientRect().left);
    expect(el.querySelector(".count")!.getBoundingClientRect().left).toBeGreaterThanOrEqual(t.getBoundingClientRect().right);
    expect(t.compareDocumentPosition(el.querySelector(".add")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(t.compareDocumentPosition(el.querySelector(".more")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it.each([3, 0])("keeps the capsule in place while the row is hovered or has keyboard focus (`+` takes the count's place; %i open)", async (openCount) => {
    const { el } = await setup({ covered: true, covers: "thumbnail", openCount });
    expect(el.querySelector(".count") === null).toBe(openCount === 0);
    const t = thumb(el)!;
    const left = t.getBoundingClientRect().left;
    await userEvent.hover(el);
    await expect.poll(() => getComputedStyle(el.querySelector(".add")!).display).not.toBe("none");
    expect(shown(t)).toBe(true);
    expect(Math.abs(t.getBoundingClientRect().left - left)).toBeLessThanOrEqual(0.5);
    await userEvent.unhover(el);
    await expect.poll(() => getComputedStyle(el.querySelector(".add")!).display).toBe("none");
    el.querySelector<HTMLElement>("[data-list-name]")!.focus();
    await expect.poll(() => getComputedStyle(el.querySelector(".add")!).display).not.toBe("none");
    expect(Math.abs(t.getBoundingClientRect().left - left)).toBeLessThanOrEqual(0.5);
  });
});

describe("a list row without a cover", () => {
  it("has neither look, in either mode", async () => {
    for (const covers of ["photo", "thumbnail"] as const) {
      const { el } = await setup({ covers, openCount: 0 });
      expect(el.classList.contains("cover")).toBe(false);
      expect(el.querySelector(".count-slot")).toBeNull();
      expect(el.style.cssText).not.toContain("--cover");
      expect(before(el).content).toBe("none");
      expect(shown(thumb(el))).toBe(false);
      cleanup?.();
    }
  });
});

describe("a list row's menu and its cover", () => {
  const titleOf = (c: Commands, id: "list.pickParent" | "list.delete", listId: string) => c.title(id, { id: listId });

  it("offers Set cover… without a cover, between Move to… and Delete", async () => {
    const { el, commands } = await setup();
    const items = await openMenu(el);
    expect(items).toContain("Set cover…");
    expect(items).not.toContain("Remove cover");
    expect(items.indexOf("Set cover…")).toBeGreaterThan(items.indexOf(titleOf(commands, "list.pickParent", "w")));
    expect(items.indexOf("Set cover…")).toBeLessThan(items.indexOf(titleOf(commands, "list.delete", "w")));
  });

  it("offers Change cover… and Remove cover with one", async () => {
    const { el } = await setup({ covered: true });
    const items = await openMenu(el);
    expect(items.indexOf("Remove cover")).toBe(items.indexOf("Change cover…") + 1);
  });

  it("offers them on the Inbox too", async () => {
    const { el } = await setup({ inbox: true });
    expect(await openMenu(el)).toContain("Set cover…");
    cleanup?.();
    const covered = await setup({ inbox: true, covered: true });
    const items = await openMenu(covered.el);
    expect(items).toContain("Change cover…");
    expect(items).toContain("Remove cover");
  });
});
