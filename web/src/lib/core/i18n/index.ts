import type { Catalog, Names, ParamsArg, PluralEntry } from "./catalog";
import { localeOf, type LangCode } from "./languages";
import { named, site } from "../site";
import { languageChoice, readMirror, resolveLanguage, writeMirror, type LangChoice } from "./resolve";

// The UI's words (localization spec §6.1, ADR 0098). English text is the key: `t("Add task")`. English needs no
// catalogue (`t` returns its text); another language's catalogue is its own lazy chunk, awaited below at this module's
// top level, so every module that imports `t` (a module-level command title included) runs after it (spec §6.3).

export type { Catalog, KeyInfo, PluralEntry } from "./catalog";
export { isLangCode, languageName, LANGUAGES, type LangCode } from "./languages";
export { languageChoice, type LangChoice } from "./resolve";

type Vars = Readonly<Record<string, string | number>>;

let current: LangCode = "en";
let catalog: Catalog | null = null;
let plurals: Intl.PluralRules | undefined;
let numbers: Intl.NumberFormat | undefined;
let sources: Map<string, string> | undefined;
let reported = new Set<string>();
/** While `inEnglish` runs: the English of a placeholder's value that is itself a translation ("Theme: {title}"). */
let undo: ((text: string) => string) | undefined;
// The first gap of a page is told, not each: an unfinished catalogue would fill the console.
let reportMissing = (key: string): void => {
  if (reported.size === 1) console.warn(`i18n: no ${current} entry for ${JSON.stringify(key)}; showing the English`);
};

/** The running UI language. */
export const lang = (): LangCode => current;

/** The running UI language's `Intl` locale, for words in dates and numbers. */
export const locale = (): string => localeOf(current);

/**
 * A number in the UI language: as it is in English (`String(n)`, so English stays byte-identical: `1000`, `1.2`), else by
 * the language's `Intl.NumberFormat` (`1 000`, `1,2`; at most three fraction digits: round first).
 */
export function formatNumber(n: number): string {
  return current === "en" ? String(n) : (numbers ??= new Intl.NumberFormat(locale())).format(n);
}

