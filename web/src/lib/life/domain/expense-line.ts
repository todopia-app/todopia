import type { Grammar } from '../words/grammar';
import { DEFAULT_BUDGETS } from './blank';
import { CURRENCY_IDS, type CurrencyId } from './currencies';
import { categoryOf, halfWidth, readJotsIn, toNumber } from './jots';
import type { Account, Spend } from './types';

/**
 * One line that is a whole expense: `fish 100 cash usd` is what it was, how much, and who paid. The account is found by its
 * name, the category by what the person chose for the same thing before, else by the words of the language.
 */
export interface ExpenseLine {
  title: string;
  amount?: number;
  /** As written beside the amount. */
  currency?: CurrencyId;
  category?: string;
  account?: string;
}

export interface LineReader {
  grammar: Grammar;
  now: Date;
  /** With the names they are shown by. */
  accounts: readonly (Pick<Account, 'id' | 'currency'> & { name: string })[];
  /** The account an amount without a word about it is paid from, and its currency. */
  usual?: string;
  currency: CurrencyId;
  /** The planner's own. Its sign names it, also beside an account in other money. */
  main: CurrencyId;
  sign: (currency: CurrencyId) => string;
  /** What was written before, and how it is called on the screen. */
  past: readonly Spend[];
  nameOf: (spend: Spend) => string;
  /** The person's own, by the names on the screen. */
  categories: readonly { id: string; name: string }[];
}

/** `1,200` and `1 200` are twelve hundred, as in quick add. */
const AMOUNT = String.raw`(\d{1,3}(?:[ \u00a0\u202f.,]\d{3})+(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?)(?![\d%])`;
/** Without capitals and accents: `cafe` is `Café`, `елка` is `ёлка`. The voiced kana keep their marks. */
const plain = (text: string): string => text.toLocaleLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').normalize('NFC').trim();
const wordsIn = (text: string): string[] => plain(text).match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];

/**
 * `нал` begins `Наличные`, `картой` is `Карта` with another ending; `налог` and `картошка` are neither. `endings` are those
 * that say nothing but “with it”: `kártyával` is `Kártya`.
 */
function isSameWord(typed: string, name: string, endings: readonly string[] = []): boolean {
  if (typed === name) return true;
  if (typed.length >= 3 && name.startsWith(typed)) return true;
  let same = 0;
  while (same < Math.min(typed.length, name.length) && typed[same] === name[same]) same += 1;
  if (same >= 4 && typed.length - same <= 2 && name.length - same <= 2) return true;
  return endings.some((ending) => typed.endsWith(ending) && isSameWord(typed.slice(0, -ending.length), name));
}

interface Piece {
  word: string;
  from: number;
  to: number;
}
const piecesOf = (line: string): Piece[] => [...line.matchAll(/[\p{L}\p{M}\p{N}.,]+|[^\s\p{L}\p{M}\p{N}]+/gu)].map((match) => ({ word: plain(match[0]), from: match.index, to: match.index + match[0].length }));

/** Where a line names accounts, with the little words around them, and which could be meant. */
interface Mention {
  ids: string[];
  from: number;
  to: number;
  weight: number;
}
/** The one that says most; accounts of one name are told apart later. */
function better(best: Mention | null, found: Mention): Mention {
  if (!best || found.weight > best.weight) return found;
  return found.weight === best.weight && found.from === best.from ? { ...best, ids: [...best.ids, ...found.ids] } : best;
}

/** What says how much and in what: behind an account nothing else may stand. */
function moneyWords({ money, moneyBefore = {} }: Grammar): ReadonlySet<string> {
  const words = [...Object.values(money), ...Object.values(moneyBefore)].flat().map((word) => plain(word.split('!')[0]!));
  return new Set([...CURRENCY_IDS.map((id) => id.toLowerCase()), ...words]);
}

