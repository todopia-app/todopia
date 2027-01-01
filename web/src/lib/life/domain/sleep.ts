import type { PlannerTexts } from '../words/en/planner';
import { ENGLISH } from '../words/english';
import type { Formats } from '../words/formats';
import type { Night } from './types';

/** Hours shown on the sleep slider: 8 pm to noon. */
export const SLEEP_SPAN = 16;
export const USUAL_NIGHT: [number, number] = [3, 11];

/** `3` → `11 pm`: sleep is kept as hours after 8 pm. */
export const sleepClock = (hours: number, f: Formats = ENGLISH.f): string => f.clock((20 + hours) % 24);

/** `7 h 45 min` */
export function sleepLength([bed, wake]: [number, number], say: PlannerTexts['sleep']['length'] = (hours, minutes) => (minutes ? `${hours} h ${minutes} min` : `${hours} h`)): string {
  const minutes = Math.round((wake - bed) * 60);
  return say(Math.floor(minutes / 60), minutes % 60);
}

/** How much the bedtime wanders, in minutes; null while fewer than three nights are written down. */
export function bedtimeSpread(nights: Night[]): number | null {
  const beds = nights.filter((night) => night !== null).map(([bed]) => bed);
  if (beds.length < 3) return null;
  const average = beds.reduce((sum, bed) => sum + bed, 0) / beds.length;
  const variance = beds.reduce((sum, bed) => sum + (bed - average) ** 2, 0) / beds.length;
  return Math.round(Math.sqrt(variance) * 60);
}

/** Move one end of a night in quarter hours; it keeps at least an hour of sleep inside the slider. */
export function moveNight(night: Night, end: 'bed' | 'wake', to: number): [number, number] {
  const [bed, wake] = night ?? USUAL_NIGHT;
  const hours = Math.round(to * 4) / 4;
  if (end === 'bed') return [Math.min(wake - 1, Math.max(0, hours)), wake];
  return [bed, Math.max(bed + 1, Math.min(SLEEP_SPAN, hours))];
}
