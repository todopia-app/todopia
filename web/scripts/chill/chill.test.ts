import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { LANGUAGES as APP_LANGUAGES } from "../../src/lib/core/i18n/languages";
import { LADDER } from "../../src/landing/founding-ladder";
import { SELLER } from "../../src/landing-chill/links";
import { FIRST, PLACES } from "../../src/landing-chill/places";
import type { Words } from "../../src/landing-chill/words/shape";
import { fileOf, renderChill, renderSheet } from "./render.mjs";
import { headlines, LANGUAGES, tagOf, WORDS } from "./words.mjs";
import { lettersOf } from "./woff2.mjs";
import { WEEK_WORDS } from "./week.mjs";

// The page of chillplanner.com: its words complete in every language, its claims inside the $9.99, and the committed files
// always what the generator makes.
const web = resolve(import.meta.dirname, "../..");
const read = (path: string) => readFileSync(resolve(web, path), "utf8");

/** Every text with its way to it, `buy.promise.0`. */
function texts(value: unknown, at = ""): [string, string][] {
  if (typeof value === "string") return [[at, value]];
  return value !== null && typeof value === "object" ? Object.entries(value).flatMap(([key, inner]) => texts(inner, at ? `${at}.${key}` : key)) : [];
}
/** Empty on purpose where English has nothing to say. */
const MAY_BE_EMPTY = new Set(["footer.english"]);

describe.each(LANGUAGES)("the words in %s", (language) => {
  const words: Words = WORDS[language]!;

  it("say everything that English says", () => {
    const own = texts(words);
    expect(own.map(([at]) => at).sort()).toEqual(texts(WORDS.en).map(([at]) => at).sort());
    for (const [at, text] of own) if (!MAY_BE_EMPTY.has(at)) expect(text.trim(), at).not.toBe("");
  });

  it("name every place, each differently", () => {
    expect(Object.keys(words.places.names).sort()).toEqual(PLACES.map(({ id }) => id).sort());
    expect(new Set(Object.values(words.places.names).map(([, place]) => place)).size).toBe(PLACES.length);
  });

  it("have the prices of today: $9.99 once, and the Lifetime from the ladder's first step", () => {
    const plain = (text: string) => text.replaceAll("\u00a0", " ").replace(",", ".");
    for (const text of [words.buy.button, words.buy.price, words.price.levels.chill[1]]) expect(plain(text)).toContain("9.99");
    expect(plain(words.price.levels.full[1])).toContain("29");
    expect(plain(words.price.levels.full[1])).toContain(String(LADDER.start));
  });

  it("name what only the full version has nowhere but in the table of levels and the answer about AI", () => {
    const { price, questions, ...rest } = words;
    const { levels, ...beside } = price;
    for (const [at, text] of texts({ ...rest, price: beside, questions: questions.items.slice(0, -1) })) expect(text, at).not.toMatch(/google|outlook|icloud|ticktick|todoist|assist|asist|asszisz|avustaj|pomočnik|palīgs|abili[ns]e|ассист|асист|βοηθό|アシスタント|어시스턴트|असिस्टेंट/i);
    expect(levels.rows.filter(([, chill, full]) => chill === false && full === true)).toHaveLength(3);
  });
});

