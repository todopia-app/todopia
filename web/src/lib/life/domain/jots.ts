import type { Grammar } from '../words/grammar';
import { CURRENCY_IDS, type CurrencyId } from './currency';
import { addDays, dayOf, parseDay } from './dates';
import type { Day, DayPart } from './types';

export type Jot =
  | { kind: 'task'; title: string }
  | { kind: 'event'; title: string; date: Day; start?: number }
  | { kind: 'expense'; title: string; amount: number; category: string; currency?: CurrencyId; /** The account that pays, see `Planner.settleJot`. */ from?: { account: string; own: number } }
  | { kind: 'note'; title: string }
  | { kind: 'habit'; title: string; when?: DayPart };

/** What the planner counts in, and the sign it writes itself, `kr`, `Kč`: too common a word to mean money for everybody. */
export interface OwnMoney {
  currency: CurrencyId;
  sign: string;
  /**
   * With accounts: the other currencies of the planner, whose signs count as well. Then a dollar sign means the dollars
   * among them, American ones if there are none, and `coffee 40` is an expense: the account says in what.
   */
  others?: readonly { currency: CurrencyId; sign: string }[];
}

/**
 * The planner counts in one currency and knows no rates: `lunch €12` in a planner of dollars is not 12 dollars. It is kept
 * as a note, with what was paid.
 */
export const inOwnMoney = (jot: Jot, own: CurrencyId, money: (amount: number, currency: CurrencyId) => string): Jot =>
  jot.kind === 'expense' && jot.currency !== undefined && jot.currency !== own ? asNote(jot, jot.currency, money) : jot;

/** What was paid, in words: nobody knows what it is in the planner's money. */
export const asNote = ({ title, amount }: Extract<Jot, { kind: 'expense' }>, currency: CurrencyId, money: (amount: number, currency: CurrencyId) => string): Jot => ({ kind: 'note', title: `${title}, ${money(amount, currency)}` });

/** A note's title is read at a glance. */
const TITLE_LETTERS = 60;

/** One line as a note: a short one is its title, a longer one is its text and begins the title. */
export function noteOf(line: string): { title: string; text?: string } {
  if (line.length <= TITLE_LETTERS) return { title: line };
  const start = line.slice(0, TITLE_LETTERS);
  // By whole words, where the language has spaces.
  return { title: `${/\s/.test(start.trimEnd()) ? start.replace(/\s+\S*$/, '').replace(/[,;:.]+$/, '') : start}…`, text: line };
}

/** `swim tomorrow 7am, $12 coffee, call mum, ten pages every day` → an event, an expense, a task and a habit. */
export function readJotsIn(grammar: Grammar, text: string, now: Date, own?: OwnMoney): Jot[] {
  const words = wordsOf(grammar);
  return (
    halfWidth(text)
      .split(words.separator)
      .map((line) => line.trim())
      .filter((line) => line !== '')
      .map((line) => readJot(words, line, now, own))
  );
}

/** A Japanese or Korean keyboard types `７：３０` and `￥４８０`: the same signs, twice as wide. */
export const halfWidth = (text: string): string =>
  text
    .replace(/[０-９：，．；＄（）～]/g, (sign) => String.fromCharCode(sign.charCodeAt(0) - 0xfee0))
    .replace(/\u3000/g, ' ')
    .replace(/￥/g, '¥')
    .replace(/￦/g, '₩');

function readJot(words: Words, line: string, now: Date, own: OwnMoney | undefined): Jot {
  const note = words.note && line.match(words.note);
  if (note) return { kind: 'note', title: note[1]! };
  return readHabit(words, line) ?? readExpense(words, line, own) ?? readPlan(words, line, now);
}

/* ---------- The words of a language as patterns ---------- */

/** Phones write `l’8`, keyboards `l'8`: a word of the table finds both. `時!間` is `時`, but not before `間`. */
const escaped = (word: string): string => {
  const [said = '', ...unless] = word.split('!');
  return literal(said) + unless.map((next) => `(?!${literal(next)})`).join('');
};
const literal = (word: string): string => word.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&').replace(/\s+/g, '\\s+').replace(/['’]/g, "['’]");
/** Without the condition behind its `!`. */
const lengthOf = (word: string): number => word.split('!')[0]!.length;
/** `(?:a|b)`, the longest first; a pattern that never matches when there are no words. */
const anyOf = (words: readonly string[]): string => (words.length ? `(?:${[...words].sort((a, b) => lengthOf(b) - lengthOf(a)).map(escaped).join('|')})` : '(?!)');
/** Edges of a word in any alphabet; `\b` knows only latin letters. A vowel sign belongs to its word: `कला` is not `कल`. */
const FROM = String.raw`(?<![\p{L}\p{M}\p{N}_])`;
const TO = String.raw`(?![\p{L}\p{M}\p{N}_])`;
const pattern = (source: string, flags = 'iu'): RegExp => new RegExp(source, flags);

