/** `7 am`, `1:30 pm`: how the planner writes hours in English. */
export function halfDayClock(hours: number): string {
  const total = Math.round(hours * 60);
  const hour = Math.floor(total / 60) % 24;
  const minutes = total % 60;
  const half = hour < 12 ? 'am' : 'pm';
  const shown = hour % 12 || 12;
  return minutes ? `${shown}:${String(minutes).padStart(2, '0')} ${half}` : `${shown} ${half}`;
}
