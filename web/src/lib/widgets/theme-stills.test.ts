import { expect, it } from "vitest";
import { THEMES } from "../ui/themes/catalog";

it("every theme has its mascot's picture (scripts/theme-stills.mjs)", () => {
  const files = Object.keys(import.meta.glob("./theme-stills/*.webp")).map((path) => path.slice("./theme-stills/".length, -".webp".length));
  expect(files.sort()).toEqual(THEMES.map((t) => t.id).sort());
});