/** Where a word may begin and end, and what stands between two of them: see `edges` in `grammar.ts`. */
const INSIDE_A_NUMBER = String.raw`(?<!\d(?=\d))`;
const EDGES = {
  words: { FROM, TO, SPACE: String.raw`\s+` },
  digits: {
    FROM: String.raw`(?<![\p{L}\p{M}_](?=[\p{L}\p{M}_]))${INSIDE_A_NUMBER}`,
    TO: String.raw`(?<![\p{L}\p{M}_](?=[\p{L}\p{M}_]))${INSIDE_A_NUMBER}`,
    SPACE: String.raw`(?:\s+|(?<=\d)(?=\p{L})|(?<=\p{L})(?=\d))`
  },
  none: { FROM: INSIDE_A_NUMBER, TO: INSIDE_A_NUMBER, SPACE: String.raw`\s*` }
};

/** `1,200.50`, `1.200,50`, `12,5`: a dot or a comma before three digits is one of the thousands, in every language. India writes `1,20,000`, Switzerland `1'200`. */
const PLAIN_AMOUNT = String.raw`\d{1,2}(?:,\d{2})+,\d{3}(?:\.\d{1,2})?|\d{1,3}(?:['’]\d{3})+(?:[.,]\d{1,2})?|\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?`;
/** Behind a sign, a space sets thousands apart only when it is one that does not break, as we write it: `$3 200 g of cheese` costs three. */
const AMOUNT = String.raw`([1-9]\d{0,2}(?:[\u00a0\u202f]\d{3})+(?:[.,]\d{1,2})?|${PLAIN_AMOUNT})`;
/** Words without a number, then one that no clock shows: `dinner 19.30` and `train 7.15` are times. */
const BARE_PRICE = new RegExp(String.raw`^(\D*\p{L}\D*)\s(?!(?:0?[6-9]|1\d|2[0-3])\.[0-5]\d$)(${PLAIN_AMOUNT})$`, 'u');
/** Where the sign stands behind, thousands may also be set apart by a space: `1 200 ₽`. */
const AMOUNT_BEFORE_SIGN = String.raw`((?<![\d:.,])[1-9]\d{0,2}(?:[ \u00a0\u202f]\d{3})+(?:[.,]\d{1,2})?|${PLAIN_AMOUNT})`;
/** Signs that belong to one country. `$` does not, and neither does `¥`, which China writes too. */
const SIGNS: Readonly<Record<string, CurrencyId>> = { '€': 'EUR', '£': 'GBP', '₽': 'RUB', '₴': 'UAH', '₸': 'KZT', '₾': 'GEL', '֏': 'AMD', '₼': 'AZN', '₺': 'TRY', '₹': 'INR', '₪': 'ILS', '₩': 'KRW' };
/** Signs with letters that name their country, whatever the language; they may not be a part of a word. */
const LETTERED: Readonly<Record<string, CurrencyId>> = { R$: 'BRL', US$: 'USD', 'S/': 'PEN' };
const signAfter = (edge: string): string => `(?:${edge}${anyOf(Object.keys(LETTERED))}|[$¥${Object.keys(SIGNS).join('')}])`;
const LETTERED_SIGN = pattern(anyOf(Object.keys(LETTERED)));
/** Currencies whose sign is their code, `AED 15`. All codes would be too many: `try 3 recipes`. */
const CODES: readonly CurrencyId[] = ['AED', 'BYN', 'CHF', 'KGS', 'PEN', 'RSD', 'UZS'];
/** `1/2 kilo` is a half. They are a date only where nothing else can be meant. */
const FRACTION = /^(?:1\/[2-5]|2\/3|3\/4)$/;

type Take = (pattern: RegExp) => RegExpMatchArray | null;
type Words = ReturnType<typeof patternsOf>;

const known = new WeakMap<Grammar, Words>();
function wordsOf(grammar: Grammar): Words {
  let words = known.get(grammar);
  if (!words) known.set(grammar, (words = patternsOf(grammar)));
  return words;
}

