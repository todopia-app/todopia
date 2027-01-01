import { beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../../lib/ui/tokens.css";
import "../app.css";
import type { Route } from "../../lib/commands";
import { commandDefs, createCommands, createRegistry } from "../../lib/commands";
import { LIFE_AREAS, pagePath } from "../../lib/life/pages";
import { fakeAccess, fakeContext, fakeEngine } from "../../../test/commands-fixtures";
import { settings } from "../../../test/sync-fixtures";
import NavBar from "./NavBar.svelte";
import NavRail from "./NavRail.svelte";
import { PLACES } from "./places";

// The menus of the pages (ADR 0097): the rail of a wide window and the bar of a phone.

const HOME: Route = { name: "home" };

function setup(o: { canEdit?: boolean } = {}) {
  const ctx = fakeContext(fakeEngine({ settings: [settings("s1", "u1")] }), { access: fakeAccess(o.canEdit === false ? { canEdit: false } : {}) });
  return { ui: ctx.ui, commands: createCommands(ctx, createRegistry(commandDefs), { apple: false }), onnear: vi.fn(), onwide: vi.fn() };
}
/** `click` with keys held, as a browser sends it; whether the page kept it for itself. */
function clicked(element: Element, held: MouseEventInit = {}) {
  let kept = false;
  // A link followed here would leave the test.
  addEventListener("click", (event) => ((kept = event.defaultPrevented), event.preventDefault()), { once: true });
  element.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...held }));
  return kept;
}

describe("NavRail", () => {
  beforeEach(() => page.viewport(1280, 900));
  const place = (name: string) => page.getByRole("link", { name, exact: true });
  const mount = async (props: { at?: Route; wide?: boolean } = {}, o?: Parameters<typeof setup>[0]) => {
    const s = setup(o);
    const screen = await render(NavRail, { props: { commands: s.commands, at: HOME, wide: false, inSettings: false, onwide: s.onwide, onnear: s.onnear, ...props } });
    return { ...s, screen };
  };

  it("leads to every page by a real address, folded with its names for a screen reader and a pointer", async () => {
    await mount();
    for (const { page: id, label } of PLACES) {
      await expect.element(place(label)).toHaveAttribute("href", id === "calendar" ? "/app/calendar" : pagePath(id));
      await expect.element(place(label)).toHaveAttribute("title", label);
    }
  });

  it("marks the place on screen, and only that one", async () => {
    const { screen } = await mount();
    const current = () => [...document.querySelectorAll('nav [aria-current="page"]')].map((element) => element.getAttribute("href"));
    expect(current()).toEqual(["/app/calendar"]);
    await screen.rerender({ at: { name: "page", page: "money" } });
    expect(current()).toEqual(["/app/money"]);
    await screen.rerender({ at: { name: "page", page: "trophies" } });
    expect(current()).toEqual(["/app/trophies"]);
  });

  it("a plain click stays in the app; one for a new tab is the browser's", async () => {
    const { ui } = await mount();
    const journal = place("Journal").element();
    expect(clicked(journal)).toBe(true);
    expect(ui.navigate).toHaveBeenCalledExactlyOnceWith({ name: "page", page: "journal" });
    for (const held of [{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }]) expect(clicked(journal, held), JSON.stringify(held)).toBe(false);
    expect(ui.navigate).toHaveBeenCalledOnce();
  });

  it("prepares a page when the pointer or the focus reaches its place, never the calendar", async () => {
    const { onnear } = await mount();
    await place("Books").hover();
    expect(onnear).toHaveBeenLastCalledWith("library");
    place("Money").element().focus();
    expect(onnear).toHaveBeenLastCalledWith("money");
    onnear.mockClear();
    place("Calendar").element().focus();
    await place("Calendar").hover();
    expect(onnear).not.toHaveBeenCalledWith("calendar");
  });

  it("unfolds by its button, and says how it stands", async () => {
    const { onwide, screen } = await mount();
    const unfold = page.getByRole("button", { name: "Unfold the menu" });
    await expect.element(unfold).toHaveAttribute("aria-expanded", "false");
    await unfold.click();
    expect(onwide).toHaveBeenLastCalledWith(true);
    await screen.rerender({ wide: true });
    await page.getByRole("button", { name: "Fold the menu" }).click();
    expect(onwide).toHaveBeenLastCalledWith(false);
    await expect.element(place("Journal")).not.toHaveAttribute("title");
  });

  it("opens the life areas, unfolding itself for them", async () => {
    const { onwide, ui, screen } = await mount();
    const areas = page.getByRole("button", { name: "Life areas" });
    const links = () => document.querySelectorAll('a[href^="/app/area/"]').length;
    await areas.click();
    expect(onwide).toHaveBeenCalledWith(true);
    await screen.rerender({ wide: true });
    await expect.poll(links).toBe(LIFE_AREAS.length);
    await place("Mind").click();
    expect(ui.navigate).toHaveBeenLastCalledWith({ name: "page", page: "area", area: "mind" });
    await screen.rerender({ at: { name: "page", page: "area", area: "mind" } });
    await expect.element(place("Mind")).toHaveAttribute("aria-current", "page");
    await areas.click();
    await expect.poll(links).toBe(0);
  });

  it("has the settings at its foot, and the way back while they are open", async () => {
    const { ui, screen } = await mount();
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    expect(ui.navigate).toHaveBeenLastCalledWith({ name: "settings" });
    await screen.rerender({ inSettings: true });
    await expect.element(page.getByRole("button", { name: "Back to planner" })).toBeVisible();
  });

  it("jots something down", async () => {
    const { ui } = await mount();
    await page.getByRole("button", { name: "Jot it down" }).click();
    expect(ui.showOverlay).toHaveBeenCalledExactlyOnceWith("jot");
  });

  it("offers no plus without access; its places stay open", async () => {
    const { ui } = await mount({}, { canEdit: false });
    await expect.element(page.getByRole("button", { name: "Jot it down" })).toBeDisabled();
    await place("Journal").click();
    expect(ui.navigate).toHaveBeenCalledWith({ name: "page", page: "journal" });
  });
});

