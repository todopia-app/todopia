import { halfDayClock } from './clock';

/** The plural categories of `Intl.PluralRules`. English has `one` and `other`, Russian and Polish also `few` and `many`. */
export type Plural = Intl.LDMLPluralRule;

/**
 * Numbers, money, dates and times as the person's language and region write them. `P` are the plural categories of the
 * language: a text that leaves one out does not compile.
 */
export interface Formats<P extends Plural = Plural> {
  /** Language and region, `de-CH`. */
  readonly locale: string;
  /** The day a week begins with in calendars, 0 = Sunday, 1 = Monday. */
  readonly firstDay: number;
  /** Times are written with am and pm. */
  readonly hasHalfDays: boolean;
  /** Between two things and behind a sentence, for the few places where a page puts texts together: `, ` and `. `, in Japanese `、` and `。`. */
  readonly comma: string;
  readonly fullStop: string;
  /** `6,000`; `2.5` with one decimal. */
  number(value: number, decimals?: number): string;
  /** `12.1M` for twelve million, where there is little room. */
  compact(value: number): string;
  /** `42%` for 0.42. */
  percent(share: number): string;
  /** Whole amounts without cents: `$12`, `€1,234.50`. */
  money(amount: number, currency: string): string;
  /** `$`, `€`, `kr` */
  symbol(currency: string): string;
  /** `12 €` instead of `€12`. */
  isSignLast(currency: string): boolean;
  date(date: Date, options: Intl.DateTimeFormatOptions): string;
  /** The day of the week in two letters or so, for narrow columns: `Su`. */
  weekday(date: Date): string;
  /** Above a small calendar: `S` in English, two letters where that is the custom, `So`, `вс`. */
  dayInCalendar(date: Date): string;
  /** `Sunday 27 December` */
  longDate(date: Date, withYear?: boolean): string;
  /** `7 am` or `7:00`; hours of the day, 13.5 = half past one. */
  clock(hours: number): string;
  /** `7 am – 8 am` */
  hours(from: number, to: number): string;
  /** The form for a number; `#` stands for the number itself: `{ one: '# day', other: '# days' }`. */
  count(value: number, forms: Record<P, string>): string;
}

/** What English looks like when no region is known. */
const HOUSE = { dates: 'en-GB', numbers: 'en-US', hasHalfDays: true, firstDay: 1 };

/** Their signs are so new that most phones draw an empty box: the som since 2021, the dirham since 2025. */
const SIGN_UNKNOWN = ['AED', 'KGS'];

/** Prices are read in words there: `480円`, `4,500원`. `Intl` has a wide `￥` for Japanese, and `₩` is seen in shops, not in what people write. */
const SIGN_IN_WORDS: Readonly<Record<string, Readonly<Record<string, string>>>> = { ja: { JPY: '円' }, ko: { KRW: '원' } };

/** From one hour to another. Everybody else has a dash. */
const UNTIL: Readonly<Record<string, string>> = { ja: '〜', ko: ' ~ ' };

/** Russian and Bulgarian `г.`, Ukrainian `р.` */
const YEAR_WORD = /(?<=\d{4})\s[гр]\.$/u;

/** Countries whose calendars begin on Sunday, for browsers that cannot say. */
const SUNDAY_FIRST = ['US', 'CA', 'MX', 'BR', 'AR', 'CO', 'PE', 'CL', 'VE', 'JP', 'KR', 'TW', 'HK', 'IN', 'IL', 'PH', 'TH', 'ZA'];

/** What the person has chosen in todopia's settings; what is not given follows the locale. */
export interface Habits {
  hour12?: boolean;
  /** 0 = Sunday, 1 = Monday. */
  firstDay?: number;
}