/** A whole name of several words counts anywhere, any other only at the end: `map 30` and `карта памяти 300` are things. */
function mentionOf(line: string, accounts: LineReader['accounts'], grammar: Grammar): Mention | null {
  const pieces = piecesOf(line);
  const money = moneyWords(grammar);
  const isMoney = ({ word }: Piece) => /^\d/.test(word) || money.has(word) || !/\p{L}/u.test(word);
  const before = grammar.beforeAccount.map(wordsIn);
  const after = (grammar.afterAccount ?? []).map(plain);
  /** `from the`, `out of my`: how many pieces in front of `start` only lead to the account. */
  const leading = (start: number): number => {
    const found = Math.max(0, ...before.filter((words) => words.length && words.length <= start && words.every((word, i) => pieces[start - words.length + i]!.word === word)).map((words) => words.length));
    return found ? found + leading(start - found) : 0;
  };
  let best: Mention | null = null;
  for (const { id, name } of accounts) {
    const wanted = wordsIn(name);
    if (!wanted.length) continue;
    for (let start = 0; start < pieces.length; start++) {
      let count = 0;
      while (count < wanted.length && pieces[start + count] && isSameWord(pieces[start + count]!.word, wanted[count]!, after)) count += 1;
      if (!count) continue;
      const first = start - leading(start);
      let end = start + count;
      while (pieces[end] && after.includes(pieces[end]!.word)) end += 1;
      const isWhole = count === wanted.length && wanted.every((word, i) => pieces[start + i]!.word === word);
      const isLast = pieces.slice(end).every(isMoney);
      // Nothing but an account's name is a thing that is called so.
      const hasThing = pieces.some((piece, i) => (i < first || i >= end) && !isMoney(piece));
      if (!hasThing || !(isLast || (isWhole && wanted.length > 1))) continue;
      const exact = wanted.slice(0, count).filter((word, i) => pieces[start + i]!.word === word).length;
      best = better(best, { ids: [id], from: pieces[first]!.from, to: pieces[end - 1]!.to, weight: count * 10 + exact * 3 + (isWhole ? 5 : 0) });
    }
  }
  return best;
}

const KATAKANA = /[\p{Script=Katakana}ー]/u;
/** The same where words stand without spaces, `昼食800円カードで`: a name, or how it begins, at the end of the line. */
function mentionWithin(line: string, accounts: LineReader['accounts'], grammar: Grammar): Mention | null {
  const text = line.toLocaleLowerCase();
  const money = [...moneyWords(grammar)].sort((a, b) => b.length - a.length);
  const isMoney = (part: string): boolean => !/\p{L}/u.test(money.reduce((rest, word) => rest.replaceAll(word, ' '), part));
  const after = [...(grammar.afterAccount ?? [])].sort((a, b) => b.length - a.length);
  let best: Mention | null = null;
  for (const { id, name } of accounts) {
    const wanted = name.toLocaleLowerCase().trim();
    for (let size = wanted.length; size >= 2; size--) {
      const from = text.lastIndexOf(wanted.slice(0, size));
      // `メモリーカード` is a thing: a word of these letters begins where others end.
      if (from < 0 || (KATAKANA.test(wanted[0]!) && KATAKANA.test(text[from - 1] ?? ''))) continue;
      let to = from + size;
      to += (after.find((word) => text.startsWith(word, to)) ?? '').length;
      if (!isMoney(text.slice(to)) || isMoney(text.slice(0, from))) continue;
      best = better(best, { ids: [id], from, to, weight: size * 10 + (size === wanted.length ? 5 : 0) });
      break;
    }
  }
  return best;
}

type Filing = Pick<LineReader, 'past' | 'nameOf' | 'categories'>;

/** What the same thing was filed under the last time; what was put right since counts. */
function categoryBefore(title: string, { past, nameOf }: Filing): string | undefined {
  const wanted = plain(title);
  let last: Spend | undefined;
  for (const spend of past) if (plain(nameOf(spend)) === wanted && (!last || spend.date > last.date || (spend.date === last.date && (spend.at ?? 0) >= (last.at ?? 0)))) last = spend;
  return last?.cat;
}

/** Those a new planner has; what their names say the words of the language know better: `dog food` is not for Food. */
const OURS: readonly string[] = DEFAULT_BUDGETS.map(({ id }) => id);
/** `toys kids` under a category Kids. */
function categoryNamed(title: string, categories: Filing['categories']): string | undefined {
  const words = wordsIn(title);
  return categories.find(({ name }) => {
    const wanted = wordsIn(name);
    return wanted.length > 0 && wanted.every((one) => words.some((word) => isSameWord(word, one)));
  })?.id;
}

