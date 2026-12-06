import { describe, expect, it, vi } from "vitest";
import { createSystemScheme, createThemeApplier, shouldWriteMirror, themeTarget } from "./theme.svelte";

const none = { theme: "", light: "", dark: "" };

function fakeMedia(matches: boolean) {
  const listeners = new Set<(e: { matches: boolean }) => void>();
  return {
    matches,
    addEventListener: (_: "change", fn: (e: { matches: boolean }) => void) => listeners.add(fn),
    removeEventListener: (_: "change", fn: (e: { matches: boolean }) => void) => listeners.delete(fn),
    fire(m: boolean) {
      this.matches = m;
      for (const fn of listeners) fn({ matches: m });
    },
    listeners,
  };
}

describe("createSystemScheme", () => {
  it("follows the OS's change events, and stops on destroy", () => {
    const media = fakeMedia(false);
    const scheme = createSystemScheme(media as unknown as MediaQueryList);
    expect(scheme.dark).toBe(false);
    media.fire(true);
    expect(scheme.dark).toBe(true);
    scheme.destroy();
    expect(media.listeners.size).toBe(0);
  });
});

describe("themeTarget", () => {
  it("shows the mirror's theme while the settings row has not loaded", () => {
    expect(themeTarget({ preview: null, choice: undefined, boot: { ...none, theme: "dark" }, systemDark: false })).toBe("dark");
  });

  it("a try-on wins over everything", () => {
    expect(themeTarget({ preview: "light", choice: { ...none, theme: "dark" }, boot: none, systemDark: true })).toBe("light");
  });

  it("Match system follows the OS; a Single theme does not", () => {
    expect(themeTarget({ preview: null, choice: none, boot: none, systemDark: true })).toBe("dark");
    expect(themeTarget({ preview: null, choice: none, boot: none, systemDark: false })).toBe("light");
    expect(themeTarget({ preview: null, choice: { ...none, theme: "light" }, boot: none, systemDark: true })).toBe("light");
  });

  it("the row wins over the mirror once loaded", () => {
    expect(themeTarget({ preview: null, choice: { ...none, theme: "light" }, boot: { ...none, theme: "dark" }, systemDark: true })).toBe("light");
  });
});

describe("shouldWriteMirror", () => {
  it("never while the row has not loaded (it would overwrite the device's theme with the defaults)", () => {
    expect(shouldWriteMirror(undefined)).toBe(false);
    expect(shouldWriteMirror(none)).toBe(true);
  });
});

describe("createThemeApplier", () => {
  const settle = () => new Promise((r) => setTimeout(r, 0));

  it("applies each new target once; the same target again does nothing while it is on screen", async () => {
    const apply = vi.fn((_id: string) => Promise.resolve(true));
    const applier = createThemeApplier(apply);
    applier.show("dark");
    applier.show("dark");
    await settle();
    applier.show("dark");
    expect(apply.mock.calls.map((c) => c[0])).toEqual(["dark"]);
    applier.retry();
    expect(apply).toHaveBeenCalledTimes(1);
  });

  it("after a failed sheet, retry and the same target try again (a choice of the same theme, a try-on, coming online)", async () => {
    const results = [false, false, true];
    const apply = vi.fn((_id: string) => Promise.resolve(results.shift()!));
    const applier = createThemeApplier(apply);
    applier.show("paper");
    await settle();
    applier.retry();
    await settle();
    applier.show("paper");
    await settle();
    expect(apply.mock.calls.map((c) => c[0])).toEqual(["paper", "paper", "paper"]);
    applier.retry();
    expect(apply).toHaveBeenCalledTimes(3);
  });

  it("a failure of an overtaken target does not mark the newer one as failed", async () => {
    let failFirst: (v: boolean) => void = () => {};
    const apply = vi.fn((id: string) => (id === "a" ? new Promise<boolean>((r) => (failFirst = r)) : Promise.resolve(true)));
    const applier = createThemeApplier(apply);
    applier.show("a");
    applier.show("b");
    await settle();
    failFirst(false);
    await settle();
    applier.retry();
    expect(apply.mock.calls.map((c) => c[0])).toEqual(["a", "b"]);
  });
});