/** "a", "a and b", "a, b and c": the parts of a sentence, in the UI language. */
export function formatList(items: readonly string[]): string {
  if (current !== "en") return new Intl.ListFormat(locale()).format(items);
  return items.length < 2 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

/**
 * The locale of a whole date or number formatted by `Intl` (spec §5: regional formats are not the UI language): the
 * device's locale (`device`, else Intl's default) when it speaks the UI language, so its order and separators stay
 * ("22 Nov 2026" on en-GB), else the UI language's locale, so the words are never another language's.
 */
export function regionalLocale(device: string = new Intl.DateTimeFormat().resolvedOptions().locale): string {
  return new Intl.Locale(device).language === new Intl.Locale(locale()).language ? device : locale();
}

/** Who hears of a key the loaded catalogue lacks (an unfinished one, a cached chunk of an older build); each key once. */
export function setMissingReporter(fn: (key: string) => void): void {
  reportMissing = fn;
}

/** Tests only: run `code` with `next` (`null`: none, English text). */
export function __setCatalogForTests(code: LangCode, next: Catalog | null): void {
  current = code;
  catalog = next;
  plurals = numbers = sources = undefined;
  reported = new Set();
}

function entry(key: string, plural: boolean): string | PluralEntry | undefined {
  if (catalog === null) return undefined;
  const e = Object.hasOwn(catalog, key) ? catalog[key] : undefined;
  if (e !== undefined && (typeof e === "object") === plural) return e;
  if (!reported.has(key)) {
    reported.add(key);
    reportMissing(key);
  }
  return undefined;
}

/** The words are written in todopia's name: there `t`, which runs for every text of a list, makes no call more. */
const OWN_NAME = site.key === "todopia";

/** A text in the site's name (ADR 0111), its placeholders filled; what they hold is a person's own and stays as it is. */
function fill(words: string, params: Vars | undefined): string {
  const text = OWN_NAME ? words : named(words);
  if (params === undefined) return text;
  return text.replace(/\{(\w+)\}/g, (m, name: string) => {
    if (!Object.hasOwn(params, name)) return m;
    const v = params[name]!;
    return typeof v === "number" ? formatNumber(v) : undo === undefined ? v : undo(v);
  });
}

/** `text` (an English literal) in the UI language, its `{name}` placeholders filled from `params` (a number by `formatNumber`). */
export function t<const S extends string>(text: S, ...params: ParamsArg<S>): string;
export function t(text: string, params?: Vars): string {
  const e = entry(text, false);
  return fill(typeof e === "string" ? e : text, params);
}

/** `t` for an English text whose meaning differs by place (`tc("menu", "Open")`); its key is `context|text`. */
export function tc<const S extends string>(context: string, text: S, ...params: ParamsArg<S>): string;
export function tc(context: string, text: string, params?: Vars): string {
  const e = entry(`${context}|${text}`, false);
  return fill(typeof e === "string" ? e : text, params);
}

/**
 * A count's words: English picks `one` for 1, else `other`; a catalogue's forms go by the language's plural rules. `{n}`
 * is the count, by `formatNumber`.
 */
export function tn<const O extends string, const X extends string>(n: number, one: O, other: X, ...params: ParamsArg<O | X, "n">): string;
export function tn(n: number, one: string, other: string, params?: Vars): string {
  const e = entry(`${one}|${other}`, true);
  const vars = { ...params, n };
  if (typeof e !== "object") return fill(n === 1 ? one : other, vars);
  plurals ??= new Intl.PluralRules(locale());
  return fill(e[plurals.select(n)] ?? e.other ?? other, vars);
}

/** A piece of a text drawn in parts: its words, or the name of a placeholder whose place the component fills itself. */
export type Piece<S extends string> = string | { slot: Names<S> };

/**
 * A sentence with a link, a key or a name in bold inside it, in pieces, so it stays one text in every language:
 * `{#each tx("or press {key} to jot one down") as p, i (i)}{#if typeof p === "string"}{p}{:else}<kbd>C</kbd>{/if}{/each}`.
 */
export function tx<const S extends string>(text: S): Piece<S>[] {
  const e = entry(text, false);
  const words = (typeof e === "string" ? e : text).split(/\{(\w+)\}/);
  return words.map((w, i) => (i % 2 === 1 ? { slot: w as Names<S> } : named(w))).filter((p) => p !== "");
}

/**
 * Search words of a command (`tk("trash, remove, bin")`): the list, and in another language its own words before the
 * English ones, so either finds it. A translation may have more or fewer words.
 */
export function tk(words: string): string[] {
  const english = words.split(", ");
  if (catalog === null) return english;
  const own = entry(words, false);
  return typeof own === "string" ? [...new Set([...own.split(/\s*[,、،]\s*/), ...english])].filter((w) => w !== "") : english;
}

/** Runs `fn` with the English texts, for the palette: a person who knows a command's English name finds it. Synchronous only. */
export function inEnglish<T>(fn: () => T): T {
  if (catalog === null) return fn();
  const saved = { current, catalog, numbers };
  const words = sourcesOf(catalog);
  current = "en";
  catalog = null;
  undo = (text) => words.get(text) ?? text;
  try {
    return fn();
  } finally {
    ({ current, catalog, numbers } = saved);
    undo = undefined;
  }
}

/** The English a translated text comes from (a title made at module load); `undefined` in English or when it is no whole entry. */
export function englishOf(text: string): string | undefined {
  return catalog === null ? undefined : sourcesOf(catalog).get(text);
}

/** A catalogue read backwards, built at the first question. */
function sourcesOf(from: Catalog): Map<string, string> {
  if (sources !== undefined) return sources;
  sources = new Map();
  for (const [key, e] of Object.entries(from)) if (typeof e === "string" && !sources.has(e)) sources.set(e, key.slice(key.indexOf("|") + 1));
  return sources;
}

const own = (): Storage | undefined => {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
};

/**
 * Mirrors the synced choice to the device, for the next start: called whenever the settings row is read or changes. The
 * running UI never changes language under the person's hands; `true` when the next start will speak another one.
 */
export function mirrorLanguage(synced: string): boolean {
  const choice = languageChoice(synced);
  writeMirror(own(), choice);
  return resolveLanguage(choice, navigator.languages) !== current;
}

/**
 * The person chose a language (`settings.language`): mirrors it and starts the app again in it. The reload waits a task,
 * so the mutation of the same run is in the outbox, which the engine writes to IndexedDB on `pagehide` (ADR 0010).
 */
export function switchLanguage(choice: LangChoice, reload: () => void = () => globalThis.location?.reload()): void {
  if (mirrorLanguage(choice)) setTimeout(reload);
}

/**
 * The UI language at start: the mirror, else the browser's. English where `localStorage` or `navigator` does not exist
 * (Node, a worker, the unit tests: Node's `navigator` reports the machine's locale); where reading `localStorage` throws
 * (blocked site data) the browser's languages still decide. The live demo's plan is written in English and framed by the
 * English landing, so it speaks English unless its address says otherwise (`/app/demo?lang=ru`).
 */
function startLanguage(): LangCode {
  // `in`, not `typeof`: reading a blocked `localStorage` throws, and `typeof` reads it.
  if (!("localStorage" in globalThis) || typeof navigator === "undefined") return "en";
  let storage: Storage | undefined;
  try {
    storage = globalThis.localStorage;
    if (storage === undefined) return "en";
  } catch {
    // Blocked: the browser decides.
  }
  if (typeof location !== "undefined" && /^\/app\/demo\/*$/.test(location.pathname)) {
    return languageChoice(new URLSearchParams(location.search).get("lang")) || "en";
  }
  return resolveLanguage(readMirror(storage), navigator.languages ?? [navigator.language]);
}

/** One dynamic import per language, so each catalogue is its own chunk (`assets/i18n-<code>-[hash].js`). */
const LOADERS: Record<Exclude<LangCode, "en">, () => Promise<{ default: Catalog }>> = {
  es: () => import("./catalogs/es"),
  de: () => import("./catalogs/de"),
  fr: () => import("./catalogs/fr"),
  it: () => import("./catalogs/it"),
  pt: () => import("./catalogs/pt"),
  pl: () => import("./catalogs/pl"),
  nl: () => import("./catalogs/nl"),
  ru: () => import("./catalogs/ru"),
  uk: () => import("./catalogs/uk"),
  hi: () => import("./catalogs/hi"),
  ja: () => import("./catalogs/ja"),
  ko: () => import("./catalogs/ko"),
  ro: () => import("./catalogs/ro"),
  cs: () => import("./catalogs/cs"),
  sv: () => import("./catalogs/sv"),
  el: () => import("./catalogs/el"),
  hu: () => import("./catalogs/hu"),
  da: () => import("./catalogs/da"),
  fi: () => import("./catalogs/fi"),
  nb: () => import("./catalogs/nb"),
  sk: () => import("./catalogs/sk"),
  bg: () => import("./catalogs/bg"),
  hr: () => import("./catalogs/hr"),
  sl: () => import("./catalogs/sl"),
  lt: () => import("./catalogs/lt"),
  lv: () => import("./catalogs/lv"),
  et: () => import("./catalogs/et"),
  sr: () => import("./catalogs/sr"),
};

current = startLanguage();
if (current !== "en") {
  try {
    catalog = (await LOADERS[current]()).default;
  } catch (e) {
    console.error(`i18n: the ${current} catalogue did not load; running in English`, e);
    current = "en";
  }
}
if (typeof document !== "undefined") document.documentElement.lang = locale();