function patternsOf(grammar: Grammar) {
  const { weekdays, weekdaysRepeated, weekdaysShort, months, at, am, pm, oclock, hourWords } = grammar;
  const { FROM, TO, SPACE } = EDGES[grammar.edges ?? 'words'];
  const SIGN = signAfter(FROM);
  /** Behind a small word: a space, or nothing where the word ends in an apostrophe, `l'8 marzo`. */
  const GAP = `(?:${SPACE}|(?<=['’]))`;
  const maybe = (words: readonly string[]): string => (words.length ? `(?:${anyOf(words)}${GAP})?` : '');
  const word = (words: readonly string[]): RegExp => pattern(FROM + anyOf(words) + TO);
  const yearAfter = (words: readonly string[]): string => String.raw`(?:\s+${maybe(words)}(20\d\d))?`;
  const long = [...weekdays, ...weekdaysRepeated].flat();
  const short = weekdaysShort.flat();
  const before = [...grammar.beforeWeekday, ...grammar.every];
  const month = `(${anyOf(months.flat())})`;
  const ordinal = grammar.ordinals.length ? `${anyOf(grammar.ordinals)}?` : '';
  const nth = String.raw`(\d{1,2})${ordinal}`;
  const on = `(?:${FROM}${anyOf(grammar.beforeDate)}${GAP})?`;
  const isHalved = am.length > 0;
  const hour = String.raw`([01]?\d|2[0-3])`;
  const { notTomorrowAfter = [], hourMark = [], pastHour = {}, slashDates = false } = grammar;
  const { clockWords = [], morning = [] } = grammar;
  const { yearWord = [], bareDay = [], nextWeek = [], minuteMark = [], hourNames = {}, scales = {}, spentAfter = [], glued = [] } = grammar;
  const { amBefore = [], pmBefore = [], nightBefore = [], minutesBefore = {}, moneyBefore = {} } = grammar;
  const partsBefore = [...amBefore, ...pmBefore, ...nightBefore];
  const minutes = `(${anyOf(Object.keys(minutesBefore))})`;
  /** `kal shaam 7 baje`: the evening belongs to the hour, in `kal shaam movie` to the day. */
  const noHour = partsBefore.length ? String.raw`(?!${SPACE}(?:${minutes}${SPACE})?${hour})` : '';
  const anHour = String.raw`([01]?\d|2[0-3]|${anyOf(Object.keys(hourNames))})`;
  /** What makes an hour of a number: `7:30`, `7:30 baje`, `7時`, `7時30分`, `7時半`. */
  const clockTail = String.raw`(?:[:.]([0-5]\d)(?:\s?${anyOf(oclock)})?|\s?${anyOf(oclock)}(?:\s*([0-5]?\d)\s?${anyOf(minuteMark)}|\s*(${anyOf(Object.keys(pastHour))})${TO})?)${TO}(?!\s?${anyOf([...am, ...pm])}${TO})`;
  const saysHours = partsBefore.length > 0 || minuteMark.length > 0 || Object.keys(hourNames).length > 0;
  const scale = anyOf(Object.keys(scales));
  const hidden = notTomorrowAfter.length ? String.raw`(?<!${FROM}${anyOf(notTomorrowAfter)}${SPACE})` : '';

  return {
    grammar,
    isHalved,
    note: opening(grammar.note),
    habit: opening(grammar.habit),
    isRunOn: grammar.edges === 'none',
    everyDay: word([...grammar.everyDay, ...grammar.everyMorning, ...grammar.everyEvening]),
    everyMorning: word(grammar.everyMorning),
    everyEvening: word(grammar.everyEvening),

    /** A comma inside a number, `12,50`, separates nothing, and neither does the one of `275,-` where prices are written so. */
    separator: Object.values(grammar.money).flat().includes(',-') ? /[\n\r;、。]|,(?!\d|-(?![^\s,]))/ : /[\n\r;、。]|,(?!\d)/,
    price: pattern(String.raw`(?:${SIGN}|${FROM}${anyOf([...CODES, ...Object.values(moneyBefore).flat()])})\s?${AMOUNT}|${AMOUNT_BEFORE_SIGN}(?:\s?${SIGN}|\s?${anyOf([...CODES, ...Object.values(grammar.money).flat()])}${TO})`),
    /** `8万円`, `1万2千円`, `만원`: numbers that are said in tens of thousands. */
    scaled: Object.keys(scales).length
      ? pattern(String.raw`(?:(${SIGN})\s?)?${FROM}((?:(?:\d[\d,.]*)?\s?${scale}\s?)+(?:\d[\d,]*)?)(?:\s?${SIGN}|\s?${anyOf([...CODES, ...Object.values(grammar.money).flat()])}${TO})|(${SIGN})\s?((?:(?:\d[\d,.]*)?\s?${scale}\s?)+)`)
      : null,
    spentAfter: pattern(String.raw`\s*${anyOf(spentAfter)}\s*$`),
    glued: pattern(String.raw`(?<=[\p{L}\p{M}\p{N}]{2})${anyOf(glued)}\s*$`),
    spent: pattern(String.raw`^\s*${anyOf(grammar.spent)}${TO}`),
    categories: bySize(grammar.categories).map(({ id, pieces }) => ({ id, has: pattern(piecesOf(pieces, FROM, TO)) })),
    currencies: CURRENCY_IDS.map((id) => ({ id, has: word([...(grammar.money[id] ?? []), ...(moneyBefore[id] ?? [])]) })),

    today: word(grammar.today),
    tonight: word(grammar.tonight),
    dayAfterTomorrow: word(grammar.dayAfterTomorrow),
    tomorrow: pattern(`${hidden}${FROM}${anyOf(grammar.tomorrow)}${TO}(?:${SPACE}${anyOf(grammar.partsOfDay)}${TO}${noHour})?`),

    /** `来週の金曜`: the one of the week after this. */
    nextWeekday: pattern(`${FROM}${anyOf(nextWeek)}${SPACE}(${anyOf(long)})${TO}`),
    weekday: pattern(`${FROM}${maybe(before)}(${anyOf(long)})${TO}`),
    /** `sat` and `sun` are also words, so a short day counts only where a day would stand. */
    shortWeekday: pattern(String.raw`${FROM}${anyOf(before)}${SPACE}(${anyOf(short)})${TO}|${FROM}(${anyOf(short)})\s*$`),
    leadingWeekday: pattern(String.raw`^\s*(${anyOf(short)})${TO}`),
    weekdayOf: indexOf(weekdays, weekdaysRepeated, weekdaysShort),
    every: pattern(`^${anyOf(grammar.every)}${TO}`),
    repeated: word(weekdaysRepeated.flat()),

    /** With a word for the year, it may also stand first: `2028. gada 5. jūnijā`. */
    dayMonth: pattern(String.raw`${on}(?:${FROM}(?<year>20\d\d)\s?${anyOf(yearWord)}\s*)?${FROM}${nth}${SPACE}${maybe(grammar.ofMonth)}${FROM}${month}${TO}${yearAfter(grammar.ofMonth)}`),
    monthDay: grammar.monthFirst ? pattern(String.raw`(?:${FROM}(?<year>20\d\d)\s?${anyOf(yearWord)}\s*)?${on}${FROM}(?<month>${anyOf(months.flat())})${SPACE}(?<date>\d{1,2})${ordinal}${TO}(?:\s+(?<yearAfter>20\d\d))?`) : null,
    /** `15日`: the next one, whichever month that is. */
    bareDay: pattern(String.raw`${on}${FROM}(\d{1,2})\s?${anyOf(bareDay)}${TO}`),
    /** `3.2.` or `3.2.2028`; without the last dot it is a number. Or `02.03.` and `2028.02.03.`, the month first. */
    numbers:
      grammar.shortDates === 'month first'
        ? pattern(String.raw`${on}(?<![\d.])(?:(?<year>20\d\d)\.\s?)?(?<month>\d{1,2})\.\s?(?<date>\d{1,2})\.(?=\s|$)`)
        : pattern(String.raw`${on}(?<![\d.])(?<date>\d{1,2})\.(?<month>\d{1,2})\.(?<year>20\d\d)?(?=\s|$)`),
    /** `в 19.10` is a time. */
    shortNumbers: grammar.shortDates === true ? pattern(String.raw`(?<!${FROM}${anyOf(at)}${SPACE})${on}(?<![\d.])(?<date>\d{1,2})\.(?<month>0[1-9]|1[0-2])(?=\s|$)`) : null,
    /** `3/2`, `3/2/27`: the day first. */
    slashes: slashDates === true ? pattern(String.raw`(${on})(?<![\d/.,])(?<date>\d{1,2})/(?<month>\d{1,2})(?:/(?<year>20\d\d|\d\d))?(?=\s|$)`) : null,
    /** `1/15`, `2028/1/15` */
    monthSlashes: slashDates === 'month first' ? pattern(String.raw`(${on})(?<![\d/.,])(?:(?<year>20\d\d)/)?(?<month>\d{1,2})/(?<date>\d{1,2})(?![\d/])`) : null,
    monthOf: indexOf(months),
    wordyMonth: word(grammar.monthsWithAnotherMeaning),
    /** `may 3 people come`: some months are also words, so nothing but a time may follow the number. */
    onlyATime: pattern(String.raw`^\s*(?:$|${anyOf([...at, ...grammar.noon])}${TO}|\d)`),

    halfDay: pattern(String.raw`${FROM}${maybe(at)}(1[0-2]|0?[1-9])(?:[:.]([0-5]\d))?\s?(${anyOf([...am, ...pm])})${TO}`),
    pm: word(pm),
    /** `a las 7 y media de la tarde`: only after `at`, because `2 horas y media` is how long something takes. */
    pastHour: pattern(String.raw`${FROM}${anyOf(at)}${GAP}${hour}(?:\s?${anyOf([...oclock, ...hourWords, ...hourMark])})?\s+(${anyOf(Object.keys(pastHour))})(?:\s+(${anyOf([...am, ...pm])}))?${TO}`),
    minutesPast: indexOf(Object.keys(pastHour).map((words) => [words])),
    /** `शाम 7:30 बजे`, `रात साढ़े 9 बजे`, `午後3時半`, and `kal shaam 7`. `रात 2 घंटे` is how long something takes. */
    partHour: partsBefore.length ? pattern(String.raw`${FROM}(${anyOf(partsBefore)})${SPACE}(?:${minutes}${SPACE})?${FROM}${anHour}(?:${clockTail}|(?=\s*$))`) : null,
    /** The same without a part of the day: `साढ़े 7 बजे`, `7時30分`, `세 시 반`. */
    saidHour: saysHours ? pattern(String.raw`(?:${FROM}${minutes}${SPACE})?${FROM}${anHour}${clockTail}`) : null,
    hourNamed: (name: string): number => (/\d/.test(name) ? Number(name) : hourNames[name]!),
    minutesBefore: indexOf(Object.keys(minutesBefore).map((words) => [words])),
    partBefore: indexOf([amBefore, pmBefore, nightBefore]),
    /** `19h30`, `9h`, `19.30 val.`, `8h30 du soir`. Without `at` only from seven on: `1h30` and `2h` are how long something takes. */
    marked: pattern(String.raw`(?:${FROM}${anyOf(at)}${GAP}${hour}|${FROM}(?<!\d[.,:])(0?[7-9]|1\d|2[0-3]))(?:\.([0-5]\d))?\s?${anyOf(hourMark)}([0-5]\d)?(?:\s+(${anyOf([...am, ...pm])}))?${TO}`),
    oclock: pattern(String.raw`${FROM}${maybe(at)}([01]?\d|2[0-3])(?:[:.]([0-5]\d))?\s?${anyOf(oclock)}${TO}`),
    /** With its mark, `15:30 val.`, or that would stay in the name. */
    clock: pattern(String.raw`${FROM}${maybe(at)}([01]?\d|2[0-3]):([0-5]\d)${TO}(?:\s?${anyOf(hourMark)}${TO})?`),
    /** Not the end of a longer word: `après-midi`. */
    noon: pattern(`(?<!-)${FROM}${maybe(at)}${anyOf(grammar.noon)}${TO}`),
    /** `at 7.30`, `в 3 часа`: only after `at`, because 3.50 is also a price and `3 часа` how long something takes. */
    wordedHour: pattern(String.raw`${FROM}${anyOf(at)}${GAP}${hour}(?:\.([0-5]\d)|\s?${anyOf(hourWords)})${TO}`),
    /** At the end, before a word like `with`, or at the start: `at 7 yoga`. Behind a word of `clockWords` anywhere. */
    bareHour: pattern(String.raw`${FROM}${anyOf(at)}${GAP}${hour}(?=\s*$|\s+${anyOf(grammar.afterHour)}${TO})|^\s*${anyOf(at)}${GAP}${hour}(?=\s)|${FROM}${anyOf(clockWords)}${GAP}${hour}${TO}(?![.:]\d)`),
    halfTo: pattern(String.raw`${FROM}${maybe(at)}${anyOf(grammar.halfTo)}\s+(1[0-2]|[1-9])${TO}`),
    evening: word(grammar.evening),
    morning: word(morning),

    birthday: word(grammar.birthday),
    looseStart: pattern(String.raw`^(?:[\s\-–:.]|${anyOf(grammar.looseStart)}\s)+`),
    looseEnd: pattern(String.raw`(?:[\s\-–:]|\s${anyOf(grammar.looseEnd)})+$`),
    beforeThing: pattern(String.raw`^\s*${anyOf(grammar.beforeThing)}${GAP}`)
  };
}

