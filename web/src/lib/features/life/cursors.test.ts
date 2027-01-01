import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

// A theme draws its own pointers (`--cursor-hand`, `--cursor-arrow`, ui/tokens.css): a system one written on a page takes
// the theme off everything under it (the owner saw it on 2027-01-01).
it("no page asks for a system pointer where the theme has its own", () => {
  const files = readdirSync(import.meta.dirname, { recursive: true, encoding: "utf8" }).filter((file) => /\.(svelte|css)$/.test(file));
  expect(files.length).toBeGreaterThan(100);
  const system = files.flatMap((file) => [...readFileSync(join(import.meta.dirname, file), "utf8").matchAll(/cursor:\s*(?:pointer|default|grab|auto);/g)].map(([rule]) => `${file}: ${rule}`));
  expect(system).toEqual([]);
});
