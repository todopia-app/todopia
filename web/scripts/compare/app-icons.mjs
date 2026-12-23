// The apps' icons on the compare pages: the marks the Import section shows (src/lib/imports/marks), inlined as an app icon.
// An app whose mark the repository does not have gets its first letter on a plain tile, never a drawing of its logo.
import { readFileSync } from "node:fs";

/** Each mark's file by the app's slug, and whether it fills the tile itself (Todoist's red square) or sits on white. */
const MARKS = /** @type {Record<string, {file: string, full?: boolean}>} */ ({
  ticktick: { file: "ticktick" },
  todoist: { file: "todoist", full: true },
  "microsoft-to-do": { file: "microsoft-todo" },
});

const SVG = Object.fromEntries(
  Object.entries(MARKS).map(([slug, m]) => [slug, readFileSync(new URL(`../../src/lib/imports/marks/${m.file}.svg`, import.meta.url), "utf8").trim()]),
);

/** An app's icon; its name always stands beside it as text. */
export function appIcon(/** @type {{slug: string, name: string}} */ app) {
  const mark = MARKS[app.slug];
  if (!mark) return `<span class="app-icon letter" aria-hidden="true">${app.name[0]}</span>`;
  return `<span class="app-icon${mark.full ? " full" : ""}" aria-hidden="true">${SVG[app.slug]}</span>`;
}

const GLYPHS = {
  once: '<circle cx="12" cy="12" r="9"/><path d="M10 9.5 12.5 8v8"/>',
  table: '<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><path d="M3.5 9.5h17M9.5 9.5v10"/>',
};

/** The tile of a page that is about no one app: a coin paid once, a table. */
export const lineIcon = (/** @type {keyof typeof GLYPHS} */ name) =>
  `<span class="app-icon letter"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${GLYPHS[name]}</svg></span>`;
