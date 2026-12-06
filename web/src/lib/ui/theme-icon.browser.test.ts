import { describe, expect, it } from "vitest";
import { applyAppIcon, appIconName, appIconUrl, tabIconName } from "./theme-icon";

describe("applyAppIcon", () => {
  it("points the tab icon and the touch icon at the icon, creating the links a document lacks", () => {
    const doc = document.implementation.createHTMLDocument("t");
    applyAppIcon(doc, "real-paper");
    expect(doc.head.querySelector('link[rel="icon"]')?.getAttribute("href")).toBe("/app-icons/real-paper-64.png");
    expect(doc.head.querySelector('link[rel="apple-touch-icon"]')?.getAttribute("href")).toBe("/app-icons/real-paper-180.png");
    applyAppIcon(doc, "standard");
    expect(doc.head.querySelectorAll('link[rel="icon"]')).toHaveLength(1);
    expect(doc.head.querySelector('link[rel="icon"]')?.getAttribute("href")).toBe(appIconUrl("standard", 64));
  });

  it("can point the tab icon and the touch icon at different icons", () => {
    const doc = document.implementation.createHTMLDocument("t");
    applyAppIcon(doc, "plastic-neon", "plastic-sakura");
    expect(doc.head.querySelector('link[rel="icon"]')?.getAttribute("href")).toBe("/app-icons/plastic-neon-64.png");
    expect(doc.head.querySelector('link[rel="apple-touch-icon"]')?.getAttribute("href")).toBe("/app-icons/plastic-sakura-180.png");
  });

  it("serves a file for the icon it names", async () => {
    for (const size of [64, 180] as const) {
      const res = await fetch(appIconUrl("plastic-sakura", size));
      expect(res.ok).toBe(true);
      expect(res.headers.get("content-type")).toContain("image/png");
    }
  });
});

describe("tabIconName", () => {
  // Owner 2026-11-30: under Match system on a dark Mac the tab showed the light pick's icon (Sakura) over Neon.
  const match = { theme: "", light: "blossom", dark: "neon" };
  it("follows the theme on screen under Match system; the home screen's icon stays the light pick", () => {
    expect(tabIconName("plastic", match, true)).toBe("plastic-neon");
    expect(tabIconName("plastic", match, false)).toBe("plastic-sakura");
    expect(tabIconName("realistic", { theme: "", light: "", dark: "" }, true)).toBe("real-default");
    expect(appIconName("plastic", match)).toBe("plastic-sakura");
  });
  it("is the Single theme whatever the OS's scheme, and Standard always", () => {
    expect(tabIconName("plastic", { theme: "paper", light: "blossom", dark: "neon" }, true)).toBe("plastic-paper");
    expect(tabIconName("standard", match, true)).toBe("standard");
  });
});
