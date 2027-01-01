import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { LANGUAGES } from "./words.mjs";

// The first visit in the visitor's language (`public/chill/first-visit.js`), as a browser runs it: alone, before anything else.
const source = readFileSync(resolve(import.meta.dirname, "../../public/chill/first-visit.js"), "utf8");

interface Visit {
  at?: string;
  languages?: string[];
  stored?: string | null;
  userAgent?: string;
  webdriver?: boolean;
  blocked?: boolean;
}
/** Where the visitor is sent, or `null`. */
function visit({ at = "https://chillplanner.com/", languages = ["en-US"], stored = null, userAgent = "Mozilla/5.0 (iPhone) Instagram 300", webdriver = false, blocked = false }: Visit): string | null {
  const { pathname, search, hash } = new URL(at);
  let to: string | null = null;
  const getItem = () => {
    if (blocked) throw new Error("forbidden");
    return stored;
  };
  runInNewContext(source, { location: { pathname, search, hash, replace: (next: string) => void (to = next) }, navigator: { languages, userAgent, webdriver }, localStorage: { getItem }, document: { documentElement: { style: {} } }, setTimeout: () => 0 });
  return to;
}

describe("the first visit", () => {
  it("knows the languages of the page", () => {
    for (const language of LANGUAGES) expect(visit({ languages: [language] }), language).toBe(language === "en" ? null : `/${language}`);
  });
  it("goes to the browser's first language that the page has, by whatever name", () => {
    expect(visit({ languages: ["de-CH", "fr"] })).toBe("/de");
    expect(visit({ languages: ["zh-TW", "ja-JP", "en"] })).toBe("/ja");
    expect(visit({ languages: ["nn-NO"] })).toBe("/nb");
    expect(visit({ languages: ["zh", "ar"] })).toBe(null);
    expect(visit({ languages: ["en-GB", "de"] })).toBe(null);
    expect(visit({ languages: ["constructor"] })).toBe(null);
  });
  it("keeps what the address carries", () => {
    expect(visit({ at: "https://chillplanner.com/?utm_source=ig&utm_campaign=a%20b&theme=ann#price", languages: ["es"] })).toBe("/es?utm_source=ig&utm_campaign=a%20b&theme=ann#price");
    expect(visit({ at: "http://localhost:5173/chill/?theme=mint", languages: ["ko"] })).toBe("/chill/ko?theme=mint");
  });
  it("follows a choice before the browser, English too: nobody is sent back who came for it", () => {
    expect(visit({ languages: ["de"], stored: "fr" })).toBe("/fr");
    expect(visit({ languages: ["de"], stored: "en" })).toBe(null);
    expect(visit({ languages: ["de"], stored: "nonsense" })).toBe("/de");
    expect(visit({ languages: ["de"], blocked: true })).toBe("/de");
  });
  it("leaves robots at the English page", () => {
    for (const userAgent of ["Mozilla/5.0 (compatible; Googlebot/2.1)", "facebookexternalhit/1.1", "bot"]) expect(visit({ languages: ["de"], userAgent })).toBe(null);
    expect(visit({ languages: ["de"], userAgent: "Mozilla/5.0 (Linux; Android 14; CUBOT X70)" })).toBe("/de");
    expect(visit({ languages: ["de"], webdriver: true })).toBe(null);
  });
});
