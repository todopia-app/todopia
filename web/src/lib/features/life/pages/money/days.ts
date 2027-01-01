import { daysBetween, parseDay } from '../../../../life/domain/dates';
import type { Day } from '../../../../life/domain/types';
import type { Formats } from '../../../../life/words/formats';

/** `27 December`; with the year where it could be taken for another one. */
export const dayAndMonth = (f: Formats, day: Day, today: Day): string =>
  f.date(parseDay(day), { day: 'numeric', month: 'long', ...(daysBetween(day, today) > 300 && { year: 'numeric' }) });