/** What follows `note: ` at the start of a line. */
const opening = (words: string[]): RegExp | null => {
  const [closed, open] = [words.filter((word) => word.endsWith(':')), words.filter((word) => !word.endsWith(':'))];
  return words.length ? pattern(String.raw`^(?:${anyOf(closed)}\s*|${anyOf(open)}\s+)(.+)`) : null;
};

/** The longest first, so that it decides: `dog food` is no food, and `Zahnpasta` no pasta. Of one length the first category. */
function bySize(categories: Grammar['categories']): { id: string; pieces: string[] }[] {
  const sizeOf = (piece: string): number => lengthOf(piece.replace(/^_|_$/g, ''));
  const sizes = [...new Set(Object.values(categories).flat().map(sizeOf))].sort((a, b) => b - a);
  return sizes.flatMap((size) => Object.entries(categories).map(([id, all]) => ({ id, pieces: all.filter((piece) => sizeOf(piece) === size) }))).filter(({ pieces }) => pieces.length > 0);
}

const piecesOf = (pieces: string[], FROM: string, TO: string): string =>
  pieces.length ? pieces.map((piece) => (piece.startsWith('_') ? FROM : '') + escaped(piece.replace(/^_|_$/g, '')) + (piece.endsWith('_') ? TO : '')).join('|') : '(?!)';

