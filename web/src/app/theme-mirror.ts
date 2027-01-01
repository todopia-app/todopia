import { resolveTheme, themeById, type ThemeChoice } from "../lib/ui/themes/catalog";

// The theme's device mirror (themes spec, Boot): the three synced values, resolved, and the page background of
// each theme they name. The inline script of app/index.html reads it before anything paints, and `main.ts`
// before mounting; the app rewrites it whenever the synced values change (never while the row is not loaded).
// It is device state: kept on sign-out, overwritten by the next account's settings.

export const THEME_MIRROR_KEY = "tp.theme";

const DEFAULTS: ThemeChoice = { theme: "", light: "", dark: "" };

/** `localStorage`, or `undefined` where reading it throws (blocked site data, a sandboxed frame). */
export function safeLocalStorage(): Storage | undefined {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

/** `sessionStorage`, this tab's own, where it can be read. */
export function safeSessionStorage(): Storage | undefined {
  try {
    return window.sessionStorage;
  } catch {
    return undefined;
  }
}

const str = (v: unknown): v is string => typeof v === "string";

/** The mirrored choice; garbage, a throw or nothing reads as the defaults (Match system with the Defaults). */
export function readThemeMirror(storage: Pick<Storage, "getItem"> | undefined): ThemeChoice {
  try {
    const m: unknown = JSON.parse(storage?.getItem(THEME_MIRROR_KEY) ?? "null");
    if (typeof m !== "object" || m === null || Array.isArray(m)) return DEFAULTS;
    const { theme, light, dark } = m as Record<string, unknown>;
    return str(theme) && str(light) && str(dark) ? { theme, light, dark } : DEFAULTS;
  } catch {
    return DEFAULTS;
  }
}

/** Writes `c` resolved (so the mirror never names an unknown id) with each named theme's background; never throws. */
export function writeThemeMirror(storage: Pick<Storage, "setItem"> | undefined, c: ThemeChoice): void {
  // An unknown Single theme resolves to the Default of the OS's scheme in the app: record Match system, so the boot
  // follows the OS the same way (a fixed "light" would paint a light frame before Default Dark on a dark OS).
  const theme = c.theme !== "" && themeById(c.theme) ? c.theme : "";
  const light = resolveTheme({ ...c, theme: "" }, false).id;
  const dark = resolveTheme({ ...c, theme: "" }, true).id;
  const ids = theme === "" ? [light, dark] : [theme];
  const bg = Object.fromEntries(ids.map((id) => [id, themeById(id)!.background]));
  try {
    storage?.setItem(THEME_MIRROR_KEY, JSON.stringify({ theme, light, dark, bg }));
  } catch {
    // Blocked or full storage: the next start shows the OS's Default until the row loads.
  }
}
