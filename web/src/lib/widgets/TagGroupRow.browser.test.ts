import { afterEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../ui/tokens.css";
import { commandDefs, createCommands, createRegistry } from "../commands";
import { fakeContext, fakeEngine } from "../../../test/commands-fixtures";
import { tag } from "../../../test/sync-fixtures";
import TagGroupRow from "./TagGroupRow.svelte";

// The Tag-mode group header (spec M2c §6.6, ruling R6).

async function setup(withTag: boolean) {
  const home = tag("g1", { name: "home", color: "green" });
  const engine = fakeEngine({ reactive: true, tags: [home] });
  const commands = createCommands(fakeContext(engine), createRegistry(commandDefs));
  const run = vi.spyOn(commands, "run");
  const screen = await render(TagGroupRow, { props: { tag: withTag ? home : null, collapsed: false, openCount: 2, commands } });
  return { engine, run, screen };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("TagGroupRow", () => {
  it("renames inline from a click on the name", async () => {
    const s = await setup(true);
    await userEvent.click(s.screen.getByRole("button", { name: "home" }));
    const input = s.screen.getByRole("textbox", { name: "Tag name" });
    await userEvent.fill(input, "house");
    await userEvent.keyboard("{Enter}");
    expect(s.run).toHaveBeenCalledWith("tag.rename", { id: "g1", name: "house" });
    expect(s.engine.tags.get("g1")!.name).toBe("house");
  });

  it("collapses through the chevron with the tag's group key", async () => {
    const s = await setup(true);
    await userEvent.click(s.screen.getByRole("button", { name: "Collapse home" }));
    expect(s.run).toHaveBeenCalledWith("sidebar.toggleCollapsed", { key: "t:g1" });
  });

  it("has a menu of rename, the line of colours, the current one checked, and delete last", async () => {
    const s = await setup(true);
    (s.screen.getByRole("button", { name: "home" }).element() as HTMLElement).focus();
    await userEvent.keyboard("{Shift>}{F10}{/Shift}");
    await expect.element(s.screen.getByRole("menuitem", { name: "Rename tag" })).toBeVisible();
    await expect.element(s.screen.getByRole("menuitem", { name: "Delete tag" })).toBeVisible();
    await expect.element(s.screen.getByRole("menuitemradio", { name: "Green" })).toHaveAttribute("aria-checked", "true");
    expect(document.querySelector('[role="menu"]')!.lastElementChild!.textContent).toContain("Delete tag");
    await userEvent.click(s.screen.getByRole("menuitemradio", { name: "Purple" }));
    expect(s.run).toHaveBeenCalledWith("tag.setColor", { id: "g1", color: "purple" });
  });

  it("“No tags” has no rename and no menu; a click on its name collapses it", async () => {
    const s = await setup(false);
    await userEvent.click(s.screen.getByRole("button", { name: "No tags" }));
    expect(s.run).toHaveBeenCalledWith("sidebar.toggleCollapsed", { key: "t:none" });
    await userEvent.keyboard("{Shift>}{F10}{/Shift}");
    expect(s.screen.container.querySelector('[role="menu"]')).toBeNull();
    expect(s.screen.container.querySelector("input")).toBeNull();
  });
});