/** Which of the lists a word is in. */
function indexOf(...tables: (readonly string[][])[]): (word: string) => number {
  const plain = (word: string) => word.toLowerCase().replace(/\s+/g, ' ').replace(/’/g, "'");
  const places = new Map(tables.flatMap((lists) => lists.flatMap((words, index) => words.map((one) => [plain(one), index] as const))));
  return (written) => places.get(plain(written))!;
}

/* ---------- Habits and money ---------- */

function readHabit({ grammar, habit, everyDay, everyMorning, everyEvening, ...words }: Words, line: string): Jot | null {
  const named = habit && line.match(habit);
  const repeated = everyDay.test(line);
  if (!named && !repeated) return null;
  const title = nameOf(words, (named?.[1] ?? line).replace(everyDay, ''), grammar.nameless.habit);
  const written = line.match(everyDay)?.[0] ?? '';
  const when = everyMorning.test(written) ? 'Morning' : everyEvening.test(written) ? 'Evening' : null;
  return { kind: 'habit', title, ...(when && { when }) };
}

function readExpense(words: Words, line: string, own: OwnMoney | undefined): Jot | null {
  const scaled = words.scaled && line.match(words.scaled);
  if (scaled) return expenseOf(words, line, scaled[0], scaledNumber(scaled[2] ?? scaled[4]!, words.grammar.scales!), currencyIn(words, scaled[0].replace(pattern(String.raw`[\d.,]|${anyOf(Object.keys(words.grammar.scales!))}`, 'giu'), ' ')));
  const known = line.match(words.price);
  const ours = own ? [own, ...(own.others ?? [])] : [];
  const found = ours.map(({ currency, sign }) => ({ currency, price: line.match(ownPrice(sign, EDGES[words.grammar.edges ?? 'words'])) })).filter(({ price }) => price);
  const price = known ?? found[0]?.price;
  if (!price) return own?.others ? readBarePrice(words, line) : null;
  // Two countries may share a sign, `р.`: then it is the planner's.
  const currency = found.find((one) => one.price![0] === price[0])?.currency ?? currencyIn(words, price[0]) ?? (own?.others && (price[0].includes('¥') ? 'JPY' : 'USD'));
  return expenseOf(words, line, price[0], toNumber(price[1] ?? price[2]!), currency);
}

