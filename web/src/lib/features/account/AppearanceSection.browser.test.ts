import { afterEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../../ui/tokens.css";
import { commandDefs, createCommands, createRegistry, type CommandContext } from "../../commands";
import { fakeContext, fakeEngine } from "../../../../test/commands-fixtures";
import { AppIcon, CursorSize, MascotLighting, SidebarCovers } from "../../core/pb/todopia/sync/v1/entities_pb";
import { settings } from "../../../../test/sync-fixtures";
import AppearanceSection from "./AppearanceSection.svelte";

// The Appearance section of the settings screen: the App icon tiles run `settings.appIcon` (app icons spec 2026-11-29);
// the Cursor size control runs `settings.cursorSize` (themes spec,
// Cursor size), shows the stored size and a remote change, and is disabled until the settings row arrives.

async function setup(
  withRow: boolean,
  cursorSize = CursorSize.UNSPECIFIED,
  choice = { theme: "", light: "", dark: "" },
  extra: Parameters<typeof settings>[2] = {},
) {
  const engine = fakeEngine({ reactive: true, settings: withRow ? [settings("s1", "u1", { cursorSize, ...extra })] : [] });
  const account = { account: { userId: "u1" } } as unknown as CommandContext["account"];
  const ctx = fakeContext(engine, { account });
  const commands = createCommands(ctx, createRegistry(commandDefs));
  const run = vi.spyOn(commands, "run");
  const screen = await render(AppearanceSection, {
    props: { commands, engine, userId: "u1", choice, systemDark: false, onpreview: () => {} },
  });
  return { engine, run, commands, screen };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("AppearanceSection", () => {
  it("every theme's tile shows its mascot's picture, with Mascot off too; one that fails goes away and leaves the dot", async () => {
    await setup(true, CursorSize.UNSPECIFIED, undefined, { mascotOff: true });
    const tiles = [...document.querySelectorAll<HTMLElement>("[data-theme-tile]")];
    expect(tiles.length).toBeGreaterThan(0);
    const picture = (tile: HTMLElement) => tile.querySelector<HTMLImageElement>(".swatch img")!;
    await expect.poll(() => tiles.filter((tile) => !picture(tile)?.naturalWidth).map((tile) => tile.dataset.themeTile)).toEqual([]);
    const swatch = tiles[0]!.querySelector(".swatch")!;
    expect(getComputedStyle(swatch).backgroundImage).toBe("none");
    picture(tiles[0]!).dispatchEvent(new Event("error"));
    await expect.poll(() => getComputedStyle(swatch).backgroundImage).not.toBe("none");
  });

  it("the Cursor control shows Medium by default and runs settings.cursorSize (including Off), not undoable", async () => {
    const s = await setup(true);
    await expect.element(s.screen.getByRole("radiogroup", { name: "Cursor" })).toBeVisible();
    const off = s.screen.getByRole("radio", { name: "Off" });
    const medium = s.screen.getByRole("radio", { name: "Medium" });
    const big = s.screen.getByRole("radio", { name: "Big" });
    await expect.element(medium).toBeChecked();
    await expect.poll(() => document.querySelector("[data-cursor-preview]")?.getAttribute("data-cursor-preview")).toBe("medium");
    await userEvent.click(big);
    expect(s.run).toHaveBeenCalledWith("settings.cursorSize", { size: "big" });
    expect(s.engine.settings.get("s1")!.cursorSize).toBe(CursorSize.BIG);
    await expect.element(big).toBeChecked();
    await expect.poll(() => document.querySelector("[data-cursor-preview]")?.getAttribute("data-cursor-preview")).toBe("big");
    await userEvent.click(off);
    expect(s.run).toHaveBeenCalledWith("settings.cursorSize", { size: "off" });
    expect(s.engine.settings.get("s1")!.cursorSize).toBe(CursorSize.OFF);
    await expect.element(off).toBeChecked();
    await expect.poll(() => document.querySelector("[data-cursor-preview]")?.getAttribute("data-cursor-preview")).toBe("off");
    expect(s.commands.canUndo).toBe(false);
  });

  it("the Show covers as control shows Photo by default and runs settings.sidebarCovers, not undoable (list covers spec §4.5)", async () => {
    const s = await setup(true);
    await expect.element(s.screen.getByRole("radiogroup", { name: "Show covers as" })).toBeVisible();
    const photo = s.screen.getByRole("radio", { name: "Photo" });
    const thumbnail = s.screen.getByRole("radio", { name: "Thumbnail" });
    await expect.element(photo).toBeChecked();
    await expect.poll(() => document.querySelector("[data-covers-preview]")?.getAttribute("data-covers-preview")).toBe("photo");
    await userEvent.click(thumbnail);
    expect(s.run).toHaveBeenCalledWith("settings.sidebarCovers", { covers: "thumbnail" });
    expect(s.engine.settings.get("s1")!.sidebarCovers).toBe(SidebarCovers.THUMBNAIL);
    await expect.element(thumbnail).toBeChecked();
    await expect.poll(() => document.querySelector("[data-covers-preview]")?.getAttribute("data-covers-preview")).toBe("thumbnail");
    expect(s.commands.canUndo).toBe(false);
  });

  it("the Mascot switches and the lighting control run their commands, not undoable (app mascot spec, Settings)", async () => {
    const s = await setup(true);
    const mascot = s.screen.getByRole("switch", { name: /^Mascot(?! sounds)/ });
    const sounds = s.screen.getByRole("switch", { name: /^Mascot sounds/ });
    const classic = s.screen.getByRole("radio", { name: "Classic" });
    await expect.element(mascot).toBeChecked();
    await expect.element(sounds).toBeChecked();
    await expect.element(s.screen.getByRole("radio", { name: "Soft" })).toBeChecked();
    await userEvent.click(sounds);
    expect(s.run).toHaveBeenCalledWith("settings.mascotSounds", { on: false });
    await userEvent.click(classic);
    expect(s.run).toHaveBeenCalledWith("settings.mascotLighting", { lighting: "classic" });
    expect(s.engine.settings.get("s1")!.mascotLighting).toBe(MascotLighting.CLASSIC);
    await userEvent.click(mascot);
    expect(s.run).toHaveBeenCalledWith("settings.mascot", { on: false });
    expect(s.commands.canUndo).toBe(false);
  });

  it("while the mascot is off its sounds and lighting are disabled", async () => {
    const s = await setup(true, CursorSize.UNSPECIFIED, undefined, { mascotOff: true });
    await expect.element(s.screen.getByRole("switch", { name: /^Mascot(?! sounds)/ })).not.toBeChecked();
    await expect.element(s.screen.getByRole("switch", { name: /^Mascot sounds/ })).toBeDisabled();
    await expect.element(s.screen.getByRole("radio", { name: "Soft" })).toBeDisabled();
  });

  it("the App icon tiles hide Standard on Light/Dark themes (identical to Minimal) and show it on custom themes", async () => {
    const d = await setup(true, CursorSize.UNSPECIFIED, { theme: "dark", light: "", dark: "" });
    await expect.element(d.screen.getByRole("radio", { name: "Minimal" })).toBeVisible();
    await expect.element(d.screen.getByRole("radio", { name: "Realistic" })).toBeVisible();
    await expect.element(d.screen.getByRole("radio", { name: "Standard" })).not.toBeInTheDocument();
    d.screen.unmount();
    const s = await setup(true, CursorSize.UNSPECIFIED, { theme: "paper", light: "", dark: "" });
    await expect.element(s.screen.getByRole("radiogroup", { name: "App icon" })).toBeVisible();
    const minimal = s.screen.getByRole("radio", { name: "Minimal" });
    const realistic = s.screen.getByRole("radio", { name: "Realistic" });
    const standard = s.screen.getByRole("radio", { name: "Standard" });
    await expect.element(minimal).toBeChecked();
    expect(minimal.element().querySelector("img")?.getAttribute("src")).toBe("/app-icons/plastic-paper-180.png");
    expect(realistic.element().querySelector("img")?.getAttribute("src")).toBe("/app-icons/real-paper-180.png");
    expect(standard.element().querySelector("img")?.getAttribute("src")).toBe("/app-icons/standard-180.png");
    await userEvent.click(realistic);
    expect(s.run).toHaveBeenCalledWith("settings.appIcon", { style: "realistic" });
    expect(s.engine.settings.get("s1")!.appIcon).toBe(AppIcon.REALISTIC);
    await expect.element(realistic).toBeChecked();
    expect(s.commands.canUndo).toBe(false);
  });

  it("the App icon tiles follow Match system's light pick", async () => {
    const s = await setup(true, CursorSize.UNSPECIFIED, { theme: "", light: "blossom", dark: "midnight" });
    expect(s.screen.getByRole("radio", { name: "Minimal" }).element().querySelector("img")?.getAttribute("src")).toBe("/app-icons/plastic-sakura-180.png");
  });

  it("follows a remote change", async () => {
    const s = await setup(true, CursorSize.SMALL);
    await expect.element(s.screen.getByRole("radio", { name: "Small" })).toBeChecked();
    s.engine.settings.set("s1", settings("s1", "u1", { cursorSize: CursorSize.BIG }));
    await expect.element(s.screen.getByRole("radio", { name: "Big" })).toBeChecked();
  });

  it("is disabled while the settings row has not arrived", async () => {
    const s = await setup(false);
    await expect.element(s.screen.getByRole("radio", { name: "Big" })).toBeDisabled();
    await expect.element(s.screen.getByRole("radio", { name: "Thumbnail" })).toBeDisabled();
    await expect.element(s.screen.getByRole("radio", { name: "Realistic" })).toBeDisabled();
  });
});
