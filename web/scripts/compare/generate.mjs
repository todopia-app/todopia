// Writes the compare pages (`web/vs/<slug>/index.html`, `web/alternatives/index.html`) from `pages.mjs`, the guides
// (`web/guides/<slug>/index.html`) from `guides.mjs`, and the sitemap
// that lists them (`web/public/sitemap.xml`, `sitemap.mjs`).
// Run after changing the facts or the template: `node scripts/compare/generate.mjs` (from `web/`).
// `compare.test.ts` and `sitemap.test.ts` fail while a committed file differs from what the generator makes.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import * as data from "./pages.mjs";
import { renderAll } from "./render.mjs";
import { renderSitemap, sitemapEntries } from "./sitemap.mjs";

const web = resolve(import.meta.dirname, "../..");
for (const [path, html] of renderAll(data)) {
  const file = resolve(web, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, html);
  console.log(`wrote ${path}`);
}

mkdirSync(resolve(web, "public"), { recursive: true });
writeFileSync(resolve(web, "public/sitemap.xml"), renderSitemap(sitemapEntries(data)));
console.log("wrote public/sitemap.xml");
