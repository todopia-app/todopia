import { describe, expect, it, vi } from "vitest";
import { loadedGoalStep } from "../lib/commands/goal-chunk";
import { loadAuth, loadedAuth } from "./auth-chunk";
import { loadedGoals, loadGoals } from "./goal-chunk";
import { loadCoverPicker, loadedCoverPicker } from "./cover-picker-chunk";
import { createLazyChunk } from "./editor-chunk";
import { loadedListPicker, loadListPicker } from "./list-picker-chunk";
import { loadedPalette, loadPalette } from "./palette-chunk";
import { loadedSelectionBar, loadSelectionBar } from "./selection-bar-chunk";
import { loadedMotto, loadMotto } from "./motto-chunk";
import { loadedSettings, loadSettings } from "./settings-chunk";
import { loadedTaskEditor, loadTaskEditor } from "./task-editor-chunk";
import { loadedTrash, loadTrash } from "./trash-chunk";

// The lazy chunks of the shell (palette M4c R14, settings, auth and trash M5a R1, the task editor and the list picker M5b R1, the cover picker task cover A29) share one loader:
// memoised, retried after a failed import, and `loaded()` answers the module synchronously once it
// has arrived.

const mod = { Palette: {}, ShortcutSheet: {} } as never;

describe("createLazyChunk", () => {
  it("is not loaded until the loader has resolved, then answers the module", async () => {
    const chunk = createLazyChunk(() => Promise.resolve(mod));
    expect(chunk.loaded()).toBeUndefined();
    const p = chunk.load();
    expect(chunk.loaded()).toBeUndefined();
    expect(await p).toBe(mod);
    expect(chunk.loaded()).toBe(mod);
  });

  it("imports once", async () => {
    const importer = vi.fn(() => Promise.resolve(mod));
    const chunk = createLazyChunk(importer);
    const first = chunk.load();
    expect(chunk.load()).toBe(first);
    await first;
    expect(await chunk.load()).toBe(mod);
    expect(importer).toHaveBeenCalledTimes(1);
  });

  it("retries after a failure and stays unloaded meanwhile", async () => {
    const importer = vi.fn<() => Promise<never>>().mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(mod);
    const chunk = createLazyChunk(importer);
    await expect(chunk.load()).rejects.toThrow("offline");
    expect(chunk.loaded()).toBeUndefined();
    expect(await chunk.load()).toBe(mod);
    expect(chunk.loaded()).toBe(mod);
    expect(importer).toHaveBeenCalledTimes(2);
  });
});

describe("the chunk loaders", () => {
  it("the settings screen: unloaded, then the module, memoised", async () => {
    expect(loadedSettings()).toBeUndefined();
    const m = await loadSettings();
    expect(m.SettingsScreen).toBeDefined();
    expect(loadedSettings()).toBe(m);
    expect(await loadSettings()).toBe(m);
  });

  it("the sign-in screens: unloaded, then the module, memoised", async () => {
    expect(loadedAuth()).toBeUndefined();
    const m = await loadAuth();
    expect(m.AuthScreens).toBeDefined();
    expect(loadedAuth()).toBe(m);
    expect(await loadAuth()).toBe(m);
  });

  it("the trash panel: unloaded, then the module, memoised", async () => {
    expect(loadedTrash()).toBeUndefined();
    const m = await loadTrash();
    expect(m.Trash).toBeDefined();
    expect(loadedTrash()).toBe(m);
    expect(await loadTrash()).toBe(m);
  });

  it("the goal page: unloaded, then the module with the goal commands' step, memoised", async () => {
    expect(loadedGoals()).toBeUndefined();
    const m = await loadGoals();
    expect(m.GoalHost).toBeDefined();
    expect(m.GoalPage).toBeDefined();
    expect(loadedGoalStep()).toBeDefined();
    expect(loadedGoals()).toBe(m);
    expect(await loadGoals()).toBe(m);
  });

  it("the palette: unloaded, then the module", async () => {
    expect(loadedPalette()).toBeUndefined();
    const m = await loadPalette();
    expect(m.Palette).toBeDefined();
    expect(loadedPalette()).toBe(m);
  });

  it("the task editor: unloaded, then the module, memoised", async () => {
    expect(loadedTaskEditor()).toBeUndefined();
    const m = await loadTaskEditor();
    expect(m.TaskEditor).toBeDefined();
    expect(loadedTaskEditor()).toBe(m);
    expect(await loadTaskEditor()).toBe(m);
  });

  it("the list picker: unloaded, then the module, memoised", async () => {
    expect(loadedListPicker()).toBeUndefined();
    const m = await loadListPicker();
    expect(m.ListPicker).toBeDefined();
    expect(loadedListPicker()).toBe(m);
    expect(await loadListPicker()).toBe(m);
  });

  it("the cover picker: unloaded, then the module with the picker and the strip controls, memoised", async () => {
    expect(loadedCoverPicker()).toBeUndefined();
    const m = await loadCoverPicker();
    expect(m.CoverPicker).toBeDefined();
    expect(m.EditorCover).toBeDefined();
    expect(loadedCoverPicker()).toBe(m);
    expect(await loadCoverPicker()).toBe(m);
  });

  it("the selection bar: unloaded, then the module, memoised", async () => {
    expect(loadedSelectionBar()).toBeUndefined();
    const m = await loadSelectionBar();
    expect(m.default).toBeDefined();
    expect(loadedSelectionBar()).toBe(m);
    expect(await loadSelectionBar()).toBe(m);
  });

  it("the motto line: unloaded, then the module, memoised", async () => {
    expect(loadedMotto()).toBeUndefined();
    const m = await loadMotto();
    expect(m.default).toBeDefined();
    expect(loadedMotto()).toBe(m);
    expect(await loadMotto()).toBe(m);
  });
});
