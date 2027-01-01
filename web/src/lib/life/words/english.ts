import { moments, type MomentTexts } from './en/moments';
import { formatsFor, type Formats } from './formats';

/** What a store needs to speak: its language, how it writes numbers and dates, and its own few words. */
export interface Voice {
  /** Its id, `en`. */
  readonly language: string;
  readonly f: Formats;
  readonly moments: MomentTexts;
}

const house = /* @__PURE__ */ formatsFor('en');
/** English without a region: the source, and what a planner speaks when nobody says otherwise. */
export const ENGLISH: Voice = { language: 'en', f: house, moments: /* @__PURE__ */ moments(house) };
