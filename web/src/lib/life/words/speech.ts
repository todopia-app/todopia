import type { MomentTexts } from './en/moments';
import type { PlannerTexts } from './en/planner';
import type { SampleTexts } from './en/sample';
import type { Voice } from './english';
import { formatsFor, type Formats, type Habits } from './formats';
import type { Grammar } from './grammar';
import { localeFor } from './locale';

/** Everything a planner needs to speak a language. */
export interface PlannerSpeech extends Voice {
  readonly pages: PlannerTexts;
  readonly capture: Grammar;
}

/** The words of one language: what the pages say, how quick add reads, and the filled example. Each file is a chunk. */
interface Library {
  moments: () => Promise<{ moments: (f: Formats) => MomentTexts }>;
  planner: () => Promise<{ planner: (f: Formats) => PlannerTexts }>;
  sample: () => Promise<{ sample: () => SampleTexts }>;
  capture: () => Promise<{ grammar: Grammar }>;
}

const LIBRARIES = {
  en: { moments: () => import('./en/moments'), planner: () => import('./en/planner'), sample: () => import('./en/sample'), capture: () => import('./en/capture') },
  de: { moments: () => import('./de/moments'), planner: () => import('./de/planner'), sample: () => import('./de/sample'), capture: () => import('./de/capture') },
  ru: { moments: () => import('./ru/moments'), planner: () => import('./ru/planner'), sample: () => import('./ru/sample'), capture: () => import('./ru/capture') },
  uk: { moments: () => import('./uk/moments'), planner: () => import('./uk/planner'), sample: () => import('./uk/sample'), capture: () => import('./uk/capture') },
  es: { moments: () => import('./es/moments'), planner: () => import('./es/planner'), sample: () => import('./es/sample'), capture: () => import('./es/capture') },
  pl: { moments: () => import('./pl/moments'), planner: () => import('./pl/planner'), sample: () => import('./pl/sample'), capture: () => import('./pl/capture') },
  pt: { moments: () => import('./pt/moments'), planner: () => import('./pt/planner'), sample: () => import('./pt/sample'), capture: () => import('./pt/capture') },
  it: { moments: () => import('./it/moments'), planner: () => import('./it/planner'), sample: () => import('./it/sample'), capture: () => import('./it/capture') },
  nl: { moments: () => import('./nl/moments'), planner: () => import('./nl/planner'), sample: () => import('./nl/sample'), capture: () => import('./nl/capture') },
  hi: { moments: () => import('./hi/moments'), planner: () => import('./hi/planner'), sample: () => import('./hi/sample'), capture: () => import('./hi/capture') },
  fr: { moments: () => import('./fr/moments'), planner: () => import('./fr/planner'), sample: () => import('./fr/sample'), capture: () => import('./fr/capture') },
  ja: { moments: () => import('./ja/moments'), planner: () => import('./ja/planner'), sample: () => import('./ja/sample'), capture: () => import('./ja/capture') },
  ko: { moments: () => import('./ko/moments'), planner: () => import('./ko/planner'), sample: () => import('./ko/sample'), capture: () => import('./ko/capture') },
  ro: { moments: () => import('./ro/moments'), planner: () => import('./ro/planner'), sample: () => import('./ro/sample'), capture: () => import('./ro/capture') },
  cs: { moments: () => import('./cs/moments'), planner: () => import('./cs/planner'), sample: () => import('./cs/sample'), capture: () => import('./cs/capture') },
  el: { moments: () => import('./el/moments'), planner: () => import('./el/planner'), sample: () => import('./el/sample'), capture: () => import('./el/capture') },
  sk: { moments: () => import('./sk/moments'), planner: () => import('./sk/planner'), sample: () => import('./sk/sample'), capture: () => import('./sk/capture') },
  bg: { moments: () => import('./bg/moments'), planner: () => import('./bg/planner'), sample: () => import('./bg/sample'), capture: () => import('./bg/capture') },
  hu: { moments: () => import('./hu/moments'), planner: () => import('./hu/planner'), sample: () => import('./hu/sample'), capture: () => import('./hu/capture') },
  hr: { moments: () => import('./hr/moments'), planner: () => import('./hr/planner'), sample: () => import('./hr/sample'), capture: () => import('./hr/capture') },
  sv: { moments: () => import('./sv/moments'), planner: () => import('./sv/planner'), sample: () => import('./sv/sample'), capture: () => import('./sv/capture') },
  sl: { moments: () => import('./sl/moments'), planner: () => import('./sl/planner'), sample: () => import('./sl/sample'), capture: () => import('./sl/capture') },
  da: { moments: () => import('./da/moments'), planner: () => import('./da/planner'), sample: () => import('./da/sample'), capture: () => import('./da/capture') },
  sr: { moments: () => import('./sr/moments'), planner: () => import('./sr/planner'), sample: () => import('./sr/sample'), capture: () => import('./sr/capture') },
  nb: { moments: () => import('./nb/moments'), planner: () => import('./nb/planner'), sample: () => import('./nb/sample'), capture: () => import('./nb/capture') },
  lt: { moments: () => import('./lt/moments'), planner: () => import('./lt/planner'), sample: () => import('./lt/sample'), capture: () => import('./lt/capture') },
  fi: { moments: () => import('./fi/moments'), planner: () => import('./fi/planner'), sample: () => import('./fi/sample'), capture: () => import('./fi/capture') },
  lv: { moments: () => import('./lv/moments'), planner: () => import('./lv/planner'), sample: () => import('./lv/sample'), capture: () => import('./lv/capture') },
  et: { moments: () => import('./et/moments'), planner: () => import('./et/planner'), sample: () => import('./et/sample'), capture: () => import('./et/capture') }
} satisfies Record<string, Library>;

export type Language = keyof typeof LIBRARIES;
export const LANGUAGES = Object.keys(LIBRARIES) as Language[];
/** The language of the interface where the pages have its words, else English. */
export const spokenLanguage = (id: string): Language => (Object.hasOwn(LIBRARIES, id) ? (id as Language) : 'en');

const formatsIn = (language: Language, chosen?: Habits): Formats => formatsFor(localeFor(language, typeof navigator === 'undefined' ? [] : navigator.languages), chosen);

export async function loadPlannerSpeech(language: Language, chosen?: Habits): Promise<PlannerSpeech> {
  const library: Library = LIBRARIES[language];
  const f = formatsIn(language, chosen);
  const [{ moments }, { planner }, { grammar }] = await Promise.all([library.moments(), library.planner(), library.capture()]);
  return { language, f, moments: moments(f), pages: planner(f), capture: grammar };
}

export async function loadSample(language: Language): Promise<SampleTexts> {
  return (await (LIBRARIES[language] as Library).sample()).sample();
}
