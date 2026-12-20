import type { MascotThemeDefinition } from "../types";
import { defaultDarkTheme, defaultLightTheme } from "./default";

type ThemeLoader = () => Promise<MascotThemeDefinition>;

/**
 * Lazy loaders for all non-default 3D mascot themes, ordered to match the landing swatches
 * (left-to-right) so background preloading warms the earliest swatches first.
 * Default Light & Dark stay statically bundled in the core mascot chunk so the initial 3D hero
 * mounts without waiting on any extra theme chunks.
 */
const LAZY_THEME_LOADERS: Readonly<Record<string, ThemeLoader>> = {
  paper: () => import("./paper").then((m) => m.paperTheme),
  blossom: () => import("./sakura").then((m) => m.sakuraTheme),
  mint: () => import("./mint").then((m) => m.mintTheme),
  lavender: () => import("./lavender").then((m) => m.lavenderTheme),
  nordic: () => import("./nordic").then((m) => m.nordicTheme),
  ann: () => import("./ann").then((m) => m.annTheme),
  espresso: () => import("./espresso").then((m) => m.espressoTheme),
  christmas: () => import("./christmas").then((m) => m.christmasTheme),
  halloween: () => import("./halloween").then((m) => m.halloweenTheme),
  olive: () => import("./olive").then((m) => m.oliveTheme),
  forest: () => import("./forest").then((m) => m.forestTheme),
  oled: () => import("./oled").then((m) => m.oledTheme),
  // Neon is OLED's mascot lit up, in the same chunk.
  neon: () => import("./oled").then((m) => m.neonTheme),
  midnight: () => import("./midnight").then((m) => m.midnightTheme),
};

export const LAZY_MASCOT_THEME_IDS: readonly string[] = Object.keys(LAZY_THEME_LOADERS);

const loadedThemes = new Map<string, MascotThemeDefinition>([
  [defaultLightTheme.spec.id, defaultLightTheme],
  [defaultDarkTheme.spec.id, defaultDarkTheme],
]);

const inFlightThemes = new Map<string, Promise<MascotThemeDefinition>>();

export function resolveDefaultMascotTheme(systemDark: boolean): MascotThemeDefinition {
  return systemDark ? defaultDarkTheme : defaultLightTheme;
}

export function isMascotThemeLoaded(themeId: string): boolean {
  return loadedThemes.has(themeId);
}

/**
 * Synchronously resolves a mascot theme if it is a default theme, already loaded in memory,
 * or an unrecognized theme id (which falls back to the system default).
 * Returns `null` when `themeId` is a known lazy theme that has not finished loading yet.
 */
export function getLoadedMascotTheme(themeId: string | null, systemDark: boolean): MascotThemeDefinition | null {
  if (!themeId) return resolveDefaultMascotTheme(systemDark);
  const loaded = loadedThemes.get(themeId);
  if (loaded) return loaded;
  if (!(themeId in LAZY_THEME_LOADERS)) {
    return resolveDefaultMascotTheme(systemDark);
  }
  return null;
}

/**
 * Loads (and caches) a mascot theme module on demand. Concurrent calls for the same id share
 * a single in-flight import; failures evict from the in-flight map so a later click can retry.
 */
export function loadMascotTheme(themeId: string): Promise<MascotThemeDefinition | null> {
  const loaded = loadedThemes.get(themeId);
  if (loaded) return Promise.resolve(loaded);

  const pending = inFlightThemes.get(themeId);
  if (pending) return pending;

  const loader = LAZY_THEME_LOADERS[themeId];
  if (!loader) return Promise.resolve(null);

  const request = loader().then(
    (def) => {
      loadedThemes.set(themeId, def);
      inFlightThemes.delete(themeId);
      return def;
    },
    (err) => {
      inFlightThemes.delete(themeId);
      throw err;
    },
  );
  inFlightThemes.set(themeId, request);
  return request;
}

/**
 * Resolves any mascot theme id, loading its lazy chunk if needed and falling back to the
 * system light/dark default for `null` or unknown ids.
 */
export async function resolveMascotTheme(themeId: string | null, systemDark: boolean): Promise<MascotThemeDefinition> {
  const immediate = getLoadedMascotTheme(themeId, systemDark);
  if (immediate) return immediate;
  const loaded = themeId ? await loadMascotTheme(themeId) : null;
  return loaded ?? resolveDefaultMascotTheme(systemDark);
}