/** `coffee 40`: only behind something one pays for, because `chapter 12` and `call room 40` cost nothing. */
function readBarePrice(words: Words, line: string): Jot | null {
  const [, thing, amount] = line.match(BARE_PRICE) ?? [];
  if (!thing || !words.categories.some(({ has }) => has.test(thing))) return null;
  return expenseOf(words, line, amount!, toNumber(amount!), undefined);
}

/** What a thing is filed under, by the words of the language; undefined when they say nothing. */
export const categoryOf = (grammar: Grammar, title: string): string | undefined => wordsOf(grammar).categories.find(({ has }) => has.test(title))?.id;

function expenseOf(words: Words, line: string, price: string, amount: number, currency: CurrencyId | undefined): Jot {
  const thing = line.replace(price, ' ').replace(words.spent, '').replace(words.spentAfter, '').replace(words.beforeThing, '');
  const title = nameOf(words, thing.trimEnd().replace(words.glued, ''), words.grammar.nameless.expense);
  const category = words.categories.find(({ has }) => has.test(title))?.id ?? 'fun';
  return { kind: 'expense', title, amount, category, ...(currency && { currency }) };
}

/** `1万2千` is twelve thousand, `만` ten thousand, `백만` a million. */
function scaledNumber(written: string, scales: Readonly<Record<string, number>>): number {
  let [total, section] = [0, 0];
  let number: number | undefined;
  for (const [token] of written.matchAll(new RegExp(String.raw`\d[\d,.]*|${anyOf(Object.keys(scales))}`, 'gu'))) {
    const scale = scales[token];
    if (scale === undefined) number = toNumber(token);
    else if (scale < 10_000) section += (number ?? 1) * scale;
    else {
      total += (section + (number ?? 0) || 1) * scale;
      section = 0;
    }
    if (scale !== undefined) number = undefined;
  }
  return Math.round((total + section + (number ?? 0)) * 100) / 100;
}

/** Capitals count: with Bosnian marks `5 KM` is a price and `run 5 km` is none. */
const ownPrice = (sign: string, { FROM, TO }: (typeof EDGES)[keyof typeof EDGES]): RegExp => new RegExp(String.raw`${FROM}${escaped(sign)}\s?${AMOUNT}|${AMOUNT_BEFORE_SIGN}\s?${escaped(sign)}${TO}`, 'u');

/** Dollars say nothing: many countries write `$`. */
function currencyIn({ currencies }: Words, price: string): CurrencyId | undefined {
  const lettered = price.match(LETTERED_SIGN)?.[0].toUpperCase();
  if (lettered) return LETTERED[lettered];
  const sign = [...price].find((letter) => Object.hasOwn(SIGNS, letter));
  if (sign) return SIGNS[sign];
  const code = CODES.find((one) => price.toUpperCase().includes(one));
  if (code) return code;
  const written = price.replace(/[\d.,]+/, ' ');
  return currencies.find(({ has }) => has.test(written))?.id;
}

/** `1,200`, `1.200` and `1 200` are twelve hundred, `12,50` is twelve and a half. */
export function toNumber(written: string): number {
  const [, whole = '', cents = '0'] = written.match(/^(.*?)(?:[.,](\d{1,2}))?$/) ?? [];
  return Number(`${whole.replace(/\D/g, '')}.${cents}`);
}

/* ---------- Days ---------- */

