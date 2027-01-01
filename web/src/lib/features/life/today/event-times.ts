import { endOf } from '../../../life/domain/events';
import type { Day, PlanEvent } from '../../../life/domain/types';
import type { NewEvent } from '../../../life/plan';

export const SHORTEST = 0.25;
const END_OF_DAY = 24;

/** `7.5` → `07:30`, the way a time field wants it; midnight at the end of a day is its last minute. */
export function toTimeField(hours: number): string {
  const minutes = Math.min(END_OF_DAY * 60 - 1, Math.max(0, Math.round(hours * 60)));
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

/** `07:30` → `7.5`; null while the field is not filled in. */
export function fromTimeField(text: string): number | null {
  const match = text.match(/^(\d{1,2}):(\d{2})/);
  return match ? Number(match[1]) + Number(match[2]) / 60 : null;
}

export interface EventDraft {
  title: string;
  date: Day;
  s: number;
  e: number;
  allDay: boolean;
}

/** What the form starts with: the event itself, or ten o'clock for a new one. */
export const draftOf = (event: Partial<PlanEvent>, today: Day): EventDraft => {
  const s = event.s ?? 10;
  return { title: event.title ?? '', date: event.date ?? today, s, e: event.s === undefined ? s + 1 : endOf(event as PlanEvent), allDay: event.allDay ?? false };
};

/** A new start takes the end along, so the event keeps its length. */
export const moveStart = (draft: EventDraft, s: number): EventDraft => ({ ...draft, s, e: Math.min(END_OF_DAY, s + Math.max(SHORTEST, draft.e - draft.s)) });

/** What is saved: a whole day has no hours, and anything else lasts at least a quarter of one. */
export function eventOf({ title, date, s, e, allDay }: EventDraft): NewEvent {
  const event = { title: title.trim(), date };
  return allDay ? event : { ...event, s, e: Math.min(END_OF_DAY, Math.max(s + SHORTEST, e)) };
}
