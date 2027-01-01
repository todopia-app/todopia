// Writes the page of chillplanner.com, one file for each language (web/chill/index.html,
// web/chill/de/index.html, …), and the sheet of its numbers, src/landing-chill/drawn.css.
//
//   node scripts/chill/generate.mjs
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { LANGUAGES } from "./words.mjs";
import { fileOf, renderChill, renderSheet } from "./render.mjs";

const WEB = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const own = JSON.parse(readFileSync(join(WEB, "src/landing-chill/media/own.json"), "utf8"));
const grounds = JSON.parse(readFileSync(join(WEB, "src/landing-chill/media/grounds.json"), "utf8"));
writeFileSync(join(WEB, "src/landing-chill/drawn.css"), renderSheet(grounds, own));
for (const language of LANGUAGES) {
  const file = join(WEB, fileOf(language));
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, renderChill(language));
  console.log(fileOf(language));
}
