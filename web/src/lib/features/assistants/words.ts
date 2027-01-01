// The words of Settings → AI assistants (AI assistants spec §1.1): a connection's or a change's
// times ("Connected 13 Dec · last used 2 minutes ago"). In the UI language and the device's zone.

import { lang, locale, t, tn } from "../../core/i18n";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** "13 Dec", with the year when it is not this year's ("13 Dec 2025"). */
export function dayMonth(ms: number, nowMs: number): string {
  const sameYear = new Date(ms).getFullYear() === new Date(nowMs).getFullYear();
  return new Intl.DateTimeFormat(lang() === "en" ? "en-GB" : locale(), { day: "numeric", month: "short", ...(sameYear ? {} : { year: "numeric" }) }).format(ms);
}

/** "just now", "2 minutes ago", "3 hours ago", "yesterday", then the date. */
export function ago(ms: number, nowMs: number): string {
  const d = Math.max(0, nowMs - ms);
  if (d < MINUTE) return t("just now");
  if (d < HOUR) return tn(Math.floor(d / MINUTE), "{n} minute ago", "{n} minutes ago");
  if (d < DAY) return tn(Math.floor(d / HOUR), "{n} hour ago", "{n} hours ago");
  if (d < 2 * DAY) return t("yesterday");
  return dayMonth(ms, nowMs);
}
