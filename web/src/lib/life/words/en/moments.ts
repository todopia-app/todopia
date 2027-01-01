import type { Formats } from '../formats';

/** What the store itself says: messages, levels, keepsakes and the line under a habit. Keep it small: every page with a planner has the English one. */
export const moments = (f: Formats<'one' | 'other'>) => ({

  /** The name of a keepsake, and what to do for it. */
  keepsakes: {
    'full-valley': { name: 'Full valley', how: 'Every habit in one day, three or more' },
    daydreamer: { name: 'Daydreamer', how: 'Pin five things to the board' },
    'eyes-open': { name: 'Eyes open', how: 'Write down ten expenses' },
    'quiet-wallet': { name: 'Quiet wallet', how: 'Three quiet days in a row' },
    'first-pot': { name: 'First pot', how: 'Finish your first habit' },
    uphill: { name: 'Uphill', how: 'Get a goal halfway' },
    'off-the-list': { name: 'Off the list', how: 'Finish ten tasks' },
    'soft-heart': { name: 'Soft heart', how: 'Thank someone in your journal on seven days' },
    'long-letters': { name: 'Long letters', how: 'Write 150 words in one day' },
    'inky-fingers': { name: 'Inky fingers', how: 'Keep a journal on five days' },
    'slow-breath': { name: 'Slow breath', how: 'Breathe for a minute, ten times' },
    'last-page': { name: 'Last page', how: 'Finish a book' },
    bookish: { name: 'Bookish', how: 'Finish eight books' },
    'morning-person': { name: 'Morning person', how: 'Finish a morning habit before nine' },
    'eight-glasses': { name: 'Eight glasses', how: 'Drink eight glasses in a day' },
    'three-weeks': { name: 'Three weeks', how: '21 days in a row' },
    'a-hundred': { name: 'A hundred', how: '100 days in a row' },
    'full-shelf': { name: 'Full shelf', how: 'Finish 24 books' },
    harvest: { name: 'Arrived', how: 'Reach a goal' }
    },

  /** What a habit or a goal is counted in, behind a number: `5 / 8 glasses`, `3 times`. Units people make up stay theirs. */
  units: {
    pages: (_count: number) => 'pages',
    glasses: (_count: number) => 'glasses',
    steps: (_count: number) => 'steps',
    hours: (_count: number) => 'hours',
    times: (_count: number) => 'times',
    /** Aria's: a word she could have typed herself would not change with its number. */
    songs: (_count: number) => 'songs'
  },

  /** The line under a habit's name. */
  progress: {
    done: 'Done',
    open: 'Not today yet',
    /** `30m` */
    minutes: (minutes: number) => `${minutes}m`,
    /** `1h 30m`; no minutes on the full hour. */
    hours: (hours: number, minutes: number) => `${hours}h${minutes ? ` ${minutes}m` : ''}`,
    /** `5 / 8 glasses`: the unit is there already, or missing. */
    share: (done: string, all: string) => `${done} / ${all}`
  },

  /** Short messages at the edge of the screen: a title, and under it a line. */
  toasts: {
    undo: 'Undo',
    removed: 'Removed',
    keepsake: { title: (name: string) => `A keepsake: ${name}`, text: 'It is on your shelf.' },
    keepsakes: { title: (count: number) => `${f.number(count)} new keepsakes`, text: 'They are on your shelf.' },
    mood: { title: 'Noted, thank you' },
    harvest: 'Goal reached',
    book: { title: 'One more read', text: (title: string) => `You finished ${title}.` },
    breath: { title: 'A quieter minute' },
    checkIn: { title: 'The week is put away', text: 'See you on the other side.' },
    jotted: (count: number) => f.count(count, { one: 'Found its place', other: '# things found their place' }),
    photoStays: { title: 'This photo stays on this device', text: 'There is no more room for photos.' },
    tooLong: { title: 'Too long to sync', text: 'It stays on this device.' }
  }
});

export type MomentTexts = ReturnType<typeof moments>;