/** Finds `3 feb`, `Feb 3rd`, `3.2.`, `03.02` or `3/2` and says which day that is; one that has passed means the next year. */
function readDate(words: Words, text: string, now: Date): { day: Day; written: string } | null {
  const named = text.match(words.dayMonth);
  if (named) return comingDay(named[0], Number(named[2]), words.monthOf(named[3]!) + 1, named[1] ?? named[4], now);
  const reversed = words.monthDay && text.match(words.monthDay);
  if (reversed) {
    const { year, month, date, yearAfter } = reversed.groups!;
    const after = text.slice(reversed.index! + reversed[0].length);
    if (words.wordyMonth.test(month!) && !words.onlyATime.test(after)) return null;
    return comingDay(reversed[0], Number(date), words.monthOf(month!) + 1, year ?? yearAfter, now);
  }
  const numbers = text.match(words.numbers) ?? (words.shortNumbers && text.match(words.shortNumbers));
  if (numbers) return comingDay(numbers[0], Number(numbers.groups!.date), Number(numbers.groups!.month), numbers.groups!.year, now);
  const slashes = (words.slashes && text.match(words.slashes)) ?? (words.monthSlashes && text.match(words.monthSlashes));
  if (slashes) {
    const { year, month, date } = slashes.groups!;
    if (!slashes[1] && FRACTION.test(slashes[0]) && !words.onlyATime.test(text.slice(slashes.index! + slashes[0].length))) return null;
    return comingDay(slashes[0], Number(date), Number(month), year?.padStart(4, '20'), now);
  }
  const bare = text.match(words.bareDay);
  return bare && nextOfAMonth(bare[0], Number(bare[1]), now);
}

/** The next 15th; the 31st may be two months away. */
function nextOfAMonth(written: string, date: number, now: Date): { day: Day; written: string } | null {
  for (let ahead = 0; ahead <= 2; ahead++) {
    const day = new Date(now.getFullYear(), now.getMonth() + ahead, date);
    if (day.getDate() === date && dayOf(day) >= dayOf(now)) return { day: dayOf(day), written };
  }
  return null;
}

/** The 29th of February can be eight years away. */
const YEARS_AHEAD = 8;

function comingDay(written: string, date: number, month: number, year: string | undefined, now: Date): { day: Day; written: string } | null {
  const two = (value: number) => String(value).padStart(2, '0');
  const years = year ? [Number(year)] : Array.from({ length: YEARS_AHEAD + 1 }, (_, ahead) => now.getFullYear() + ahead);
  const days = years.map((one) => `${one}-${two(month)}-${two(date)}`);
  // 31 February would roll over into March.
  const day = days.find((one) => dayOf(parseDay(one)) === one && (year !== undefined || one >= dayOf(now)));
  return day ? { day, written } : null;
}

function readPlan(words: Words, line: string, now: Date): Jot {
  let rest = line;
  const take: Take = (one) => {
    const found = rest.match(one);
    if (found) rest = rest.replace(found[0], ' ');
    return found;
  };

  const written = readDate(words, rest, now);
  if (written) rest = rest.replace(written.written, ' ');
  const relative = written ? null : firstOf(rest, { tonight: words.tonight, today: words.today, dayAfterTomorrow: words.dayAfterTomorrow, tomorrow: words.tomorrow });
  if (relative) take(words[relative]);
  const nextWeekday = relative || written ? null : take(words.nextWeekday);
  let weekday = relative || written || nextWeekday ? null : take(words.weekday);
  // The word itself may be gone with the day, `imorgon bitti`: the whole line knows.
  const isMorning = relative !== 'tonight' && words.morning.test(line);
  const isEvening = !isMorning && (relative === 'tonight' || words.evening.test(line));
  const time = readTime(words, take, { isMorning, isEvening, isTonight: relative === 'tonight' });
  const isPastMidnight = time !== undefined && time >= 24;
  const start = isPastMidnight ? time - 24 : time;
  if (!written && !relative && !weekday && !nextWeekday) weekday = take(words.shortWeekday) ?? (start === undefined ? null : take(words.leadingWeekday));

  let date = now;
  if (relative === 'tomorrow') date = addDays(now, 1);
  if (relative === 'dayAfterTomorrow') date = addDays(now, 2);
  if (weekday) {
    const target = words.weekdayOf(weekday[1] ?? weekday[2]!);
    date = addDays(now, (target - now.getDay() + 7) % 7 || 7);
  }

  if (nextWeekday) date = addDays(now, 7 - daysSinceMonday(now.getDay()) + daysSinceMonday(words.weekdayOf(nextWeekday[1]!)));

  // `明日ジムに`: what hung between the name and the day goes with the day.
  const name = nameOf(words, rest === line ? rest : rest.trimEnd().replace(words.glued, ''), words.grammar.nameless.plan);
  // The calendar holds single days: the next one is planned, and its name goes on saying that there are more.
  const isRepeated = weekday !== null && (words.every.test(weekday[0].trim()) || words.repeated.test(weekday[0]));
  const title = isRepeated ? words.grammar.weekly(name, date.getDay()) : name;
  const said = written ? parseDay(written.day) : date;
  const day = dayOf(isPastMidnight ? addDays(said, 1) : said);
  if (start !== undefined) return { kind: 'event', title, date: day, start };
  const isBirthday = words.birthday.test(title) && Boolean(written ?? relative ?? weekday);
  if (isBirthday || day !== dayOf(now)) return { kind: 'event', title, date: day };
  return { kind: 'task', title };
}

