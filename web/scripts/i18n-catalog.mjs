// The catalogues' check (localization spec §6.2, ADR 0098): `pnpm i18n:check [code…]` prints, for each language, how many
// of the UI's texts (`keys.gen.ts`) its catalogue has and what is wrong with the ones it has: an entry no text uses, a
// lost or an invented placeholder, a plural without exactly the forms its language needs (`Intl.PluralRules`), a text
// where a plural goes. It fails on a problem, not on a missing entry (it shows the English); `--complete` fails on those
// too, and `--missing` prints them as catalogue lines to fill in. `core/i18n/catalogs.test.ts` runs the same check.
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { WEB } from "./i18n-source.mjs";

/** @typedef {import("../src/lib/core/i18n/catalog").Catalog} Catalog */
/** @typedef {import("../src/lib/core/i18n/catalog").KeyInfo} KeyInfo */

/** The `{name}` placeholders of a text, sorted, each once. */
const placeholders = (/** @type {string} */ text) => [...new Set([...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]))].sort();

/** The plural forms a catalogue of `locale` gives, in CLDR's order. */
export const pluralForms = (/** @type {string} */ locale) => new Intl.PluralRules(locale).resolvedOptions().pluralCategories;

/**
 * What is wrong with a catalogue's entries, and the keys it lacks.
 * @param {Readonly<Record<string, KeyInfo>>} keys
 * @param {Catalog} catalog
 * @param {string} locale
 * @returns {{ problems: string[], missing: string[] }}
 */
export function checkCatalog(keys, catalog, locale) {
  const problems = [];
  const forms = pluralForms(locale);
  for (const [key, entry] of Object.entries(catalog)) {
    const say = (/** @type {string} */ what) => problems.push(`${JSON.stringify(key)}: ${what}`);
    const info = Object.hasOwn(keys, key) ? keys[key] : undefined;
    if (info === undefined) {
      say("no text of the UI has this key");
      continue;
    }
    if (info.kind !== "plural") {
      if (typeof entry !== "string") say("a text goes here, not plural forms");
      else if (entry.trim() === "") say("empty");
      else if (placeholders(entry).join() !== placeholders(key).join()) say(`placeholders {${placeholders(entry)}}, the English has {${placeholders(key)}}`);
      continue;
    }
    if (typeof entry !== "object" || entry === null) {
      say(`plural forms go here: ${forms.join(", ")}`);
      continue;
    }
    const got = Object.keys(entry);
    if (got.length !== forms.length || forms.some((f) => !got.includes(f))) say(`plural forms ${got.join(", ")}, want ${forms.join(", ")}`);
    // "{n}" may be left out of `one` where the English leaves it out ("Delete this task?"); every other name is needed.
    const [one, other] = key.split("|").map(placeholders);
    for (const [form, text] of Object.entries(entry)) {
      const have = placeholders(text);
      const extra = have.filter((n) => !one.includes(n) && !other.includes(n));
      const lost = other.filter((n) => !have.includes(n) && (form !== "one" || one.includes(n)));
      if (extra.length > 0 || lost.length > 0) say(`form ${form}: placeholders {${have}}, the English has {${other}}`);
    }
  }
  return { problems, missing: Object.keys(keys).filter((k) => !Object.hasOwn(catalog, k)) };
}

/** A missing key as a line of a catalogue, its English to be replaced. */
export function missingLine(/** @type {string} */ key, /** @type {KeyInfo} */ info, /** @type {string} */ locale) {
  const other = key.split("|")[1] ?? key;
  const value = info.kind === "plural" ? `{ ${pluralForms(locale).map((f) => `${f}: ${JSON.stringify(other)}`).join(", ")} }` : JSON.stringify(key);
  return `  ${JSON.stringify(key)}: ${value}, // ${info.kind === "text" ? "" : `${info.kind}, `}${info.in}`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const load = (/** @type {string} */ file) => import(pathToFileURL(join(WEB, "src/lib/core/i18n", file)).href);
  const { KEYS } = await load("keys.gen.ts");
  const { LANGUAGES, localeOf } = await load("languages.ts");
  const args = process.argv.slice(2);
  const asked = args.filter((a) => !a.startsWith("-"));
  const total = Object.keys(KEYS).length;
  let failed = false;
  for (const { code } of LANGUAGES) {
    if (code === "en" || (asked.length > 0 && !asked.includes(code))) continue;
    const catalog = (await load(`catalogs/${code}.ts`)).default;
    const { problems, missing } = checkCatalog(KEYS, catalog, localeOf(code));
    if (args.includes("--missing")) for (const key of missing) console.log(missingLine(key, KEYS[key], localeOf(code)));
    else console.log(`${code}: ${total - missing.length} of ${total} texts${problems.length ? `, ${problems.length} problems` : ""}`);
    for (const p of problems) console.error(`error ${code}: ${p}`);
    if (problems.length > 0 || (args.includes("--complete") && missing.length > 0)) failed = true;
  }
  if (failed) process.exit(1);
}
