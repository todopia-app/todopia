// The languages of the UI (localization spec §5, ADR 0098): the one list on the web, Chill Planner's 29 in the order they
// are offered. A code is the language's BCP 47 primary subtag; `name` is the language's name in itself (a language switch
// always shows it so); `locale` is the `Intl` locale its words, dates and numbers are formatted in, where it is more than
// the code: Serbian is written in Latin letters here, and `sr` alone means Cyrillic. Adding a language: its entry here, its
// catalogue `catalogs/<code>.ts` and its loader in `index.ts`.

export const LANGUAGES = [
  { code: "en", name: "English" },
  { code: "es", name: "Español" },
  { code: "de", name: "Deutsch" },
  { code: "fr", name: "Français" },
  { code: "it", name: "Italiano" },
  { code: "pt", name: "Português" },
  { code: "pl", name: "Polski" },
  { code: "nl", name: "Nederlands" },
  { code: "ru", name: "Русский" },
  { code: "uk", name: "Українська" },
  { code: "hi", name: "हिन्दी" },
  { code: "ja", name: "日本語" },
  { code: "ko", name: "한국어" },
  { code: "ro", name: "Română" },
  { code: "cs", name: "Čeština" },
  { code: "sv", name: "Svenska" },
  { code: "el", name: "Ελληνικά" },
  { code: "hu", name: "Magyar" },
  { code: "da", name: "Dansk" },
  { code: "fi", name: "Suomi" },
  { code: "nb", name: "Norsk" },
  { code: "sk", name: "Slovenčina" },
  { code: "bg", name: "Български" },
  { code: "hr", name: "Hrvatski" },
  { code: "sl", name: "Slovenščina" },
  { code: "lt", name: "Lietuvių" },
  { code: "lv", name: "Latviešu" },
  { code: "et", name: "Eesti" },
  { code: "sr", name: "Srpski" },
] as const;

export type LangCode = (typeof LANGUAGES)[number]["code"];

const LOCALES: Partial<Record<LangCode, string>> = { sr: "sr-Latn" };

/** What a browser may call a language that is read here under another code. */
const ALIASES: Readonly<Record<string, LangCode>> = { no: "nb", nn: "nb", mo: "ro", sh: "hr", bs: "hr", cnr: "sr" };

export function isLangCode(v: unknown): v is LangCode {
  return LANGUAGES.some((l) => l.code === v);
}

/** The `Intl` locale of a language. */
export const localeOf = (code: LangCode): string => LOCALES[code] ?? code;

/** A language's name in itself. */
export const languageName = (code: LangCode): string => LANGUAGES.find((l) => l.code === code)!.name;

/** The language a browser's tag (`de-CH`, `nn-NO`) means among ours, else `undefined`. */
export function languageOfTag(tag: string): LangCode | undefined {
  const primary = tag.split("-", 1)[0]!.toLowerCase();
  return isLangCode(primary) ? primary : Object.hasOwn(ALIASES, primary) ? ALIASES[primary] : undefined;
}
