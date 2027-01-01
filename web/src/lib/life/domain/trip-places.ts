import type { PictureWords } from '../words/grammar';

/** What a countdown can look like: one picture per kind of day. The words that pick it are in `i18n/<language>/capture.ts`. */
export interface TripPlace {
  /** The sky, from top left to bottom right. */
  from: string;
  to: string;
  ink: string;
  /** Its sky is dark and its ink light: a theme that paints the skies of day keeps this one. */
  isNight?: boolean;
  /** A plane flies over places to travel to. */
  isTrip: boolean;
}

export const TRIP_PLACES = {
  japan: {
    from: '#f2b8a6',
    to: '#e99aa0',
    ink: '#4a2733',
    isTrip: true
  },
  paris: {
    from: '#cfc6ec',
    to: '#f4c4cb',
    ink: '#3a2f55',
    isTrip: true
  },
  london: {
    from: '#bcd3e8',
    to: '#e6dbe6',
    ink: '#2b3c55',
    isTrip: true
  },
  italy: {
    from: '#fbdfae',
    to: '#f0a98c',
    ink: '#5a2e24',
    isTrip: true
  },
  newyork: {
    from: '#b7b8e6',
    to: '#f6bfa9',
    ink: '#33305e',
    isTrip: true
  },
  africa: {
    from: '#fbd58f',
    to: '#ec8f66',
    ink: '#5b2a1c',
    isTrip: true
  },
  egypt: {
    from: '#fce6b4',
    to: '#f3b685',
    ink: '#5a3520',
    isTrip: true
  },
  greece: {
    from: '#bfe0f6',
    to: '#fbdcd3',
    ink: '#234a6b',
    isTrip: true
  },
  beach: {
    from: '#a9dcea',
    to: '#fde4c3',
    ink: '#1f4d5e',
    isTrip: true
  },
  mountains: {
    from: '#bcd5f0',
    to: '#f8dbd2',
    ink: '#2c3f63',
    isTrip: true
  },
  balloons: {
    from: '#aed3ef',
    to: '#fcdcc6',
    ink: '#2b4562',
    isTrip: true
  },
  birthday: {
    from: '#fbd3dc',
    to: '#f9c7a4',
    ink: '#6a2b3f',
    isTrip: false
  },
  wedding: {
    from: '#f8e6e4',
    to: '#e6c6da',
    ink: '#5b3450',
    isTrip: false
  },
  party: {
    from: '#35356f',
    to: '#8a5aa4',
    ink: '#fdf3ff',
    isNight: true,
    isTrip: false
  },
  christmas: {
    from: '#35537f',
    to: '#93b3d3',
    ink: '#f6fbff',
    isNight: true,
    isTrip: false
  },
  concert: {
    from: '#2b2858',
    to: '#93508f',
    ink: '#fdf0ff',
    isNight: true,
    isTrip: false
  },
  baby: {
    from: '#fdebc8',
    to: '#c6e2e6',
    ink: '#3b4a63',
    isTrip: false
  },
  home: {
    from: '#c9e6dc',
    to: '#fde3bd',
    ink: '#2f4f45',
    isTrip: false
  },
  study: {
    from: '#cdd3f3',
    to: '#f9d6bf',
    ink: '#333a68',
    isTrip: false
  },
  race: {
    from: '#c4e3ee',
    to: '#fbe0b8',
    ink: '#26485a',
    isTrip: false
  }
} satisfies Record<string, TripPlace>;

export type TripPlaceId = keyof typeof TRIP_PLACES;
export const TRIP_PLACE_IDS = Object.keys(TRIP_PLACES) as TripPlaceId[];

/** Fits anything: hot-air balloons. */
export const ANYWHERE: TripPlaceId = 'balloons';

/** Short words must stand alone, or “run” would be found in “brunch”. */
const LONG_ENOUGH = 4;
/** In Japanese and Korean two signs are a whole word, and no space stands beside it: `友だちの結婚式`, `지우 결혼식`. */
const isWhole = (word: string): boolean => /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(word);

/** The picture for a title: the longest word that is found in it wins. */
export function placeFor(title: string, pictures: PictureWords = {}): TripPlaceId {
  const text = title.toLowerCase();
  const words = text.split(/[^\p{L}-]+/u);
  let best: TripPlaceId = ANYWHERE;
  let length = 0;
  for (const id of TRIP_PLACE_IDS) {
    for (const word of pictures[id] ?? []) {
      if (word.length <= length) continue;
      const isFound = word.length < LONG_ENOUGH && !isWhole(word) ? words.includes(word) : text.includes(word);
      if (!isFound) continue;
      best = id;
      length = word.length;
    }
  }
  return best;
}

/** The picture that was saved, or the one its title means. A picture that no longer exists counts as none. */
export const placeOf = ({ t, pic }: { t: string; pic?: string }, pictures?: PictureWords): TripPlaceId =>
  pic && Object.hasOwn(TRIP_PLACES, pic) ? (pic as TripPlaceId) : placeFor(t, pictures);

export const tripSky = ({ from, to }: TripPlace): string => `linear-gradient(165deg, ${from}, ${to})`;
