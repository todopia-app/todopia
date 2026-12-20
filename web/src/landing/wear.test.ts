import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { THEMES } from "../lib/ui/themes/catalog";
import { iconOf } from "./wear";

const css = readFileSync("src/landing/landing.css", "utf8");

describe("the page in a theme", () => {
  for (const { id } of THEMES) {
    const icon = iconOf(id);
    if (id === "dark" || id === "light") {
      it(`${id} is todopia's own`, () => expect(icon).toBeUndefined());
      continue;
    }
    it(`${id} has an icon and its accents`, () => {
      expect(existsSync(`public${icon}`), icon).toBe(true);
      expect(css).toMatch(new RegExp(`\\[data-worn="${id}"\\] \\{\\s+--worn-dark: [^;]+;\\s+--worn-light: [^;]+;`));
    });
  }
});