/** What was chosen for the same thing before, else the person's own category it names, else `guess`, what the language makes of it (`fun` is none). Never one that is gone: a thing of that kind has none, `''`. */
export function categoryFor(title: string, guess: string | undefined, filing: Filing): string | undefined {
  const isThere = (id: string | undefined): id is string => filing.categories.some((one) => one.id === id);
  const own = filing.categories.filter(({ id }) => !OURS.includes(id));
  return [categoryBefore(title, filing), categoryNamed(title, own), guess === 'fun' ? undefined : guess, categoryNamed(title, filing.categories), guess].find(isThere) ?? (guess === undefined ? undefined : '');
}

export function readExpenseLine(whole: string, reader: LineReader): ExpenseLine {
  // Quick add parts things with a comma; here all of it is one: `fish, $100, cash usd`.
  const line = halfWidth(whole).replace(/[,;،、，](?!\d)/g, ' ');
  const { grammar, now, accounts, usual, currency, main, sign } = reader;
  const isRunOn = grammar.edges === 'none';
  const mention = (isRunOn ? mentionWithin : mentionOf)(line, accounts, grammar);
  let rest = mention ? `${line.slice(0, mention.from)} ${line.slice(mention.to)}` : line;

  // `100 usd`, `usd 100`: a code says its currency only beside the amount.
  let written: CurrencyId | undefined;
  const code = rest.match(new RegExp(String.raw`(?<=\d\s?)(${CURRENCY_IDS.join('|')})(?![\p{L}\d])|(?<![\p{L}\d])(${CURRENCY_IDS.join('|')})(?=\s?\d)`, 'iu'));
  if (code) {
    written = code[0].toUpperCase() as CurrencyId;
    rest = rest.slice(0, code.index) + rest.slice(code.index! + code[0].length);
  }

  // The rest is read as quick add reads it, prices in words and all; a plain number is the amount here whatever stands before it.
  const own = { currency, sign: sign(currency) };
  const jot = readJotsIn(grammar, rest.trim(), now, own).find((one) => one.kind === 'expense');
  let title: string;
  let amount: number | undefined;
  if (jot?.kind === 'expense') {
    ({ title, amount } = jot);
    written ??= jot.currency;
  } else {
    // `iphone 15 1200`, `fish 100 2 kg`: the dearest number is what it cost.
    const amounts = new RegExp((grammar.edges ? String.raw`(?<![\d.,])` : String.raw`(?<![\p{L}\d.,])`) + AMOUNT, 'gu');
    const found = [...rest.matchAll(amounts)].sort((a, b) => toNumber(b[1]!) - toNumber(a[1]!))[0];
    amount = found ? toNumber(found[1]!) : undefined;
    title = (found ? rest.replace(found[0], ' ') : rest).replace(/\s+/g, ' ').trim();
  }
  // `$` names no country: beside an account in lei it is the planner's own money, never lei.
  if (!written && sign(main) !== sign(currency) && rest.includes(sign(main))) written = main;
  title = withoutEnds(title, grammar, mention !== null);

  const ids = mention?.ids ?? [];
  const among = accounts.filter(({ id }) => ids.includes(id));
  const account = among.find((one) => one.currency === written) ?? among.find(({ id }) => id === usual) ?? among.find((one) => one.currency === main) ?? among[0];
  const category = title ? categoryFor(title, categoryOf(grammar, title), reader) : undefined;
  return { title, ...(amount && { amount }), ...(written && { currency: written }), ...(category !== undefined && { category }), ...(account && { account: account.id }) };
}

/** `рыба за` after the sum and the account were taken out: a little word that led to them goes, too. */
function withoutEnds(title: string, { looseEnd }: Grammar, wasNamed: boolean): string {
  const words = title.trim().replace(/[\s,;:·–—-]+$/u, '').split(/\s+/);
  const loose = looseEnd.map(plain);
  while (wasNamed && words.length > 1 && loose.includes(plain(words.at(-1)!))) words.pop();
  const said = words.join(' ');
  return said.charAt(0).toLocaleUpperCase() + said.slice(1);
}
