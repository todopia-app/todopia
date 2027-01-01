import type { Formats } from './formats';

/** The languages and the plural categories every `f.count` of a translation has to name. */
export const PLANNED = {
  en: { name: 'English', plurals: ['one', 'other'] },

  es: { name: 'Español', plurals: ['one', 'many', 'other'] },
  de: { name: 'Deutsch', plurals: ['one', 'other'] },
  fr: { name: 'Français', plurals: ['one', 'many', 'other'] },
  it: { name: 'Italiano', plurals: ['one', 'many', 'other'] },
  pt: { name: 'Português', plurals: ['one', 'many', 'other'] },
  pl: { name: 'Polski', plurals: ['one', 'few', 'many', 'other'] },
  nl: { name: 'Nederlands', plurals: ['one', 'other'] },
  ru: { name: 'Русский', plurals: ['one', 'few', 'many', 'other'] },
  uk: { name: 'Українська', plurals: ['one', 'few', 'many', 'other'] },
  hi: { name: 'हिन्दी', plurals: ['one', 'other'] },

  ja: { name: '日本語', plurals: ['other'] },
  ko: { name: '한국어', plurals: ['other'] },

  ro: { name: 'Română', plurals: ['one', 'few', 'other'] },
  cs: { name: 'Čeština', plurals: ['one', 'few', 'many', 'other'] },
  sv: { name: 'Svenska', plurals: ['one', 'other'] },
  el: { name: 'Ελληνικά', plurals: ['one', 'other'] },
  hu: { name: 'Magyar', plurals: ['one', 'other'] },
  da: { name: 'Dansk', plurals: ['one', 'other'] },
  fi: { name: 'Suomi', plurals: ['one', 'other'] },
  nb: { name: 'Norsk', plurals: ['one', 'other'] },
  sk: { name: 'Slovenčina', plurals: ['one', 'few', 'many', 'other'] },
  bg: { name: 'Български', plurals: ['one', 'other'] },
  hr: { name: 'Hrvatski', plurals: ['one', 'few', 'other'] },

  sl: { name: 'Slovenščina', plurals: ['one', 'two', 'few', 'other'] },
  lt: { name: 'Lietuvių', plurals: ['one', 'few', 'many', 'other'] },
  lv: { name: 'Latviešu', plurals: ['zero', 'one', 'other'] },
  et: { name: 'Eesti', plurals: ['one', 'other'] },
  /** In Latin letters: most Serbian on the web is, everybody reads it, and it needs no other font. */
  sr: { name: 'Srpski', plurals: ['one', 'few', 'other'] },
} as const satisfies Record<string, { name: string; plurals: readonly Intl.LDMLPluralRule[] }>;

export type Planned = keyof typeof PLANNED;

/** `(f: FormatsIn<'ru'>): PlannerTexts => …`: a plural without `few` does not compile. */
export type FormatsIn<L extends Planned> = Formats<(typeof PLANNED)[L]['plurals'][number]>;
