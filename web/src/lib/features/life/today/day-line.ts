import { clamp } from '../../../life/domain/misc';

/** The day as a line from left to right, a little wider than the hours people are awake. */
const FROM = 5.5;
const TO = 24.5;
const LAST_HOUR = 24;

/** Where an hour lies, in percent of the width. */
export const placeOfHour = (hour: number): number => ((hour - FROM) / (TO - FROM)) * 100;
/** The hour at a share of the width, to the half hour. */
export const hourAtShare = (share: number): number => clamp(Math.round((FROM + share * (TO - FROM)) * 2) / 2, FROM + 0.5, LAST_HOUR - 0.5);
/** How many hours a share of the width is. */
export const hoursInShare = (share: number): number => share * (TO - FROM);

/** The marker of the present stays on the card before dawn. */
export const placeOfNow = (hour: number): number => placeOfHour(Math.max(FROM + 0.4, hour));

/** Height of the sun or moon, in percent from the top. */
export function sunHeight(hour: number): number {
  return 52 - Math.sin(clamp((hour - 6) / 14, 0, 1) * Math.PI) * 34;
}
export const isMoonUp = (hour: number): boolean => hour > 19.5 || hour < 5.5;

/** A start that keeps the whole event inside the day; an event that begins before the line does may stay there. */
export const keepInDay = (start: number, event: { s: number; e: number }): number => clamp(start, Math.min(FROM, event.s), Math.max(event.s, LAST_HOUR - (event.e - event.s)));

/** The start for a task of this length held over a share of the width: it begins on a step and ends the same day. */
export function startAtShare(share: number, length: number, step: number): number {
  const s = Math.round((FROM + hoursInShare(share)) / step) * step;
  return keepInDay(s, { s: FROM, e: FROM + length });
}

export interface DayCard {
  id: string;
  /** When it starts and ends. */
  s: number;
  e: number;
  /** How wide it is on screen, in pixels. */
  width: number;
}
export interface CardPlace {
  /** Pixels from the left. */
  left: number;
  /** 0 is the top row; null when no row has room for it. */
  row: number | null;
}

const EDGE = 10;
const ROWS = 3;

/** Cards never touch: each takes the first row with room, and what is still ahead chooses first. */
export function placeCards(cards: DayCard[], width: number, now: number): Record<string, CardPlace> {
  const rows: { from: number; to: number }[][] = Array.from({ length: ROWS }, () => []);
  const places: Record<string, CardPlace> = {};
  const ahead = cards.filter(({ e }) => e >= now);
  const past = cards.filter(({ e }) => e < now);
  for (const card of [...ahead, ...past]) {
    const left = clamp((placeOfHour(card.s) / 100) * width, EDGE, Math.max(EDGE, width - card.width - EDGE));
    const right = left + card.width;
    const row = rows.findIndex((taken) => taken.every(({ from, to }) => left > to + EDGE || right < from - EDGE));
    rows[row]?.push({ from: left, to: right });
    places[card.id] = { left, row: row === -1 ? null : row };
  }
  return places;
}
