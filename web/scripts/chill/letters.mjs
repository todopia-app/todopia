// Cuts the headline fonts of Japanese and Korean (Kaisei Decol and Gowun Batang, both bold: soft serifs beside Fraunces) down to the
// letters of this page's headlines: 1.6 MB and 420 KB become about 40 and 30. Run it when `chill.test.ts` says that a letter is missing.
//
//   node scripts/chill/letters.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { headlines } from "./words.mjs";
import { cutFont } from "./woff2.mjs";

const WEB = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
for (const [language, name, source] of [
  ["ja", "kaisei-ja", "kaisei-decol/files/kaisei-decol-japanese-700-normal.woff2"],
  ["ko", "gowun-ko", "gowun-batang/files/gowun-batang-korean-700-normal.woff2"],
]) {
  // Latin letters and digits are Fraunces' there, too.
  const letters = [...new Set(headlines(language).join(""))].filter((letter) => letter.codePointAt(0) > 0x2fff).sort();
  const font = cutFont(readFileSync(join(WEB, "node_modules/@fontsource", source)), letters.join(""));
  writeFileSync(join(WEB, "src/landing-chill/fonts", `${name}.woff2`), font);
  console.log(`${name}.woff2: ${letters.length} letters, ${Math.round(font.length / 1024)} KB`);
}
