// The languages of the page: the app's own 29, in its order (`src/lib/core/i18n/languages.ts`), English first. One is here once its
// words are (`src/landing-chill/words/`).
import { en } from "../../src/landing-chill/words/en.ts";
import { es } from "../../src/landing-chill/words/es.ts";
import { de } from "../../src/landing-chill/words/de.ts";
import { fr } from "../../src/landing-chill/words/fr.ts";
import { it } from "../../src/landing-chill/words/it.ts";
import { pt } from "../../src/landing-chill/words/pt.ts";
import { pl } from "../../src/landing-chill/words/pl.ts";
import { nl } from "../../src/landing-chill/words/nl.ts";
import { ru } from "../../src/landing-chill/words/ru.ts";
import { uk } from "../../src/landing-chill/words/uk.ts";
import { hi } from "../../src/landing-chill/words/hi.ts";
import { ja } from "../../src/landing-chill/words/ja.ts";
import { ko } from "../../src/landing-chill/words/ko.ts";
import { ro } from "../../src/landing-chill/words/ro.ts";
import { cs } from "../../src/landing-chill/words/cs.ts";
import { sv } from "../../src/landing-chill/words/sv.ts";
import { el } from "../../src/landing-chill/words/el.ts";
import { hu } from "../../src/landing-chill/words/hu.ts";
import { da } from "../../src/landing-chill/words/da.ts";
import { fi } from "../../src/landing-chill/words/fi.ts";
import { nb } from "../../src/landing-chill/words/nb.ts";
import { sk } from "../../src/landing-chill/words/sk.ts";
import { bg } from "../../src/landing-chill/words/bg.ts";
import { hr } from "../../src/landing-chill/words/hr.ts";
import { sl } from "../../src/landing-chill/words/sl.ts";
import { lt } from "../../src/landing-chill/words/lt.ts";
import { lv } from "../../src/landing-chill/words/lv.ts";
import { et } from "../../src/landing-chill/words/et.ts";
import { sr } from "../../src/landing-chill/words/sr.ts";

/** @type {Record<string, import("../../src/landing-chill/words/shape").Words>} */
export const WORDS = { en, es, de, fr, it, pt, pl, nl, ru, uk, hi, ja, ko, ro, cs, sv, el, hu, da, fi, nb, sk, bg, hr, sl, lt, lv, et, sr };
export const LANGUAGES = Object.keys(WORDS);

/** The BCP 47 tag of a language: Serbian is written in Latin letters here, and `sr` alone would mean Cyrillic. */
export const tagOf = (language) => (language === "sr" ? "sr-Latn" : language);

/** What is written in the serif of the headlines (`.lp-title`, `.lp-subtitle`, `h1`), the purchase's window included. */
export function headlines(language) {
  const w = WORDS[language];
  const titled = [w.grow, w.weather, w.mood, w.money, w.board, w.care, w.calendar, w.capture, w.also, w.price, w.price.levels, w.questions, w.sheet, w.sheet.owned, w.sheet.failed];
  return [w.hero.title, w.hero.accent, w.places.today, ...Object.values(w.places.names).map(([, place]) => place), w.midway, w.final, w.buy.price, ...titled.map(({ title }) => title)];
}
