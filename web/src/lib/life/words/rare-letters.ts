import type { Language } from './speech';

/**
 * The letters of the headline font that only people write, `鬱` in the title of a book: a hundred slices, of which a browser
 * fetches the ones it needs. The list of the slices alone is 10 KB, so it comes with the language and not with everybody's styles.
 */
const SLICES: Partial<Record<Language, () => Promise<{ default: string }>>> = {
  ja: () => import('./kaisei-rare.css?url'),
  ko: () => import('./gowun-rare.css?url')
};

const linked = new Set<string>();

/** Nothing waits for it: until they are here the system draws these letters. */
export function fetchRareLetters(language: Language): void {
  if (!SLICES[language] || linked.has(language)) return;
  linked.add(language);
  SLICES[language]()
    .then(({ default: href }) => document.head.append(Object.assign(document.createElement('link'), { rel: 'stylesheet', href })))
    .catch(() => linked.delete(language));
}
