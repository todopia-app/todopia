// The live demo's window on a comparison (owner 2026-12-20): the landing's own (`index.html`, `[data-features]`), read here so it is
// written once, with the tabs that answer why this page's visitor came. The micro-stars stay on the landing.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const landing = readFileSync(resolve(import.meta.dirname, "../../index.html"), "utf8");

/** The part of `html` from `from` up to `to`; both must be there. */
function between(/** @type {string} */ html, /** @type {string} */ from, /** @type {string} */ to) {
  const start = html.indexOf(from);
  const end = html.indexOf(to, start);
  if (start < 0 || end < 0) throw new Error(`index.html: no demo window between "${from}" and "${to}"`);
  return html.slice(start, end);
}

const WINDOW = between(landing, '<div class="show" data-features>', '<div class="swatches-head">').trimEnd();
const STARS = between(WINDOW, '<div class="demo-stars"', '<div class="demo">');
const line = (/** @type {string} */ has) => {
  const found = WINDOW.split("\n").find((l) => l.includes(has));
  if (!found) throw new Error(`index.html: the demo window has no ${has}`);
  return found;
};
const TABS = between(WINDOW, '<button type="button" role="tab"', "</div>").trimEnd();
const CAPTIONS = between(WINDOW, "<p data-caption=", "<!-- Once the visitor").trimEnd();

/**
 * The window with the tabs `scenes` (`SCENES` in src/landing/features.ts), in this order; the first one opens, and it is "plan":
 * the picture that stands in for the app is that scene's. `below`: the window is far down the page, so its picture waits too.
 */
export function demoWindow(/** @type {string[]} */ scenes, { below = false } = {}) {
  if (scenes[0] !== "plan") throw new Error(`the demo window opens on "plan", not "${scenes[0]}"`);
  const tabs = scenes.map((id, i) => line(`data-scene="${id}"`).replace(/ aria-selected="\w+"(?: tabindex="-1")?/, i ? ' aria-selected="false" tabindex="-1"' : ' aria-selected="true"'));
  const captions = scenes.map((id, i) => line(`data-caption="${id}"`).replace(`data-caption="${id}" hidden`, `data-caption="${id}"`).replace(`data-caption="${id}"`, `data-caption="${id}"${i ? " hidden" : ""}`));
  const html = below ? WINDOW.replace('fetchpriority="high"', 'loading="lazy"') : WINDOW;
  return html.replace(STARS, "").replace(TABS, () => tabs.join("\n").trimStart()).replace(CAPTIONS, () => captions.join("\n").trimStart());
}