describe("the languages", () => {
  /** What is the same in any language: names, and the keys that the script reads. */
  const names = new Set(["places.names.ann.0", "places.names.oled.0", "price.levels.chill.0", "buy.price"]);
  const keys = /\.(included\.\d\.0|spends\.\d\.2)$/;
  const SCRIPTS: Record<string, RegExp> = {
    ...Object.fromEntries(["ru", "uk", "bg"].map((language) => [language, /\p{Script=Cyrillic}/u])),
    el: /\p{Script=Greek}/u,
    hi: /\p{Script=Devanagari}/u,
    ja: /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u,
    ko: /\p{Script=Hangul}/u,
  };

  it("are the app's own, in its order", () => {
    expect(LANGUAGES).toEqual(APP_LANGUAGES.map(({ code }) => code));
    for (const { code, name } of APP_LANGUAGES) expect(WORDS[code]!.language).toBe(name);
  });

  it.each(LANGUAGES)("%s: written in its own letters alone", (language) => {
    const own = SCRIPTS[language] ?? /\p{Script=Latin}/u;
    for (const [at, text] of texts(WORDS[language])) {
      if (names.has(at) || keys.test(at) || MAY_BE_EMPTY.has(at) || !/\p{L}/u.test(text)) continue;
      // `1 GB`, `Espresso`, and the songs of the notes may be Latin anywhere.
      if (!/^(price\.levels\.rows\.\d\.[12]|places\.names\.\w+\.0)$/.test(at)) expect(text, at).toMatch(own);
      for (const [other, letters] of Object.entries(SCRIPTS)) if (String(letters) !== String(SCRIPTS[language])) expect(text, `${at}: letters of ${other}`).not.toMatch(letters);
    }
  });

  it.each(LANGUAGES.filter((language) => language !== "en"))("%s: no English sentence is left", (language) => {
    const english = new Map(texts(WORDS.en));
    for (const [at, text] of texts(WORDS[language])) if (text.includes(" ") && !names.has(at) && !/^price\.levels\.rows\.\d\.[12]$/.test(at)) expect(text, at).not.toBe(english.get(at));
  });

  // A letter that a font does not have is drawn by another one, in the middle of a word.
  it.each(LANGUAGES)("%s: every letter of the headlines is in the page's fonts", (language) => {
    const at = (path: string) => lettersOf(readFileSync(resolve(web, path)));
    const fraunces = "node_modules/@fontsource-variable/fraunces/files/fraunces-latin-soft-normal.woff2";
    const literata = (letters: string) => `node_modules/@fontsource-variable/literata/files/literata-${letters}-wght-normal.woff2`;
    const mine: Record<string, string> = { ru: literata("cyrillic"), uk: literata("cyrillic"), bg: literata("cyrillic"), el: literata("greek"), hi: "node_modules/@fontsource/tiro-devanagari-hindi/files/tiro-devanagari-hindi-devanagari-400-normal.woff2", ja: "src/landing-chill/fonts/kaisei-ja.woff2", ko: "src/landing-chill/fonts/gowun-ko.woff2" };
    const known = new Set([...at(fraunces), ...at(mine[language] ?? "src/landing-chill/fonts/fraunces-europe-soft.woff2")]);
    const missing = [...new Set(headlines(language).join(""))].filter((letter) => !known.has(letter.codePointAt(0)!) && !/[\s\u200b]/.test(letter));
    expect(missing, "run node scripts/chill/letters.mjs").toEqual([]);
  });
});

describe("the generated files", () => {
  const grounds = JSON.parse(read("src/landing-chill/media/grounds.json"));

  it.each(LANGUAGES)("%s: committed as scripts/chill/generate.mjs writes it", (language) => {
    expect(read(fileOf(language)), "stale: run node scripts/chill/generate.mjs").toBe(renderChill(language));
  });
  it("the sheet, too", () => {
    expect(read("src/landing-chill/drawn.css")).toBe(renderSheet(grounds, JSON.parse(read("src/landing-chill/media/own.json"))));
  });

  it.each(LANGUAGES)("%s: no style or script inside the HTML (the site's policy), its own address, every file there", (language) => {
    const html = renderChill(language);
    expect(html).not.toMatch(/<style|\sstyle=|\son[a-z]+=/i);
    // Only the English page sends anybody on: it is the address without a language.
    expect(html.match(/<script\b[^>]*>/g)).toEqual([...(language === "en" ? ['<script src="/chill/first-visit.js">'] : []), '<script type="application/ld+json">', '<script type="module" src="/src/landing-chill/page.ts">']);
    for (const other of LANGUAGES) expect(html).toContain(`<link rel="alternate" hreflang="${tagOf(other)}" href="https://chillplanner.com/${other === "en" ? "" : other}" />`);
    expect(html).toContain(`<link rel="canonical" href="https://chillplanner.com/${language === "en" ? "" : language}" />`);
    for (const [, file] of html.matchAll(/(?:src|srcset|href)="\/((?:src|node_modules)\/[^"]+)"/g)) expect(existsSync(resolve(web, file!)), file).toBe(true);
    expect(existsSync(resolve(web, `public/chill/og-${language}.jpg`)), "the preview of a shared link").toBe(true);
    expect(html).toContain(SELLER.replace(" ", "\u00a0"));
    expect(WEEK_WORDS[language], "the words of its calendar's picture").toBeDefined();
  });
});