/** `locale` is a language with a region, `de-CH`; a bare `en` is the house style. */
export function formatsFor(locale: string, chosen: Habits = {}): Formats {
  const isHouse = locale === 'en';
  const dates = isHouse ? HOUSE.dates : locale;
  const numbers = isHouse ? HOUSE.numbers : locale;
  const isEnglish = locale.startsWith('en');
  const hasHalfDays = chosen.hour12 ?? (isHouse ? HOUSE.hasHalfDays : new Intl.DateTimeFormat(locale, { hour: 'numeric' }).resolvedOptions().hour12 === true);

  const language = locale.split('-')[0]!;
  const signInWords = (currency: string): string | undefined => SIGN_IN_WORDS[language]?.[currency];

  const dateFormat = kept((options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(dates, options));
  const numberFormat = kept((options: Intl.NumberFormatOptions) => new Intl.NumberFormat(numbers, options));
  const moneyIn = (currency: string) => numberFormat({ style: 'currency', currency, currencyDisplay: SIGN_UNKNOWN.includes(currency) ? 'code' : 'narrowSymbol', trailingZeroDisplay: 'stripIfInteger' });
  const plurals = new Intl.PluralRules(locale);

  const weekday = (day: Date) => shortest(date(day, { weekday: 'short' }), locale);

  const number = (value: number, decimals = 0) => numberFormat({ maximumFractionDigits: decimals }).format(value);
  /** `Intl` puts the word for year behind the number, `31 марта 2027 г.`: right in a contract, stiff in a headline. */
  function date(day: Date, options: Intl.DateTimeFormatOptions): string {
    // Alone, `Intl` writes a Greek month as it stands behind a day, `Ιουνίου`; beside a year it is the name, `Ιούνιος`.
    const isMonthAlone = language === 'el' && options.month === 'long' && Object.keys(options).length === 1;
    if (isMonthAlone) return dateFormat({ month: 'long', year: 'numeric' }).formatToParts(day).find(({ type }) => type === 'month')!.value;
    const text = dateFormat(options).format(day).replace(YEAR_WORD, '');
    // `Sonntag, / 27. Dezember`, never `27. / Dezember`.
    return isEnglish ? text : text.replace(/(\d{1,2}\.?) (?=\p{L})/u, '$1\u00a0');
  }

  function longDate(day: Date, withYear = false): string {
    const text = date(day, { weekday: 'long', day: 'numeric', month: 'long', ...(withYear && { year: 'numeric' }) });
    if (language === 'ja') return text.replace(/日(?=.曜日)/, '日 ');
    // `Sunday 27 December`: some browsers put a comma after the day of the week, some do not.
    return isEnglish && /^\w+, \d/.test(text) ? text.replace(',', '') : text;
  }

  function clock(hours: number): string {
    if (hasHalfDays && isEnglish) return halfDayClock(hours);
    const minutes = Math.round(hours * 60);
    // Some browsers write `AM 7시`.
    if (hasHalfDays && language === 'ko') {
      const hour = Math.floor(minutes / 60) % 24;
      const shown = `${hour < 12 ? '오전' : '오후'} ${hour % 12 || 12}`;
      return minutes % 60 ? `${shown}:${String(minutes % 60).padStart(2, '0')}` : `${shown}시`;
    }
    const time = new Date(2027, 0, 4, Math.floor(minutes / 60) % 24, minutes % 60);
    return date(time, { hour: 'numeric', hour12: hasHalfDays, ...((!hasHalfDays || minutes % 60) && { minute: '2-digit' }) });
  }

  return {
    locale,
    firstDay: chosen.firstDay ?? (isHouse ? HOUSE.firstDay : firstDayOf(locale)),
    hasHalfDays,
    comma: language === 'ja' ? '、' : ', ',
    fullStop: language === 'ja' ? '。' : '. ',
    number,
    compact: (value) => numberFormat({ notation: 'compact', maximumFractionDigits: 1 }).format(value),
    percent: (share) => numberFormat({ style: 'percent' }).format(Math.round(share * 100) / 100),
    money: (amount, currency) => {
      const sign = signInWords(currency);
      return sign ? number(amount) + sign : moneyIn(currency).format(amount);
    },
    symbol: (currency) => signInWords(currency) ?? moneyIn(currency).formatToParts(0).find(({ type }) => type === 'currency')!.value,
    date,
    isSignLast: (currency) => {
      if (signInWords(currency)) return true;
      const kinds = moneyIn(currency).formatToParts(0).map(({ type }) => type);
      return kinds.indexOf('currency') > kinds.indexOf('integer');
    },
    weekday,
    dayInCalendar: (day) => (isEnglish ? date(day, { weekday: 'narrow' }) : weekday(day)),
    longDate,
    clock,
    hours: (from, to) => clock(from) + (UNTIL[language] ?? ' – ') + clock(to),
    // A browser may know a category that our list does not: `many` came to Spanish only a few years ago.
    count: (value, forms) => ((forms as Partial<Record<Plural, string>>)[plurals.select(value)] ?? forms.other).replaceAll('#', number(value))
  };
}

/** What every calendar there has, where the first two letters would be others: Polish `Pn` and `Nd`, not `Po` and `Ni`. */
const CUSTOMARY_DAYS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  pl: { 'pon.': 'pn', 'niedz.': 'nd' },
  lv: { 'pirmd.': 'P', 'otrd.': 'O', 'trešd.': 'T', 'ceturtd.': 'C', 'piektd.': 'Pk', 'sestd.': 'S', 'svētd.': 'Sv' }
};

/** Two letters as a reader sees them: in Devanagari a letter carries its vowel signs. */
function shortest(name: string, locale: string): string {
  // Half of `मंगल` is no word, and all seven are as short. Hungarian has `H K Sze Cs P Szo V`: two letters would make one of `Sze` and `Szo`.
  if (/^h[iu]\b/.test(locale)) return name.replace(/\.$/, '');
  const customary = CUSTOMARY_DAYS[locale.slice(0, 2)]?.[name.toLowerCase()];
  if (customary) return customary;
  return Array.from(new Intl.Segmenter(locale, { granularity: 'grapheme' }).segment(name), ({ segment }) => segment)
    .slice(0, 2)
    .join('');
}

function firstDayOf(locale: string): number {
  const known = new Intl.Locale(locale) as Intl.Locale & { getWeekInfo?: () => { firstDay: number }; weekInfo?: { firstDay: number } };
  const firstDay = known.getWeekInfo?.().firstDay ?? known.weekInfo?.firstDay ?? (SUNDAY_FIRST.includes(known.region ?? '') ? 7 : 1);
  return firstDay % 7;
}

/** Making a formatter is slow, using it is not. */
function kept<Options extends object, Format>(make: (options: Options) => Format): (options: Options) => Format {
  const made = new Map<string, Format>();
  return (options) => {
    const key = JSON.stringify(options);
    let format = made.get(key);
    if (!format) made.set(key, (format = make(options)));
    return format;
  };
}
