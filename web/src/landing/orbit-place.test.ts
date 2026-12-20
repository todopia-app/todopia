import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { spot } from "./orbit-place";

describe("the assistants about the mascot", () => {
  it("stand clear of it, and each bobs a little", () => {
    for (let i = 0; i < 7; i++) {
      const at = spot(i, 0, 340, 180);
      expect(Math.hypot(at.x / 340, at.y / 180), `logo ${i}`).toBeGreaterThan(0.75);
      const later = spot(i, 1.3, 340, 180);
      expect(Math.hypot(later.x - at.x, later.y - at.y)).toBeLessThan(25);
    }
  });

  it("every logo links to steps that the /ai page has", () => {
    const page = readFileSync("index.html", "utf8");
    const ai = readFileSync("ai/index.html", "utf8");
    const links = [...page.matchAll(/href="\/ai#(assistant-[a-z-]+)"/g)].map((m) => m[1]!);
    expect(links.length).toBeGreaterThanOrEqual(7);
    for (const id of links) expect(ai, id).toContain(`id="${id}"`);
  });
});