describe("NavBar", () => {
  beforeEach(() => page.viewport(375, 740));
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const mount = async (at: Route = HOME, o?: Parameters<typeof setup>[0]) => {
    const s = setup(o);
    const screen = await render(NavBar, { props: { commands: s.commands, at, onnear: s.onnear } });
    return { ...s, screen };
  };

  it("has three places, the plus and the rest", async () => {
    const { ui } = await mount();
    expect(page.getByRole("navigation").getByRole("button").elements().map((element) => element.getAttribute("aria-label"))).toEqual(["Today", "Calendar", "Jot it down", "Journal", "More pages"]);
    await expect.element(button("Calendar")).toHaveAttribute("aria-current", "page");
    await button("Today").click();
    expect(ui.navigate).toHaveBeenLastCalledWith({ name: "page", page: "today" });
    await button("Jot it down").click();
    expect(ui.showOverlay).toHaveBeenCalledWith("jot");
  });

  it("every other page and the life areas are under More, which closes behind a choice", async () => {
    const { ui, onnear } = await mount();
    await button("More pages").click();
    const dialog = page.getByRole("dialog", { name: "Pages" });
    const rows = () => dialog.getByRole("button").elements().map((element) => element.textContent?.trim());
    expect(rows()).toEqual(expect.arrayContaining(["Goals", "Books", "Money", "Pinboard", "Notes", "Weekly check-in", "Keepsakes", "Body", "Play"]));
    await dialog.getByRole("button", { name: "Books" }).click();
    expect(onnear).toHaveBeenCalledWith("library");
    expect(ui.navigate).toHaveBeenLastCalledWith({ name: "page", page: "library" });
    await expect.element(dialog).not.toBeInTheDocument();
    await button("More pages").click();
    await dialog.getByRole("button", { name: "Mind" }).click();
    expect(ui.navigate).toHaveBeenLastCalledWith({ name: "page", page: "area", area: "mind" });
  });

  it("More says that the page on screen is one of its own", async () => {
    const { screen } = await mount();
    const more = () => button("More pages").element().classList.contains("on");
    expect(more()).toBe(false);
    for (const at of [{ name: "page", page: "money" }, { name: "page", page: "trophies" }, { name: "page", page: "area", area: "body" }] as const) {
      await screen.rerender({ at });
      expect(more(), at.page).toBe(true);
    }
    await button("More pages").click();
    await expect.element(page.getByRole("dialog").getByRole("button", { name: "Body" })).toHaveAttribute("aria-current", "page");
    await userEvent.keyboard("{Escape}");
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  });

  it("offers no plus without access", async () => {
    await mount(HOME, { canEdit: false });
    await expect.element(button("Jot it down")).toBeDisabled();
  });
});
