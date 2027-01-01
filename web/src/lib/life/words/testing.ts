/** For tests: what the compiler cannot see in a translation. */
type Said = (...args: unknown[]) => unknown;

const numbersIn = (text: string): string => text.replace(/[^\d]/g, '');
/** Arguments that can be found again in a text, however numbers are written. */
const marks = (count: number): string[] => Array.from({ length: count }, (_, i) => String(7001 + i * 111));

/** The names of texts in which a translation leaves out something the English text says. */
export function dropped(source: unknown, translation: unknown, name = ''): string[] {
  if (typeof source === 'function') {
    const given = marks(source.length);
    const said = (texts: unknown) => numbersIn(String((texts as Said)(...given)));
    const [here, there] = [said(source), said(translation)];
    return given.some((mark) => here.includes(mark) && !there.includes(mark)) ? [name] : [];
  }
  if (typeof source === 'string') {
    const stars = (text: string) => text.split('*').length;
    return stars(source) === stars(String(translation)) && String(translation).trim() ? [] : [name];
  }
  return Object.entries(source as object).flatMap(([key, value]) => dropped(value, (translation as Record<string, unknown>)[key], name ? `${name}.${key}` : key));
}

/** Every text by its name, functions with a few examples: `goals.sub` → `['0 growing, 0 harvested', …]`. */
export function spoken(texts: unknown, name = ''): Record<string, string[]> {
  if (typeof texts === 'string') return { [name]: [texts] };
  if (typeof texts === 'function') return { [name]: EXAMPLES.map((example) => String((texts as Said)(...Array<unknown>(texts.length).fill(example)))) };
  return Object.assign({}, ...Object.entries(texts as object).map(([key, value]) => spoken(value, name ? `${name}.${key}` : key))) as Record<string, string[]>;
}
/** Numbers for the plurals, a word for the names. Texts only put them in their place, so either fits anywhere. */
const EXAMPLES = [0, 1, 2, 5, 'X'];

/** What the English text was when a translation was made, short: it changes with the wording, not with the code around it. */
export function printOf(examples: readonly string[]): string {
  let sum = 0x811c9dc5;
  for (const letter of examples.join('\n')) sum = Math.imul(sum ^ letter.codePointAt(0)!, 0x01000193) >>> 0;
  return sum.toString(36);
}

/** The prints a translation was made from, by the names of the texts: `<language>/source.json`. */
export type Prints = Record<string, string>;
export const printsOf = (texts: unknown): Prints => Object.fromEntries(Object.entries(spoken(texts)).map(([name, examples]) => [name, printOf(examples)]));

/** Compares what English says now with what a translation was made from. */
export function staleness(now: Prints, madeFrom: Prints): { missing: string[]; stale: string[]; gone: string[] } {
  return {
    missing: Object.keys(now).filter((name) => !(name in madeFrom)),
    stale: Object.keys(now).filter((name) => name in madeFrom && madeFrom[name] !== now[name]),
    gone: Object.keys(madeFrom).filter((name) => !(name in now))
  };
}

/** Every text once, for counting words. */
export const allTexts = (texts: unknown): string[] => Object.values(spoken(texts)).map((examples) => examples.at(-1)!);