const daysSinceMonday = (weekday: number): number => (weekday + 6) % 7;

/** Which of the patterns stands first in a text; at the same place the earlier one, `heute Abend` before `heute`. */
function firstOf<Name extends string>(text: string, patterns: Record<Name, RegExp>): Name | null {
  const found = (Object.keys(patterns) as Name[]).map((name) => ({ name, at: text.search(patterns[name]) })).filter(({ at }) => at >= 0);
  return found.sort((a, b) => a.at - b.at)[0]?.name ?? null;
}

/* ---------- Times and names ---------- */

/**
 * The start as an hour of the day. A bare `at 7` is the morning, unless the plan sounds like an evening. Twelve at night is
 * 24: it belongs to the day that begins then.
 */
function readTime(words: Words, take: Take, { isMorning, isEvening, isTonight }: Record<'isMorning' | 'isEvening' | 'isTonight', boolean>): number | undefined {
  /** Said as an hour of the clock, `3 Uhr`, `3 बजे`. With `colonAsWritten` only an evening changes `5:30`. */
  const fullHour = (hour: number, minutes?: string): number => (!words.grammar.twelveHours ? hour : isTonight && hour === 12 ? 24 : words.grammar.colonAsWritten && minutes !== undefined && !isEvening ? hour : likely(hour));
  const likely = (hour: number): number => (!isMorning && (isEvening || (words.isHalved && hour > 0 && hour < 7)) && hour < 12 ? hour + 12 : hour);
  const inPart = words.partHour && take(words.partHour);
  const said = inPart ? inPart.slice(2) : words.saidHour && take(words.saidHour)?.slice(1);
  if (said) {
    const [before, name, colon, minutes, behind] = said;
    const hour = words.hourNamed(name!);
    const more = before ? Object.values(words.grammar.minutesBefore!)[words.minutesBefore(before)]! : behind ? Object.values(words.grammar.pastHour!)[words.minutesPast(behind)]! : Number(colon ?? minutes ?? 0);
    const start = (inPart ? hourIn(words.partBefore(inPart[1]!), hour) : fullHour(hour, colon)) + more / 60;
    // A quarter to twelve in the morning.
    return start < 0 ? start + 12 : start;
  }
  const past = take(words.pastHour);
  if (past) {
    const hour = Number(past[1]);
    const spoken = past[3] ? (hour % 12) + (words.pm.test(past[3]) ? 12 : 0) : likely(hour);
    return spoken + Object.values(words.grammar.pastHour!)[words.minutesPast(past[2]!)]! / 60;
  }
  const half = take(words.halfDay);
  if (half) return (Number(half[1]) % 12) + (words.pm.test(half[3]!) ? 12 : 0) + Number(half[2] ?? 0) / 60;
  const full = take(words.oclock) ?? take(words.clock);
  if (full) return fullHour(Number(full[1]), full[2]) + Number(full[2] ?? 0) / 60;
  const marked = take(words.marked);
  if (marked) {
    const hour = Number(marked[1] ?? marked[2]);
    const spoken = marked[5] ? (hour % 12) + (words.pm.test(marked[5]) ? 12 : 0) : isEvening && hour < 12 ? hour + 12 : hour;
    return spoken + Number(marked[3] ?? marked[4] ?? 0) / 60;
  }
  if (take(words.noon)) return 12;
  const before = take(words.halfTo);
  if (before) return likely((Number(before[1]) - 1 || 12) + 0.5);
  const worded = take(words.wordedHour);
  if (worded) return likely(Number(worded[1]) + Number(worded[2] ?? 0) / 60);
  const bare = take(words.bareHour);
  return bare ? likely(Number(bare[1] ?? bare[2] ?? bare[3])) : undefined;
}

/** The hour of the day once it is said to be in the morning, 0, after noon, 1, or at night, 2: from six on that is the evening, and twelve is midnight. */
function hourIn(part: number, hour: number): number {
  if (hour > 12) return hour;
  if (part === 2 && hour === 12) return 24;
  const isLate = part === 1 || (part === 2 && hour >= 6 && hour < 12);
  return (hour % 12) + (isLate ? 12 : 0);
}

/** What is left once the day, the time and the price are taken out, tidied into a name. */
function nameOf({ looseStart, looseEnd }: Pick<Words, 'looseStart' | 'looseEnd'>, text: string, fallback: string): string {
  const name = text.replace(/\s+/g, ' ').replace(looseStart, '').replace(looseEnd, '');
  return name ? name.charAt(0).toUpperCase() + name.slice(1) : fallback;
}
