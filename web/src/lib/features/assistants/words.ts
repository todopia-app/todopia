// The words of Settings → AI assistants (AI assistants spec §1.1): a connection's or a change's
// times ("Connected 13 Dec · last used 2 minutes ago"). English only, the device's zone.

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** "13 Dec", with the year when it is not this year's ("13 Dec 2025"). */
export function dayMonth(ms: number, nowMs: number): string {
  const sameYear = new Date(ms).getFullYear() === new Date(nowMs).getFullYear();
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", ...(sameYear ? {} : { year: "numeric" }) }).format(ms);
}

const count = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"} ago`;

/** "just now", "2 minutes ago", "3 hours ago", "yesterday", then the date. */
export function ago(ms: number, nowMs: number): string {
  const d = Math.max(0, nowMs - ms);
  if (d < MINUTE) return "just now";
  if (d < HOUR) return count(Math.floor(d / MINUTE), "minute");
  if (d < DAY) return count(Math.floor(d / HOUR), "hour");
  if (d < 2 * DAY) return "yesterday";
  return dayMonth(ms, nowMs);
}
