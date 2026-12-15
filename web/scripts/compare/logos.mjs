// The assistants' logos for the static `/ai` page: the same files Settings shows (src/lib/assistants/marks, named by
// lib/assistants/marks.ts), read once when the module loads, so the page inlines each one and loads nothing more.
import { readFileSync } from "node:fs";
import { MARKS } from "../../src/lib/assistants/marks.ts";

/** Each assistant's logo as SVG markup, by key; none for an assistant without one ("Other"). */
export const LOGOS = Object.fromEntries(
  Object.entries(MARKS)
    .filter(([, m]) => m.icon)
    .map(([key, m]) => [key, readFileSync(new URL(`../../src/lib/assistants/marks/${m.icon}.svg`, import.meta.url), "utf8").trim()]),
);