it("every place but the first, whose picture has words in each language, has a picture for a wide screen and a phone", () => {
  for (const { id } of PLACES.filter(({ id }) => id !== FIRST)) for (const layout of ["wide", "phone"]) expect(existsSync(resolve(web, `src/landing-chill/media/places/${id}-${layout}.webp`)), `${id} ${layout}`).toBe(true);
});

// The repository is public and cloned by everybody: a picture with words for each language and place would be 90 MB.
it("everything of the page stays under 15 MB", () => {
  const size = (dir: string): number => readdirSync(dir, { withFileTypes: true }).reduce((sum, entry) => sum + (entry.isDirectory() ? size(join(dir, entry.name)) : statSync(join(dir, entry.name)).size), 0);
  expect(["src/landing-chill", "public/chill", "chill"].reduce((sum, dir) => sum + size(resolve(web, dir)), 0)).toBeLessThan(15 * 1024 * 1024);
});

// This site's own legal pages come before todopia's at its host (deploy/Caddyfile).
describe("the legal pages of chillplanner.com", () => {
  const PAGES = ["privacy", "terms", "refund"] as const;

  it.each(PAGES)("/%s: this site's name and address, the seller's placeholders, nothing that the policy refuses", (page) => {
    const html = read(`chill/${page}/index.html`);
    expect(html).toContain(`<link rel="canonical" href="https://chillplanner.com/${page}" />`);
    expect(html).toContain("support@chillplanner.com");
    expect(html).not.toContain("hello@todopia.app");
    for (const field of ["NAME", "IDNO", "ADDRESS"]) expect(html).toContain(`{{LEGAL_${field}}}`);
    expect(html).not.toMatch(/<script|<style|\sstyle=/i);
    expect(html).toContain(SELLER);
    // Who sells on todopia.app, and what was true of the first Chill Planner alone.
    expect(html).not.toMatch(/Paddle|PostHog|free trial/i);
  });

  it("promise the money back as the page does: 7 days, and 30 for the full version and an upgrade", () => {
    for (const page of ["terms", "refund"]) {
      const html = read(`chill/${page}/index.html`);
      expect(html).toMatch(/\b7 days\b/);
      expect(html).toMatch(/30 days/);
      expect(html).toMatch(/upgrade/);
    }
    for (const language of LANGUAGES) {
      const [, chill, full] = WORDS[language]!.price.levels.rows.at(-1)!;
      expect([parseInt(String(chill)), parseInt(String(full))]).toEqual([7, 30]);
      expect(WORDS[language]!.buy.promise.join(" ")).toContain("7");
    }
  });

  it("get the seller's details at a release (deploy/fill-legal.sh)", () => {
    const dir = mkdtempSync(join(tmpdir(), "chill-legal-"));
    try {
      mkdirSync(join(dir, "chill"));
      for (const page of PAGES) for (const at of [page, `chill/${page}`]) cpSync(resolve(web, at), join(dir, at), { recursive: true });
      execFileSync(resolve(web, "../deploy/fill-legal.sh"), [dir], { env: { PATH: process.env.PATH ?? "", TP_LEGAL_NAME: "Ana Test", TP_LEGAL_IDNO: "1234567890123", TP_LEGAL_ADDRESS: "1 Example St" } });
      for (const page of PAGES) {
        const html = readFileSync(join(dir, "chill", page, "index.html"), "utf8");
        expect(html).not.toContain("{{LEGAL_");
        expect(html).toContain("Ana Test");
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
