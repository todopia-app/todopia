import { createLazyChunk } from '../../core/lazy';

/** Every emoji there is, without the skin colours, and the words it is found by. `scripts/emoji-words.mjs` writes both. */
export interface EmojiGroup {
  id: string;
  /** In the person's language. */
  name: string;
  emoji: readonly string[];
}
/** `all.json`: the groups in Unicode's order, each with its emoji between spaces. */
export type EmojiList = readonly { id: string; emoji: string }[];

interface Entry {
  emoji: string;
  /** As it is written. */
  title: string;
  name: readonly string[];
  words: readonly string[];
}
export interface EmojiFinder {
  /** The best first; every word has to fit. */
  find(query: string): string[];
  /** One picture for a name of anything, `Cats`. `instead` comes before what is only near, `Loan` and `loans`. */
  suggest(name: string, instead?: string): string | undefined;
  titleOf(emoji: string): string | undefined;
  groups: readonly EmojiGroup[];
}
/** What `scripts/emoji-words.mjs` writes. `emoji`: for each, in the order of the list, its name, a tab and its other words. */
export interface EmojiWords {
  groups: readonly string[];
  emoji: string;
}

/** Without capitals and accents: `ё` is `е`, `é` is `e`. */
const plain = (text: string): string => text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').normalize('NFC');
const wordsIn = (text: string): string[] => plain(text).match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
/** Written without spaces: a word may stand anywhere. */
const UNSPACED = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/;

/** `cats` and `cat`, `кошки` and `кошка`: one word with two endings. */
function isNear(one: string, other: string): boolean {
  const [short, long] = [Math.min(one.length, other.length), Math.max(one.length, other.length)];
  let same = 0;
  while (same < short && one[same] === other[same]) same += 1;
  // `pet` in `pets`, but not `loan` and `loaf`.
  return long - same <= 2 && (same >= 4 || (same === 3 && short === 3));
}

function fit(asked: string, { name, words }: Entry): number {
  if (name.includes(asked)) return 8;
  if (words.includes(asked)) return 5;
  if (name.some((word) => word.startsWith(asked))) return 4;
  if (words.some((word) => word.startsWith(asked))) return 3;
  if (UNSPACED.test(asked) && [...name, ...words].some((word) => word.includes(asked))) return 3;
  if (name.some((word) => isNear(asked, word))) return 2;
  return words.some((word) => isNear(asked, word)) ? 1 : 0;
}

/** `usual` are what people take most: of two that fit as well, one of these comes first. */
export function emojiFinder(list: EmojiList, { groups: names, emoji: lines }: EmojiWords, usual: readonly string[] = []): EmojiFinder {
  const groups = list.map(({ id, emoji }, i): EmojiGroup => ({ id, name: names[i] ?? id, emoji: emoji.split(' ') }));
  const all = groups.flatMap(({ emoji }) => emoji);
  const entries = lines.split('\n').map((line, i): Entry => {
    const [title = '', others = ''] = line.split('\t');
    return { emoji: all[i]!, title, name: wordsIn(title), words: wordsIn(others) };
  });
  const ranked = (asked: readonly string[], favour = 10) =>
    entries
      .map((entry) => {
        const fits = asked.map((word) => fit(word, entry));
        const sum = fits.includes(0) ? 0 : fits.reduce((total, one) => total + one, 0);
        // `cat` is the cat before the cat with tears of joy.
        return { entry, score: sum && sum * 10 - Math.min(9, Math.abs(entry.name.length - asked.length) * 3) + (usual.includes(entry.emoji) ? favour : 0), isSure: fits.every((one) => one > 2) };
      })
      .filter(({ score }) => score > 0)
      .sort((a, b) => b.score - a.score);
  const titles = new Map(entries.map(({ emoji, title }) => [emoji, title]));
  return {
    find: (query) => {
      const asked = wordsIn(query);
      return asked.length ? ranked(asked).map(({ entry }) => entry.emoji) : [];
    },
    suggest: (name, instead) => {
      const asked = wordsIn(name).filter((word) => word.length > 2 || UNSPACED.test(word));
      if (!asked.length) return instead;
      const tries = [asked, ...asked.map((word) => [word])];
      const found = tries.map((words) => ranked(words, 40));
      const first = (isSure: boolean) => found.map((some) => some.find((one) => one.isSure || !isSure)?.entry.emoji).find((emoji) => emoji !== undefined);
      return first(true) ?? instead ?? first(false);
    },
    titleOf: (emoji) => titles.get(emoji),
    groups
  };
}

const finders = new Map<string, ReturnType<typeof createLazyChunk<EmojiFinder>>>();
/** The finder of one of the pages' languages: about 45 KB, so only for a window that asks. */
export function emojiIn(language: string, usual: readonly string[]) {
  const known = finders.get(language);
  if (known) return known;
  const made = createLazyChunk(async () => {
    const [list, words] = await Promise.all([import('./all.json'), import(`../words/${language}/emoji.json`) as Promise<{ default: EmojiWords }>]);
    return emojiFinder(list.default, words.default, usual);
  });
  finders.set(language, made);
  return made;
}
