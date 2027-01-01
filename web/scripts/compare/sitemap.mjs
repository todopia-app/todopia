// The sitemap (`web/public/sitemap.xml`), made from the same data as the compare pages: every page `renderAll` writes is
// in it, so a page added to the generator needs no list to edit. Written by `generate.mjs`; `sitemap.test.ts` fails
// while the committed file differs from what this module makes, and while a page of the build is neither listed nor
// named in `NOT_FOR_SEARCH`. Pure: no file system, no clock (a page's date is the day its facts were checked).
import { fileOf } from "../chill/render.mjs";
import { LANGUAGES } from "../chill/words.mjs";
import { GUIDES } from "./guides.mjs";
import { renderAll } from "./render.mjs";

/** The cloud's address: what every canonical and every sitemap entry names. A self-host serves none of it (its Caddyfile). */
export const ORIGIN = "https://todopia.app";

/** Pages written by hand that are meant for search, as URL paths. The generated pages are not listed here. */
export const HAND_WRITTEN = ["/"];

/**
 * Pages the build takes as inputs that stay out of the sitemap on purpose, as URL paths: the app (robots.txt keeps
 * crawlers out of it), the legal pages, which sellers and reviewers link to and no one searches for, the help pages
 * the app links to, and the page of chillplanner.com in each of its languages, which is another site's (`src/landing-chill/`).
 */
export const NOT_FOR_SEARCH = ["/app", "/privacy", "/terms", "/refund", "/help/google-workspace", "/help/calendars", ...LANGUAGES.map((language) => pageUrl(fileOf(language))), "/chill/privacy", "/chill/terms", "/chill/refund"];

/** Frames of a page, not pages for people: crawled with the page that shows them, and never in the results (`noindex`). */
export const FRAMES = ["/chill/day"];

/** The URL path of a page file relative to `web/`: `vs/todoist/index.html` is `/vs/todoist`, `index.html` is `/`. */
export function pageUrl(/** @type {string} */ file) {
  const dir = file.replace(/(?:^|\/)index\.html$/, "");
  return `/${dir}`;
}

/**
 * The day each generated page's facts were checked, by its file: a comparison by its `checked`, the index (which shows
 * every comparison) by the newest of them, a guide by its own `checked`. A page with no such day has no `lastmod`: a date that is not known is left
 * out, not made up.
 */
function checkedDays(/** @type {typeof import("./pages.mjs")} */ data) {
  /** @type {Map<string, string>} */
  const days = new Map();
  for (const p of [...data.COMPETITORS, ...data.HEAD_TO_HEAD]) days.set(`vs/${p.slug}/index.html`, p.checked);
  const newest = [...days.values()].sort().at(-1);
  if (newest) days.set("alternatives/index.html", newest);
  for (const g of GUIDES) days.set(`guides/${g.slug}/index.html`, g.checked);
  return days;
}

/** The sitemap's entries in page order: the hand-written pages, then every generated page. */
export function sitemapEntries(/** @type {typeof import("./pages.mjs")} */ data) {
  const days = checkedDays(data);
  /** @type {{loc: string, lastmod?: string}[]} */
  const entries = HAND_WRITTEN.map((path) => ({ loc: ORIGIN + path }));
  for (const [file] of renderAll(data)) {
    const lastmod = days.get(file);
    entries.push({ loc: ORIGIN + pageUrl(file), ...(lastmod ? { lastmod } : {}) });
  }
  return entries;
}

const xml = (/** @type {string} */ s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** The sitemap protocol's document (sitemaps.org/protocol.html): `loc`, and `lastmod` where it is known. */
export function renderSitemap(/** @type {{loc: string, lastmod?: string}[]} */ entries) {
  const urls = entries.map((e) => `  <url>\n    <loc>${xml(e.loc)}</loc>\n${e.lastmod ? `    <lastmod>${e.lastmod}</lastmod>\n` : ""}  </url>\n`);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("")}</urlset>\n`;
}
