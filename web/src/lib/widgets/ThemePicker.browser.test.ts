import { describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../ui/tokens.css";
import { commandDefs, createCommands, createRegistry } from "../commands";
import type { ThemeChoice } from "../ui";
import { fakeContext, fakeEngine } from "../../../test/commands-fixtures";
import ThemePicker from "./ThemePicker.svelte";

// The theme picker (themes spec, The theme window): try-on by hover and focus, choosing through the commands,
// the marks of each mode and the roving arrows.

const none: ThemeChoice = { theme: "", light: "", dark: "" };

async function setup(choice: ThemeChoice = none, systemDark = false) {
  const commands = createCommands(fakeContext(fakeEngine({ reactive: true })), createRegistry(commandDefs));
  const run = vi.spyOn(commands, "run").mockReturnValue("ran");
  const onpreview = vi.fn<(id: string | null) => void>();
  const screen = await render(ThemePicker, { props: { commands, choice, systemDark, onpreview } });
  const tile = (title: string) => screen.getByRole("button", { name: title, exact: true });
  return { run, onpreview, screen, tile };
}

describe("ThemePicker", () => {
  it("hovering a tile tries its theme on; leaving the grid ends the try-on", async () => {
    const { onpreview, tile } = await setup();
    await tile("Dark").hover();
    expect(onpreview).toHaveBeenLastCalledWith("dark");
    // Leave to an element outside the grid: `unhover` moves to the page's centre, which lands on another
    // tile as the catalog grows (a design change, not this test's subject).
    const outside = document.body.appendChild(Object.assign(document.createElement("div"), { textContent: "outside" }));
    outside.style.cssText = "position: fixed; right: 0; bottom: 0; width: 24px; height: 24px; z-index: 9999";
    await userEvent.hover(outside);
    await expect.poll(() => onpreview.mock.lastCall?.[0]).toBeNull();
    outside.remove();
  });

  it("Enter on a tile in Single theme runs settings.theme with its id", async () => {
    const { run, tile } = await setup({ ...none, theme: "light" });
    (tile("Dark").element() as HTMLElement).focus();
    await userEvent.keyboard("{Enter}");
    expect(run).toHaveBeenCalledWith("settings.theme", { id: "dark" });
  });

  it("defaults to Single theme when untouched; switching to Match system lets each tile set its scheme's pick", async () => {
    const { run, screen, tile } = await setup();
    await expect.element(screen.getByRole("radio", { name: "Single theme" })).toBeChecked();
    await tile("Dark").click();
    expect(run).toHaveBeenCalledWith("settings.theme", { id: "dark" });
    await screen.getByRole("radio", { name: "Match system" }).click();
    await tile("Dark").click();
    expect(run).toHaveBeenCalledWith("settings.themeDark", { id: "dark" });
    await tile("Light").click();
    expect(run).toHaveBeenCalledWith("settings.themeLight", { id: "light" });
  });

  it("marks the Single theme alone, and one pick per group in Match system", async () => {
    const single = await setup({ ...none, theme: "dark" });
    await expect.element(single.tile("Dark")).toHaveAttribute("aria-pressed", "true");
    await expect.element(single.tile("Light")).toHaveAttribute("aria-pressed", "false");
    single.screen.unmount();
    const system = await setup({ theme: "", light: "light", dark: "dark" });
    await expect.element(system.tile("Dark")).toHaveAttribute("aria-pressed", "true");
    await expect.element(system.tile("Light")).toHaveAttribute("aria-pressed", "true");
  });

  it("switching to Single theme keeps the theme on screen; back to Match system keeps the picks", async () => {
    const { run, screen } = await setup({ theme: "", light: "paper", dark: "dark" }, true);
    await screen.getByRole("radio", { name: "Single theme" }).click();
    expect(run).toHaveBeenCalledWith("settings.theme", { id: "dark" });
    screen.unmount();
    const single = await setup({ ...none, theme: "light" });
    await single.screen.getByRole("radio", { name: "Match system" }).click();
    expect(single.run).toHaveBeenCalledWith("settings.themeMatchSystem");
  });

  it("the tab stop is the theme on screen; arrow keys move focus and try each theme on", async () => {
    const { onpreview, tile } = await setup(none, true);
    await expect.element(tile("Dark")).toHaveAttribute("tabindex", "0");
    await expect.element(tile("Light")).toHaveAttribute("tabindex", "-1");
    // The arrows walk the tiles in the window's order (Dark, then Light), whatever the catalog holds.
    const order = [...document.querySelectorAll<HTMLElement>("[data-theme-tile]")];
    const dark = tile("Dark").element() as HTMLElement;
    const before = order[(order.indexOf(dark) - 1 + order.length) % order.length]!;
    dark.focus();
    await userEvent.keyboard("{ArrowLeft}");
    expect(document.activeElement).toBe(before);
    expect(onpreview).toHaveBeenLastCalledWith(before.dataset.themeTile);
    await userEvent.keyboard("{ArrowRight}");
    expect(document.activeElement).toBe(dark);
  });

  it("in Match system a pick for the scheme not on screen says when it turns on; Turn on now makes it the Single theme", async () => {
    const { run, screen, tile } = await setup({ theme: "", light: "light", dark: "dark" }, true);
    await tile("Light").click();
    expect(run).toHaveBeenCalledWith("settings.themeLight", { id: "light" });
    const note = screen.getByRole("status");
    await expect.element(note.getByText("Light turns on when your system switches to light mode.")).toBeVisible();
    await note.getByRole("button", { name: "Turn on now" }).click();
    expect(run).toHaveBeenLastCalledWith("settings.theme", { id: "light" });
    await expect.element(screen.getByRole("status")).not.toBeInTheDocument();
  });

  it("a pick for the scheme on screen, or in Single theme, shows no note", async () => {
    const system = await setup({ theme: "", light: "light", dark: "dark" }, true);
    await system.tile("Dark").click();
    await expect.element(system.screen.getByRole("status")).not.toBeInTheDocument();
    system.screen.unmount();
    const single = await setup({ ...none, theme: "dark" }, true);
    await single.tile("Light").click();
    await expect.element(single.screen.getByRole("status")).not.toBeInTheDocument();
  });

  it("unmount ends a try-on", async () => {
    const { onpreview, screen, tile } = await setup();
    await tile("Dark").hover();
    screen.unmount();
    expect(onpreview).toHaveBeenLastCalledWith(null);
  });
});
