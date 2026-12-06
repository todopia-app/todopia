import { describe, expect, it, vi } from "vitest";

// Two catalog themes of our own beside the defaults: one whose sheet loads, one whose load fails (a 404 chunk).
vi.mock("../lib/ui/themes/catalog", async (orig) => {
  const real = await orig<typeof import("../lib/ui/themes/catalog")>();
  const extra = [
    { id: "sheet", title: "Sheet", scheme: "light" as const, background: "#f4eee2", load: () => Promise.resolve() },
    { id: "broken", title: "Broken", scheme: "dark" as const, background: "#000", load: () => Promise.reject(new Error("404")) },
  ];
  const THEMES = [...real.THEMES, ...extra];
  const themeById = (id: string) => THEMES.find((t) => t.id === id);
  return {
    ...real,
    THEMES,
    themeById,
    resolveTheme: (c: { theme: string; light: string; dark: string }, systemDark: boolean) => {
      const fallback = themeById(systemDark ? "dark" : "light")!;
      if (c.theme !== "") return themeById(c.theme) ?? fallback;
      return themeById(systemDark ? c.dark : c.light) ?? fallback;
    },
  };
});

const { readThemeMirror, writeThemeMirror, THEME_MIRROR_KEY } = await import("./theme-mirror");
const { bootTheme } = await import("./theme-apply");

const DEFAULTS = { theme: "", light: "", dark: "" };

function memory(init?: string) {
  const map = new Map<string, string>(init === undefined ? [] : [[THEME_MIRROR_KEY, init]]);
  return { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v), map };
}

const fakeRoot = () => ({ dataset: {} as Record<string, string>, style: { background: "" } }) as unknown as HTMLElement;

describe("readThemeMirror", () => {
  it("reads garbage, a throw or nothing as the defaults", () => {
    expect(readThemeMirror(undefined)).toEqual(DEFAULTS);
    expect(readThemeMirror(memory())).toEqual(DEFAULTS);
    expect(readThemeMirror(memory("{"))).toEqual(DEFAULTS);
    expect(readThemeMirror(memory("[]"))).toEqual(DEFAULTS);
    expect(readThemeMirror(memory('{"theme":7,"light":null}'))).toEqual(DEFAULTS);
    expect(
      readThemeMirror({
        getItem: () => {
          throw new Error("blocked");
        },
      }),
    ).toEqual(DEFAULTS);
  });

  it("reads back what was written", () => {
    const s = memory();
    writeThemeMirror(s, { theme: "dark", light: "", dark: "" });
    expect(readThemeMirror(s).theme).toBe("dark");
  });
});

describe("writeThemeMirror", () => {
  it("never throws", () => {
    const throwing = {
      setItem: () => {
        throw new Error("quota");
      },
    };
    expect(() => writeThemeMirror(throwing, DEFAULTS)).not.toThrow();
    expect(() => writeThemeMirror(undefined, DEFAULTS)).not.toThrow();
  });

  it("writes resolved ids only, with the page background of each id it names", () => {
    const s = memory();
    writeThemeMirror(s, { theme: "", light: "gone", dark: "" });
    const m = JSON.parse(s.map.get(THEME_MIRROR_KEY)!);
    expect(m).toMatchObject({ theme: "", light: "light", dark: "dark" });
    expect(Object.keys(m.bg).sort()).toEqual(["dark", "light"]);
    writeThemeMirror(s, { theme: "sheet", light: "", dark: "" });
    const single = JSON.parse(s.map.get(THEME_MIRROR_KEY)!);
    expect(single.theme).toBe("sheet");
    expect(single.bg.sheet).toBe("#f4eee2");
  });
});

describe("writeThemeMirror and an unknown Single theme", () => {
  it("records Match system for it, so the boot follows the OS as the app does (no light frame on a dark OS)", () => {
    const s = memory();
    writeThemeMirror(s, { theme: "gone", light: "", dark: "" });
    const m = JSON.parse(s.map.get(THEME_MIRROR_KEY)!);
    expect(m.theme).toBe("");
    expect(Object.keys(m.bg).sort()).toEqual(["dark", "light"]);
  });
});

describe("bootTheme", () => {
  it("loads the mirrored theme's sheet, then sets data-theme", async () => {
    const root = fakeRoot();
    const s = memory();
    writeThemeMirror(s, { theme: "sheet", light: "", dark: "" });
    await bootTheme({ storage: s as unknown as Storage, systemDark: true, root });
    expect(root.dataset.theme).toBe("sheet");
  });

  it("a sheet that fails to load still resolves: the app mounts in the Default of the OS's scheme", async () => {
    const root = fakeRoot();
    const s = memory();
    writeThemeMirror(s, { theme: "broken", light: "", dark: "" });
    await expect(bootTheme({ storage: s as unknown as Storage, systemDark: true, root })).resolves.toBeUndefined();
    expect(root.dataset.theme).toBe("dark");
  });

  it("a failed sheet also replaces the id the inline script already set", async () => {
    const root = fakeRoot();
    root.dataset.theme = "broken";
    const s = memory();
    writeThemeMirror(s, { theme: "broken", light: "", dark: "" });
    await bootTheme({ storage: s as unknown as Storage, systemDark: true, root });
    expect(root.dataset.theme).toBe("dark");
  });

  it("no mirror: the Default of the OS's scheme", async () => {
    const root = fakeRoot();
    await bootTheme({ storage: undefined, systemDark: false, root });
    expect(root.dataset.theme).toBe("light");
  });
});
