// Generates ui/src/main/kotlin/com/todopia/ui/icons/DopeIcons.kt from the Feather SVGs (feather-icons, MIT,
// Copyright (c) 2013-2023 Cole Bemis; the web's icons.ts is a copy of the same files).
// Run from the repository root:  node apps/android/ui/tools/gen-icons.mjs <path to feather-icons/dist/icons>
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const dir = process.argv[2];
if (!dir) throw new Error("usage: gen-icons.mjs <feather-icons/dist/icons>");
const root = join(dirname(fileURLToPath(import.meta.url)), "../../../..");
const out = join(root, "apps/android/ui/src/main/kotlin/com/todopia/ui/icons/DopeIcons.kt");

const NAMES = [
  "check", "x", "plus", "more-horizontal", "chevron-down", "chevron-up", "chevron-left", "chevron-right", "calendar", "search",
  "repeat", "paperclip", "settings", "trash-2", "flag", "bell", "tag", "maximize-2", "minimize-2", "list", "inbox", "clock",
  "archive", "rotate-ccw", "sun", "moon", "menu", "edit-2", "copy", "arrow-left", "bold", "italic", "check-square", "code",
  "link", "user", "info", "smartphone",
];

// Icons Feather lacks (the description's formatting bar), in Feather's stroke style: the shapes of Lucide (ISC, Copyright
// (c) Lucide Contributors), Feather's fork, as inner SVG markup.
const EXTRA = {
  strikethrough: '<path d="M16 4H9a3 3 0 0 0-2.83 4"/><path d="M14 12a4 4 0 0 1 0 8H6"/><line x1="4" y1="12" x2="20" y2="12"/>',
  "list-ordered":
    '<path d="M10 12h11"/><path d="M10 18h11"/><path d="M10 6h11"/><path d="M4 10h2"/><path d="M4 6h1v4"/>' +
    '<path d="M6 18H4c0-1 2-2 2-3s-1-1.5-2-1"/>',
  "text-quote": '<path d="M17 6H3"/><path d="M21 12H8"/><path d="M21 18H8"/><path d="M3 12v6"/>',
  indent:
    '<polyline points="3 8 7 12 3 16"/><line x1="21" y1="12" x2="11" y2="12"/><line x1="21" y1="6" x2="11" y2="6"/>' +
    '<line x1="21" y1="18" x2="11" y2="18"/>',
  outdent:
    '<polyline points="7 8 3 12 7 16"/><line x1="21" y1="12" x2="11" y2="12"/><line x1="21" y1="6" x2="11" y2="6"/>' +
    '<line x1="21" y1="18" x2="11" y2="18"/>',
  // The web's icons.ts: Feather's `sidebar` mirrored (the divider at x=15: ours is the right panel), and "sidebar-open",
  // its pane filled (the panel shows). The builder only strokes, so the pane is filled by two strokes beside the divider.
  sidebar: '<rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><line x1="15" y1="3" x2="15" y2="21"/>',
  "sidebar-open":
    '<rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><line x1="15" y1="3" x2="15" y2="21"/>' +
    '<line x1="17" y1="4" x2="17" y2="20"/><line x1="19" y1="4" x2="19" y2="20"/>',
  // The Tasks screen's Collapse all / Expand all (owner 2026-11-25): Lucide's chevrons-down-up and chevrons-up-down.
  "chevrons-down-up": '<polyline points="7 20 12 15 17 20"/><polyline points="7 4 12 9 17 4"/>',
  "chevrons-up-down": '<polyline points="7 15 12 20 17 15"/><polyline points="7 9 12 4 17 9"/>',
  // Settings → Appearance (android settings 2026-12-02): Lucide's palette, the web's theme button (icons.ts `theme`).
  palette:
    '<circle cx="13.5" cy="6.5" r=".5"/><circle cx="17.5" cy="10.5" r=".5"/><circle cx="8.5" cy="7.5" r=".5"/>' +
    '<circle cx="6.5" cy="12.5" r=".5"/>' +
    '<path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 11.995 2z"/>',
};

const n = (v) => String(+(+v).toFixed(4));
const attr = (el, name) => el.match(new RegExp(`\\b${name}="([^"]*)"`))?.[1];

/** One SVG element -> path data. */
function toPath(el) {
  const tag = el.match(/^<(\w+)/)[1];
  if (tag === "path") return attr(el, "d");
  if (tag === "polyline" || tag === "polygon") {
    const pts = attr(el, "points").trim().split(/[\s,]+/).map(Number);
    let d = "";
    for (let i = 0; i < pts.length; i += 2) d += `${i ? "L" : "M"}${n(pts[i])} ${n(pts[i + 1])}`;
    return tag === "polygon" ? `${d}Z` : d;
  }
  if (tag === "line") return `M${n(attr(el, "x1"))} ${n(attr(el, "y1"))}L${n(attr(el, "x2"))} ${n(attr(el, "y2"))}`;
  if (tag === "circle") {
    const cx = +attr(el, "cx"), cy = +attr(el, "cy"), r = +attr(el, "r");
    return `M${n(cx - r)} ${n(cy)}a${n(r)} ${n(r)} 0 1 0 ${n(2 * r)} 0a${n(r)} ${n(r)} 0 1 0 ${n(-2 * r)} 0Z`;
  }
  if (tag === "rect") {
    const x = +attr(el, "x"), y = +attr(el, "y"), w = +attr(el, "width"), h = +attr(el, "height");
    const rx = +(attr(el, "rx") ?? 0), ry = +(attr(el, "ry") ?? attr(el, "rx") ?? 0);
    if (!rx && !ry) return `M${n(x)} ${n(y)}H${n(x + w)}V${n(y + h)}H${n(x)}Z`;
    const a = (dx, dy) => `a${n(rx)} ${n(ry)} 0 0 1 ${n(dx)} ${n(dy)}`;
    return `M${n(x + rx)} ${n(y)}H${n(x + w - rx)}${a(rx, ry)}V${n(y + h - ry)}${a(-rx, ry)}H${n(x + rx)}${a(-rx, -ry)}V${n(y + ry)}${a(rx, -ry)}Z`;
  }
  throw new Error(`unsupported element <${tag}>`);
}

const pascal = (s) => s.split("-").map((p) => p[0].toUpperCase() + p.slice(1)).join("");
let src = `// GENERATED by apps/android/ui/tools/gen-icons.mjs from the Feather icon set (feather-icons 4.29, MIT, Copyright (c) 2013-2023
// Cole Bemis), the same 24 x 24 stroke-2 icons as the web's icons.ts, and a few Feather lacks in its style (after Lucide, ISC,
// Copyright (c) Lucide Contributors). Do not edit: add a name to the script and run it again.
package com.todopia.ui.icons

import androidx.compose.ui.graphics.vector.ImageVector

/** The Feather icons the app draws, as stroke-only vectors on a 24 x 24 viewport (stroke 2, round caps and joins). */
object DopeIcons {
`;
const sources = [...NAMES.map((name) => [name, readFileSync(join(dir, `${name}.svg`), "utf8")]), ...Object.entries(EXTRA)];
src += sources.map(([name, svg]) => {
  const els = [...svg.matchAll(/<(?:path|polyline|polygon|line|circle|rect)\b[^>]*>/g)].map((m) => m[0]);
  const paths = els.map(toPath).map((d) => `            "${d}",`).join("\n");
  return `    val ${pascal(name)}: ImageVector by lazy {\n        feather(\n            "${name}",\n${paths}\n        )\n    }`;
}).join("\n\n");
src += "\n}\n";
writeFileSync(out, src);
console.log(`wrote ${out}`);
