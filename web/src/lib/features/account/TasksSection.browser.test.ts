import { afterEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../../ui/tokens.css";
import { commandDefs, createCommands, createRegistry, type CommandContext } from "../../commands";
import { fakeContext, fakeEngine } from "../../../../test/commands-fixtures";
import { CompletionSound } from "../../core/pb/todopia/sync/v1/entities_pb";
import { settings } from "../../../../test/sync-fixtures";
import TasksSection from "./TasksSection.svelte";

// The Tasks section of the settings screen: the Title case switch runs `settings.titleCase`, the
// Completion sound control `settings.completionSound`, Celebrations `settings.celebrations`, and the lists' completed
// (synced) and scheduled (this device's view) tasks their toggles (settings polish 2026-11-21).

async function setup(withRow: boolean, titleCase = false, completionSound = CompletionSound.BUBBLE) {
  const engine = fakeEngine({ reactive: true, settings: withRow ? [settings("s1", "u1", { titleCase, completionSound })] : [] });
  const account = { account: { userId: "u1" } } as unknown as CommandContext["account"];
  const ctx = fakeContext(engine, { account });
  const commands = createCommands(ctx, createRegistry(commandDefs));
  const run = vi.spyOn(commands, "run");
  const screen = await render(TasksSection, { props: { commands, engine, userId: "u1", view: ctx.view } });
  return { engine, run, commands, screen, ctx };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("TasksSection", () => {
  it("the Title case switch runs settings.titleCase both ways and is not undoable", async () => {
    const s = await setup(true);
    const toggle = s.screen.getByRole("switch", { name: /Title case/ });
    await expect.element(toggle).not.toBeChecked();
    await userEvent.click(toggle);
    expect(s.run).toHaveBeenCalledWith("settings.titleCase", { on: true });
    expect(s.engine.settings.get("s1")!.titleCase).toBe(true);
    await expect.element(toggle).toBeChecked();
    await userEvent.click(toggle);
    expect(s.run).toHaveBeenLastCalledWith("settings.titleCase", { on: false });
    expect(s.engine.settings.get("s1")!.titleCase).toBe(false);
    await expect.element(toggle).not.toBeChecked();
    expect(s.commands.canUndo).toBe(false);
  });

  it("shows the stored value, and a remote change", async () => {
    const s = await setup(true, true);
    const toggle = s.screen.getByRole("switch", { name: /Title case/ });
    await expect.element(toggle).toBeChecked();
    s.engine.settings.set("s1", settings("s1", "u1", { titleCase: false }));
    await expect.element(toggle).not.toBeChecked();
  });

  it("is disabled while the settings row has not arrived", async () => {
    const s = await setup(false);
    await expect.element(s.screen.getByRole("switch", { name: /Title case/ })).toBeDisabled();
  });

  it("the Completion sound control shows the stored sound and runs settings.completionSound", async () => {
    const s = await setup(true);
    const group = s.screen.getByRole("radiogroup", { name: "Completion sound" });
    await expect.element(group).toBeVisible();
    const bubble = s.screen.getByRole("radio", { name: "Bubble" });
    const glass = s.screen.getByRole("radio", { name: "Glass" });
    const off = s.screen.getByRole("radio", { name: "Off" });
    await expect.element(bubble).toBeChecked();
    await userEvent.click(glass);
    expect(s.run).toHaveBeenCalledWith("settings.completionSound", { sound: "glass" });
    expect(s.engine.settings.get("s1")!.completionSound).toBe(CompletionSound.GLASS);
    expect(s.ctx.ui.previewSound).toHaveBeenCalledWith("glass");
    await expect.element(glass).toBeChecked();
    await userEvent.click(off);
    expect(s.engine.settings.get("s1")!.completionSound).toBe(CompletionSound.OFF);
    await expect.element(off).toBeChecked();
    expect(s.commands.canUndo).toBe(false);
  });

  it("the Completion sound follows a remote change", async () => {
    const s = await setup(true, false, CompletionSound.OFF);
    await expect.element(s.screen.getByRole("radio", { name: "Off" })).toBeChecked();
    s.engine.settings.set("s1", settings("s1", "u1", { completionSound: CompletionSound.GLASS }));
    await expect.element(s.screen.getByRole("radio", { name: "Glass" })).toBeChecked();
  });

  it("the Tab navigation switch, on by default, runs settings.tabNavigation", async () => {
    const s = await setup(true);
    const toggle = s.screen.getByRole("switch", { name: /Tab navigation/ });
    await expect.element(toggle).toBeChecked();
    await userEvent.click(toggle);
    expect(s.run).toHaveBeenCalledWith("settings.tabNavigation", { on: false });
    expect(s.engine.settings.get("s1")!.tabNavigationOff).toBe(true);
    await expect.element(toggle).not.toBeChecked();
  });

  it("Celebrations runs settings.celebrations; Show completed tasks runs sidebar.toggleCompleted", async () => {
    const s = await setup(true);
    const celebrations = s.screen.getByRole("switch", { name: /Celebrations/ });
    await expect.element(celebrations).toBeChecked();
    await userEvent.click(celebrations);
    expect(s.run).toHaveBeenCalledWith("settings.celebrations", { on: false });
    expect(s.engine.settings.get("s1")!.celebrationsOff).toBe(true);
    await expect.element(celebrations).not.toBeChecked();

    const completed = s.screen.getByRole("switch", { name: /Completed tasks/ });
    await expect.element(completed).toBeChecked(); // the fixture row stores hide_completed = false
    await userEvent.click(completed);
    expect(s.run).toHaveBeenCalledWith("sidebar.toggleCompleted");
    expect(s.engine.settings.get("s1")!.hideCompleted).toBe(true);
    await expect.element(completed).not.toBeChecked();
  });

  it("Completed subtasks is on by default and runs sidebar.toggleCompletedSubtasks (owner 2026-11-24)", async () => {
    const s = await setup(true);
    const subtasks = s.screen.getByRole("switch", { name: /^Completed subtasks/ });
    await expect.element(subtasks).toBeChecked();
    await userEvent.click(subtasks);
    expect(s.run).toHaveBeenCalledWith("sidebar.toggleCompletedSubtasks");
    expect(s.engine.settings.get("s1")!.hideCompletedSubtasks).toBe(true);
    await expect.element(subtasks).not.toBeChecked();
  });

  it("Show notes runs sidebar.toggleNotes", async () => {
    const s = await setup(true);
    const notes = s.screen.getByRole("switch", { name: /^Notes/ });
    await expect.element(notes).toBeChecked();
    await userEvent.click(notes);
    expect(s.run).toHaveBeenCalledWith("sidebar.toggleNotes");
    expect(s.engine.settings.get("s1")!.hideNotes).toBe(true);
    await expect.element(notes).not.toBeChecked();
  });

  it("Show scheduled tasks reads this device's view and runs sidebar.toggleScheduled", async () => {
    const s = await setup(true);
    const scheduled = s.screen.getByRole("switch", { name: /Scheduled tasks/ });
    await expect.element(scheduled).not.toBeChecked(); // hidden by default
    await userEvent.click(scheduled);
    expect(s.run).toHaveBeenCalledWith("sidebar.toggleScheduled");
    expect(s.ctx.view.hideScheduled).toBe(false);
  });

  it("the Completion sound control is disabled while the settings row has not arrived", async () => {
    const s = await setup(false);
    await expect.element(s.screen.getByRole("radio", { name: "Glass" })).toBeDisabled();
  });
});
