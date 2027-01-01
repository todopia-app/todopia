import { describe, expect, it } from "vitest";
import { isLangCode, languageName, languageOfTag, LANGUAGES, localeOf } from "./languages";
import { LANG_MIRROR_KEY, languageChoice, readMirror, resolveLanguage, writeMirror } from "./resolve";

function memoryStorage(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
}

const blocked = (): never => {
  throw new Error("blocked");
};
const throwing = { getItem: blocked, setItem: blocked, removeItem: blocked };

describe("languages", () => {
  it("lists the 29 languages once each, with locales Intl knows", () => {
    expect(LANGUAGES).toHaveLength(29);
    expect(new Set(LANGUAGES.map((l) => l.code)).size).toBe(29);
    const locales = LANGUAGES.map((l) => localeOf(l.code));
    expect(Intl.DateTimeFormat.supportedLocalesOf(locales)).toEqual(locales);
    expect(localeOf("sr")).toBe("sr-Latn");
    expect(languageName("nb")).toBe("Norsk");
  });

  it("knows only the listed codes", () => {
    expect(isLangCode("ru")).toBe(true);
    expect(["", "ru-RU", "xx", null, undefined].some(isLangCode)).toBe(false);
  });

  it("reads a browser's tag, a relative of ours included", () => {
    expect(["de-CH", "RU", "no", "nn-NO", "mo", "sh", "bs-Latn-BA", "cnr", "sr-Cyrl-RS"].map(languageOfTag)).toEqual(["de", "ru", "nb", "nb", "ro", "hr", "hr", "sr", "sr"]);
    expect(["zh-CN", "constructor", ""].map(languageOfTag)).toEqual([undefined, undefined, undefined]);
  });
});

describe("resolveLanguage", () => {
  it("takes the choice over the browser", () => {
    expect(resolveLanguage("ru", ["en-US"])).toBe("ru");
    expect(resolveLanguage("en", ["ru-RU"])).toBe("en");
  });

  it("follows the first of the browser's languages that is ours under Auto, else English", () => {
    expect(resolveLanguage("", ["zh-CN", "ru-RU", "en-US"])).toBe("ru");
    expect(resolveLanguage("", ["zh-CN"])).toBe("en");
    expect(resolveLanguage("", [])).toBe("en");
  });

  it("reads an unknown choice as Auto", () => {
    expect(languageChoice("xx")).toBe("");
    expect(languageChoice(undefined)).toBe("");
    expect(languageChoice("fi")).toBe("fi");
  });
});

describe("the device mirror", () => {
  it("keeps a choice under tp.lang and nothing for Auto", () => {
    const s = memoryStorage();
    expect(readMirror(s)).toBe("");
    writeMirror(s, "ru");
    expect(LANG_MIRROR_KEY).toBe("tp.lang");
    expect(s.getItem("tp.lang")).toBe("ru");
    expect(readMirror(s)).toBe("ru");
    writeMirror(s, "");
    expect(s.getItem("tp.lang")).toBeNull();
  });

  it("reads garbage as Auto and never throws", () => {
    expect(readMirror(memoryStorage({ [LANG_MIRROR_KEY]: "klingon" }))).toBe("");
    expect(readMirror(undefined)).toBe("");
    expect(readMirror(throwing)).toBe("");
    expect(() => writeMirror(throwing, "ru")).not.toThrow();
    expect(() => writeMirror(throwing, "")).not.toThrow();
  });
});
