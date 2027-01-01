/** What a browser calls a language where that is more than its id: Serbian is written in Latin letters here, `sr` alone means Cyrillic. */
const TAGS: Record<string, string> = { sr: 'sr-Latn' };
export const tagOf = (language: string): string => TAGS[language] ?? language;

const languageOf = (tag: string): string => tag.split('-')[0]!.toLowerCase();

/**
 * The language with the person's region, for numbers and dates: German on a Swiss phone is `de-CH`, also when the phone
 * itself speaks French. A bare `en` means that no region is known.
 */
export function localeFor(language: string, preferred: readonly string[]): string {
  const same = preferred.find((tag) => languageOf(tag) === language && regionOf(tag));
  const region = regionOf(same) ?? preferred.map(regionOf).find((one) => one !== undefined);
  return region ? `${tagOf(language)}-${region}` : tagOf(language);
}

function regionOf(tag: string | undefined): string | undefined {
  try {
    return tag ? new Intl.Locale(tag).region : undefined;
  } catch {
    return undefined; // a browser may say anything
  }
}
