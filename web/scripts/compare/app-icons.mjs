// The apps' icons on the compare pages and the guides: the marks the Import section shows (src/lib/imports/marks), inlined on a
// tile, and the makers' own app icons (public/landing/apps, 80 px WebP: twice the largest shown size).
// An app without an icon here gets its first letter on a plain tile, never a drawing of its logo.
import { readFileSync } from "node:fs";

/** Each mark's file by the app's slug, and whether it fills the tile itself (Todoist's red square) or sits on white. */
const MARKS = /** @type {Record<string, {file: string, full?: boolean}>} */ ({
  ticktick: { file: "ticktick" },
  todoist: { file: "todoist", full: true },
  "microsoft-to-do": { file: "microsoft-todo" },
});

/**
 * Where each icon in public/landing/apps was taken from (2026-12-23): the maker's own App Store listing (US), or its own site.
 * Not here on purpose, for their makers' rules ask for a written permission first: Apple's (Reminders) and Google's (Calendar).
 */
export const ICON_SOURCES = /** @type {Record<string, string>} */ ({
  sunsama: "https://apps.apple.com/us/app/sunsama/id1475755747",
  akiflow: "https://apps.apple.com/us/app/akiflow-ai-planner-calendar/id1621279084",
  motion: "https://apps.apple.com/us/app/motion-tasks-ai-scheduling/id1580440623",
  morgen: "https://apps.apple.com/us/app/morgen-calendar-planner/id1604574131",
  things: "https://apps.apple.com/us/app/things-3/id904237743",
  "2do": "https://apps.apple.com/us/app/2do-to-do-list-task-manager/id1470214600",
  omnifocus: "https://apps.apple.com/us/app/omnifocus-4/id1542143627", // its maker asks for the trademark line under the table (omnigroup.com/press)
  goodtask: "https://apps.apple.com/us/app/goodtask-to-do-list-planner/id1068039220",
  finalist: "https://apps.apple.com/us/app/finalist-daily-planner/id6447014685",
  structured: "https://apps.apple.com/us/app/structured-daily-planner-todo/id1499198946",
  ellie: "https://apps.apple.com/us/app/ellie-daily-planner/id1602196200",
  busycal: "https://apps.apple.com/us/app/busycal-calendar-tasks/id1035689743",
  "super-productivity": "https://apps.apple.com/us/app/super-productivity/id1482572463",
  vikunja: "https://vikunja.io/favicon.svg", // on white, with room around it
});

const SVG = Object.fromEntries(
  Object.entries(MARKS).map(([slug, m]) => [slug, readFileSync(new URL(`../../src/lib/imports/marks/${m.file}.svg`, import.meta.url), "utf8").trim()]),
);

const picture = (/** @type {string} */ src, /** @type {number} */ size) =>
  `<img class="app-icon" src="${src}" alt="" width="${size}" height="${size}" loading="lazy" decoding="async" />`;

/** An app's icon, `size` px on the page; its name always stands beside it as text. */
export function appIcon(/** @type {{slug: string, name: string, icon?: string}} */ app, size = 40) {
  const key = app.icon ?? app.slug;
  if (app.slug === "todopia") return picture("/logo.webp", size);
  if (ICON_SOURCES[key]) return picture(`/landing/apps/${key}.webp`, size);
  const mark = MARKS[key];
  if (!mark) return `<span class="app-icon letter" aria-hidden="true">${app.name[0]}</span>`;
  return `<span class="app-icon${mark.full ? " full" : ""}" aria-hidden="true">${SVG[key]}</span>`;
}

const GLYPHS = {
  once: '<circle cx="12" cy="12" r="9"/><path d="M10 9.5 12.5 8v8"/>',
  table: '<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><path d="M3.5 9.5h17M9.5 9.5v10"/>',
};

/** The tile of a page that is about no one app: a coin paid once, a table. */
export const lineIcon = (/** @type {keyof typeof GLYPHS} */ name) =>
  `<span class="app-icon letter"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${GLYPHS[name]}</svg></span>`;
