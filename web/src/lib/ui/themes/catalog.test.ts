import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { resolveTheme, themeById, themeIconId, themeMascotIconUrl, THEMES, type ThemeChoice } from "./catalog";

const choice = (c: Partial<ThemeChoice> = {}): ThemeChoice => ({ theme: "", light: "", dark: "", ...c });

describe("theme catalog", () => {
  it("holds Light, Dark and the approved themes, each but the defaults with its sheet", () => {
    expect(THEMES.map((t) => [t.id, t.title, t.scheme])).toEqual([
      ["light", "Light", "light"],
      ["dark", "Dark", "dark"],
      ["paper", "Paper", "light"],
      ["blossom", "Sakura", "light"],
      ["mint", "Mint", "light"],
      ["lavender", "Lavender", "light"],
      ["nordic", "Nordic", "light"],
      ["ann", "Ann", "light"],
      ["espresso", "Espresso", "dark"],
      ["christmas", "Christmas", "dark"],
      ["halloween", "Halloween", "dark"],
      ["olive", "Olive", "dark"],
      ["forest", "Forest", "dark"],
      ["oled", "OLED", "dark"],
      ["neon", "Neon", "dark"],
      ["midnight", "Midnight", "dark"],
    ]);
    expect(THEMES.filter((t) => t.load).map((t) => t.id)).toEqual(["paper", "blossom", "mint", "lavender", "nordic", "ann", "espresso", "christmas", "halloween", "olive", "forest", "oled", "neon", "midnight"]);
  });

  it("has unique ids of 1-32 characters of a-z, 0-9 and -", () => {
    const ids = THEMES.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z0-9-]{1,32}$/);
  });

  it("has a picture of each theme's small 3D mascot, shown until the live one is drawn (`landing-media.mjs bar`)", () => {
    const missing = THEMES.map((t) => `landing/bar-${t.id}.webp`).filter((f) => !existsSync(resolve(import.meta.dirname, "../../../../public", f)));
    expect(missing).toEqual([]);
  });

  it("finds a theme by id, nothing for an unknown one", () => {
    expect(themeById("dark")?.title).toBe("Dark");
    expect(themeById("gone")).toBeUndefined();
    expect(themeById("")).toBeUndefined();
  });
});

describe("resolveTheme", () => {
  it("Match system with no picks: the Default of the OS's scheme", () => {
    expect(resolveTheme(choice(), false).id).toBe("light");
    expect(resolveTheme(choice(), true).id).toBe("dark");
  });

  it("Single theme: that theme, whatever the OS", () => {
    expect(resolveTheme(choice({ theme: "dark" }), false).id).toBe("dark");
    expect(resolveTheme(choice({ theme: "light" }), true).id).toBe("light");
  });

  it("an unknown Single theme falls back to the Default of the OS's scheme", () => {
    expect(resolveTheme(choice({ theme: "gone" }), true).id).toBe("dark");
    expect(resolveTheme(choice({ theme: "gone" }), false).id).toBe("light");
  });

  it("Match system: the pick of the OS's scheme, an unknown pick falls back to its slot's Default", () => {
    expect(resolveTheme(choice({ light: "gone", dark: "dark" }), false).id).toBe("light");
    expect(resolveTheme(choice({ light: "light", dark: "gone" }), true).id).toBe("dark");
  });
});

describe("themeIconId and themeMascotIconUrl", () => {
  it("maps every catalog theme to its icon slug and falls back to default for unknown ids", () => {
    expect(themeIconId("light")).toBe("default");
    expect(themeIconId("dark")).toBe("default");
    expect(themeIconId("blossom")).toBe("sakura");
    expect(themeIconId("oled")).toBe("neon");
    expect(themeIconId("neon")).toBe("neon");
    expect(themeIconId("midnight")).toBe("midnight");
    expect(themeIconId("christmas")).toBe("christmas");
    expect(themeIconId("gone")).toBe("default");
    expect(themeIconId("toString")).toBe("default");
    expect(themeIconId("")).toBe("default");
  });

  it("returns the theme's 64 px mascot icon URL, keeping Realistic when chosen and never falling back to default green under Standard", () => {
    expect(themeMascotIconUrl("midnight")).toBe("/app-icons/plastic-midnight-64.png");
    expect(themeMascotIconUrl("midnight", "plastic")).toBe("/app-icons/plastic-midnight-64.png");
    expect(themeMascotIconUrl("midnight", "realistic")).toBe("/app-icons/real-midnight-64.png");
    expect(themeMascotIconUrl("midnight", "standard")).toBe("/app-icons/plastic-midnight-64.png");
    expect(themeMascotIconUrl("blossom", "plastic")).toBe("/app-icons/plastic-sakura-64.png");
    expect(themeMascotIconUrl("oled", "realistic")).toBe("/app-icons/real-neon-64.png");
    expect(themeMascotIconUrl("dark", "plastic")).toBe("/app-icons/plastic-default-64.png");
  });
});
