import type { PlannerTexts } from './en/planner';

/** Words in the title of a countdown that pick its picture, all small: `{ beach: ['strand', 'meer'] }`. */
export type PictureWords = Readonly<Partial<Record<keyof PlannerTexts['scenes'], string[]>>>;

/**
 * The words "Jot it down" understands in one language; `core/jots.ts` knows what to do with them. All words are lower
 * case. Where several ways of writing exist, list them all: `['tuesday', 'tue', 'tues']`. A word that is another one in
 * front of something says so behind a `!`: `時!間` is an hour, but not in `3時間`.
 */
export interface Grammar {
  /**
   * Where a word may begin and end. `words`, the usual: at a space or a sign. `digits`: also between a digit and a letter,
   * `내일7시`. `none`: anywhere but inside a number, `明日7時ジム`; the spaces between our words may then be missing, too.
   */
  edges?: 'words' | 'digits' | 'none';
  /** At the start of a line: `note: …`, `idea: …`. A word with a colon needs its colon. */
  note: string[];
  habit: string[];

  /** Make a habit of a line: `every day`, `daily`. */
  everyDay: string[];
  everyMorning: string[];
  everyEvening: string[];

  /** Before a price, and left out of the name: `spent $4 on a bun`. */
  spent: string[];
  /** Money in words, by currency: `{ EUR: ['euro', 'euros'] }`. `other` says nothing about the country, like dollars. */
  money: Readonly<Record<string, string[]>>;
  /** The same at the end of a line: `コーヒー480円使った`. */
  spentAfter?: string[];
  /** Hangs on the name without a space and goes with the price or the day, if two letters are left: `コーヒーに480円`. */
  glued?: string[];
  /** Words that multiply a number: `{ 万: 10000, 千: 1000 }`, `1万2千円`. Alone they count once, `만원`. */
  scales?: Readonly<Record<string, number>>;
  /** Signs made of letters that stand before the amount, by currency: `{ INR: ['rs', 'rs.'] }`, `Rs 200`. */
  moneyBefore?: Readonly<Record<string, string[]>>;
  /**
   * Pieces of words that tell what money was spent on; the longest one found decides. They are found anywhere:
   * `market` in `supermarket`. `tea_` must end there, so that `teacher` is no drink, and `_eis_` is a word of its own,
   * so that `Reis` is none. What nothing matches is `fun`.
   */
  categories: { food: string[]; home: string[]; travel: string[]; style: string[]; care: string[] };

  today: string[];
  /** Today, and a bare hour is in the evening. */
  tonight: string[];
  tomorrow: string[];
  dayAfterTomorrow: string[];
  /** Before one of these the word for tomorrow is the morning: `la` in `las 7 de la mañana`. */
  notTomorrowAfter?: string[];
  /** May follow `tomorrow` and is left out of the name: `tomorrow morning`. */
  partsOfDay: string[];

  /** Sunday first. Names nobody writes for anything else. */
  weekdays: Seven;
  /** Said of a day that comes back: `mondays`, `montags`. */
  weekdaysRepeated: Seven;
  /** Short names that are also other words: they count after `beforeWeekday` or at the end of a line. */
  weekdaysShort: Seven;
  /** `on`, `next`, `this` */
  beforeWeekday: string[];
  /** Before a weekday: the one of the week after this, `来週の金曜`. A week begins on Monday. `this week` belongs to `beforeWeekday`. */
  nextWeek?: string[];
  /** `every`: the plan goes on saying that it repeats. */
  every: string[];

  /** January first, each with all its forms, also short ones. */
  months: Twelve;
  /** Months that are also other words: nothing but a time may follow their date. */
  monthsWithAnotherMeaning: string[];
  /** `Feb 3` is a date, too. */
  monthFirst: boolean;
  /** Before a date and left out: `on`, `on the`. */
  beforeDate: string[];
  /** Behind the number of a day: `rd` in `3rd`. */
  ordinals: string[];
  /**
   * `03.02` is the third of February, also without a dot at its end. Not where a dot stands before cents. `month first`: `02.03.`
   * and `2027.02.03.` are the third of February, always with the last dot. Everywhere else `3.2.` is a date, the day first.
   */
  shortDates: boolean | 'month first';
  /** `3/2` is the third of February, `3/2/27` the one of 2027. `month first`: `1/15`, `2028/1/15`. `1/2 kilo` stays a half. */
  slashDates?: boolean | 'month first';
  /** Behind a year that stands before the rest: `年` in `2028年1月15日`, `. gada` in `2028. gada 5. jūnijā`. */
  yearWord?: string[];
  /** Behind a day without a month: `日` in `15日`, the next one. */
  bareDay?: string[];
  /** Between the day and the month, and before the year: `of`, `3 de febrero de 2027`. */
  ofMonth: string[];

