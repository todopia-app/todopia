// The condition buckets as icons (weather spec §5.3, §8): Feather's own shapes for sun, cloud, rain,
// drizzle, snow and lightning, and the moon, fog and partly cloudy drawn to match (24 × 24 grid,
// stroke 2). The markup goes into `<Icon paths={…}>`; it lives in the weather chunk, not in the
// shell's `ICONS`. Only clear and partly cloudy differ by night.
import { t, tc } from "../core/i18n";
import type { Sky } from "./client";

const SUN =
  '<circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/>';
const MOON = '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>';
const CLOUD = '<path d="M18 10h-1.26A8 8 0 1 0 9 20h9a5 5 0 0 0 0-10z"/>';
const LOW_CLOUD = '<path d="M20 21h-9a4.5 4.5 0 1 1 1.2-8.8A5 5 0 0 1 20 21z"/>';
const PARTLY_DAY =
  '<path d="M6.63 11.76A4 4 0 1 1 11.46 6"/><line x1="8" y1="1" x2="8" y2="2"/><line x1="1" y1="8" x2="2" y2="8"/><line x1="3" y1="3" x2="3.7" y2="3.7"/><line x1="13" y1="3" x2="12.3" y2="3.7"/>' +
  LOW_CLOUD;
const PARTLY_NIGHT = '<path d="M10.5 2.5A5 5 0 1 0 14.5 11"/>' + LOW_CLOUD;
const FOG = '<line x1="4" y1="7" x2="20" y2="7"/><line x1="2" y1="12" x2="18" y2="12"/><line x1="6" y1="17" x2="22" y2="17"/>';
const DRIZZLE =
  '<line x1="8" y1="19" x2="8" y2="21"/><line x1="8" y1="13" x2="8" y2="15"/><line x1="16" y1="19" x2="16" y2="21"/><line x1="16" y1="13" x2="16" y2="15"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="12" y1="15" x2="12" y2="17"/><path d="M20 16.58A5 5 0 0 0 18 7h-1.26A8 8 0 1 0 4 15.25"/>';
const RAIN =
  '<line x1="16" y1="13" x2="16" y2="21"/><line x1="8" y1="13" x2="8" y2="21"/><line x1="12" y1="15" x2="12" y2="23"/><path d="M20 16.58A5 5 0 0 0 18 7h-1.26A8 8 0 1 0 4 15.25"/>';
const SNOW =
  '<path d="M20 17.58A5 5 0 0 0 18 8h-1.26A8 8 0 1 0 4 16.25"/><line x1="8" y1="16" x2="8.01" y2="16"/><line x1="8" y1="20" x2="8.01" y2="20"/><line x1="12" y1="18" x2="12.01" y2="18"/><line x1="12" y1="22" x2="12.01" y2="22"/><line x1="16" y1="16" x2="16.01" y2="16"/><line x1="16" y1="20" x2="16.01" y2="20"/>';
const THUNDER = '<path d="M19 16.9A5 5 0 0 0 18 7h-1.26a8 8 0 1 0-11.62 9"/><polyline points="13 11 9 17 15 17 11 23"/>';

const ICONS: Record<Sky, { day: string; night: string }> = {
  clear: { day: SUN, night: MOON },
  partly_cloudy: { day: PARTLY_DAY, night: PARTLY_NIGHT },
  cloudy: { day: CLOUD, night: CLOUD },
  fog: { day: FOG, night: FOG },
  drizzle: { day: DRIZZLE, night: DRIZZLE },
  rain: { day: RAIN, night: RAIN },
  snow: { day: SNOW, night: SNOW },
  thunder: { day: THUNDER, night: THUNDER },
};

const LABELS: Record<Sky, string> = {
  clear: tc("weather", "Clear"),
  partly_cloudy: t("Partly cloudy"),
  cloudy: t("Cloudy"),
  fog: t("Fog"),
  drizzle: t("Drizzle"),
  rain: t("Rain"),
  snow: t("Snow"),
  thunder: t("Thunderstorm"),
};

/** Feather-style inner SVG markup for `<Icon paths>`; an unknown bucket is cloudy. */
export function skyIcon(sky: Sky, day: boolean): string {
  const e = ICONS[sky] ?? ICONS.cloudy;
  return day ? e.day : e.night;
}

export function skyLabel(sky: Sky): string {
  return LABELS[sky] ?? LABELS.cloudy;
}
