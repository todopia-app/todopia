import { formatNumber } from "../core/i18n";

// Temperature units (weather spec §6): the wire is °C; Fahrenheit is a display choice. `auto` follows
// the locale: Fahrenheit where the region uses it, Celsius elsewhere.

const FAHRENHEIT_REGIONS = new Set(["US", "LR", "MM", "BS", "BZ", "KY", "PW"]);

/** `auto` → f for the Fahrenheit regions (en-US, en-LR, my-MM, …), c otherwise. */
export function resolveUnit(choice: "auto" | "c" | "f", locale: string): "c" | "f" {
  if (choice !== "auto") return choice;
  let region: string | undefined;
  try {
    region = new Intl.Locale(locale).region;
  } catch {
    // not a language tag: Celsius
  }
  return region !== undefined && FAHRENHEIT_REGIONS.has(region) ? "f" : "c";
}

/** `12°`: rounded, no unit letter, never `-0°`; the figure in the UI language's numbers (localization spec §6.5). */
export function formatTemp(c: number, unit: "c" | "f"): string {
  const r = Math.round(unit === "f" ? (c * 9) / 5 + 32 : c);
  return `${formatNumber(r === 0 ? 0 : r)}°`;
}
