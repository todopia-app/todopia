// Writes the compare pages (`web/vs/<slug>/index.html`, `web/alternatives/index.html`) from `pages.mjs`.
// Run after changing the facts or the template: `node scripts/compare/generate.mjs` (from `web/`).
// `compare.test.ts` fails while a committed page differs from what `render.mjs` makes.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import * as data from "./pages.mjs";
import { renderAll } from "./render.mjs";

const web = resolve(import.meta.dirname, "../..");
for (const [path, html] of renderAll(data)) {
  const file = resolve(web, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, html);
  console.log(`wrote ${path}`);
}
