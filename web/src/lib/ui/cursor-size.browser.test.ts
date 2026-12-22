import { describe, expect, it } from "vitest";
import { applyCursorSize } from "./cursor-size";

// A theme's pointer as its sheet writes it: an SVG drawn at the medium size (26 px) with its click point.
const arrow = `url("data:image/svg+xml,%3Csvg xmlns=%22http%3A//www.w3.org/2000/svg%22 width=%2226%22 height=%2226%22 viewBox=%220 0 32 32%22%3E%3C/svg%3E") 3 2, auto`;
const hand = `url("data:image/svg+xml,%3Csvg xmlns=%22http%3A//www.w3.org/2000/svg%22 width=%2226%22 height=%2226%22 viewBox=%220 0 32 32%22%3E%3C/svg%3E") 13 13, pointer`;

describe("applyCursorSize", () => {
  it("applies over the theme's own pointer and takes the override away for medium", () => {
    const root = document.createElement("div");
    document.body.append(root);
    // The sheet's value is read from below the override: an inline value stands in for the sheet here.
    const sheet = document.createElement("style");
    sheet.textContent = `.t { --cursor-arrow: ${arrow}; --cursor-hand: ${hand}; --cursor-copy: ${arrow.replace("auto", "copy")}; }`;
    document.head.append(sheet);
    root.className = "t";
    applyCursorSize(root, "big");
    expect(root.style.getPropertyValue("--cursor-arrow")).toContain("width=%2232%22");
    expect(root.style.getPropertyValue("--cursor-hand")).toContain(") 16 16, pointer");
    expect(root.style.getPropertyValue("--cursor-copy")).toContain(") 4 2, copy");
    applyCursorSize(root, "small");
    expect(root.style.getPropertyValue("--cursor-arrow")).toContain("width=%2220%22");
    applyCursorSize(root, "off");
    expect(root.style.getPropertyValue("--cursor-arrow")).toBe("auto");
    expect(root.style.getPropertyValue("--cursor-hand")).toBe("pointer");
    expect(root.style.getPropertyValue("--cursor-copy")).toBe("copy");
    applyCursorSize(root, "medium");
    expect(root.style.getPropertyValue("--cursor-arrow")).toBe("");
    root.remove();
    sheet.remove();
  });
});