  /** Before a time: `at`. After one of these a bare number is an hour. */
  at: string[];
  /** Those of `at` that never stand before anything but a time: `klo 7 jooga` has one anywhere in a line, whatever follows. */
  clockWords?: string[];
  /** Behind a time: `Uhr`. Only words that never say how long something takes; those are `hourWords`. */
  oclock: string[];
  /** Behind an hour or a length of time, `3 часа`: they make a time only after `at`. */
  hourWords: string[];
  /** Behind the minutes that follow a word of `oclock`: `分` in `7時30分`. */
  minuteMark?: string[];
  /** Hours as words before one of `oclock`: `{ 세: 3 }`, `세 시`. */
  hourNames?: Readonly<Record<string, number>>;
  /** Between hours and minutes, beside `:`: `h` in `19h30`. Also behind the hour alone, `19h`, but `2h` is how long something takes. */
  hourMark?: string[];
  /** Said behind an hour that follows `at`, or has a word of `oclock` in a language with `minuteMark`, in minutes: `{ 'y media': 30, 'menos cuarto': -15 }`. */
  pastHour?: Readonly<Record<string, number>>;
  /** `halb` in `halb 8`, half past seven. */
  halfTo: string[];
  am: string[];
  pm: string[];
  noon: string[];
  /**
   * Parts of the day that stand before the hour and say which half of the day it is: `सुबह 7 बजे`, `शाम 7:30 बजे`. A night is
   * the evening from six on, and the small hours before.
   */
  amBefore?: string[];
  pmBefore?: string[];
  nightBefore?: string[];
  /** Said before the hour, in minutes: `साढ़े 7 बजे` is 7:30, `{ 'साढ़े': 30, 'पौने': -15 }`. Needs a word of `oclock` behind it. */
  minutesBefore?: Readonly<Record<string, number>>;
  /** People count twelve hours: `3 बजे` and `3:30 बजे` are in the afternoon. Elsewhere `3 Uhr` is at night. */
  twelveHours?: boolean;
  /** With `twelveHours`, where people only speak so: what is written like a clock, `5:30-kor`, stays as it is, unless the plan sounds like an evening. */
  colonAsWritten?: boolean;
  /** What may stand behind a bare hour in the middle of a line: `dinner at 7 with Ana`. At the start and the end none is needed. */
  afterHour: string[];
  /** Plans that sound like an evening, and the word itself: `dinner at 7` is at 19:00. */
  evening: string[];
  /** The same for a morning: `imorgon bitti kl 6` is at 6:00, and not at 18:00. Where both are in a line, the morning wins. */
  morning?: string[];

  /** A birthday lasts all day. */
  birthday: string[];
  /** Small words left over at the end of a name once the time or the price is taken out: `coffee for`. */
  looseEnd: string[];
  /** Before the account that paid, and left out with it: `from`, `the`, in any order and number, `out of my wallet`. */
  beforeAccount: string[];
  /** The same behind it, as a word or as the end of its name: `से` in `कार्ड से`, `で` in `カードで`, `val` in `kártyával`. */
  afterAccount?: string[];
  /** The same as `looseEnd` at the start. Leave it empty where a name may begin with one: `в банк`, `zum Arzt`. */
  looseStart: string[];
  /** Between a price and what it was spent on: `12 € für Kaffee`. */
  beforeThing: string[];

  /**
   * What a countdown is about. Up to three letters a word stands alone (`ski`), longer ones are found anywhere, so a stem
   * is enough (`wander`); the longest wins. Add the places people there travel to, not only a translation.
   */
  pictures: PictureWords;

  /** Names for what has none. */
  nameless: { plan: string; expense: string; habit: string };
  /** `Yoga, every Monday`; `weekday` is 0 on Sunday. */
  weekly: (name: string, weekday: number) => string;
}

type Seven = readonly [string[], string[], string[], string[], string[], string[], string[]];
type Twelve = readonly [string[], string[], string[], string[], string[], string[], string[], string[], string[], string[], string[], string[]];

const seven = (): Seven => [[], [], [], [], [], [], []];

/**
 * For a language whose words nobody has written down yet. Signs work everywhere: `€12`, `15:00`, `3.2.`; everything
 * else is a task. The names of nothing come from the language itself.
 */
export const withoutWords = (nameless: Grammar['nameless']): Grammar => ({
  note: [],
  habit: [],
  everyDay: [],
  everyMorning: [],
  everyEvening: [],
  spent: [],
  money: {},
  categories: { food: [], home: [], travel: [], style: [], care: [] },
  today: [],
  tonight: [],
  tomorrow: [],
  dayAfterTomorrow: [],
  partsOfDay: [],
  weekdays: seven(),
  weekdaysRepeated: seven(),
  weekdaysShort: seven(),
  beforeWeekday: [],
  every: [],
  months: [[], [], [], [], [], [], [], [], [], [], [], []],
  monthsWithAnotherMeaning: [],
  monthFirst: false,
  beforeDate: [],
  ordinals: [],
  shortDates: false,
  ofMonth: [],
  at: [],
  oclock: [],
  hourWords: [],
  halfTo: [],
  am: [],
  pm: [],
  noon: [],
  afterHour: [],
  evening: [],
  birthday: [],
  looseEnd: [],
  beforeAccount: [],
  looseStart: [],
  beforeThing: [],
  pictures: {},
  nameless,
  weekly: (name) => name
});

