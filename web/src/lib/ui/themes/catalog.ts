// The theme catalog (themes spec): the one list the picker, the commands, the boot and the token tests read.
// Model 2 (owner): each theme is one look, light or dark; Default is the one pair. A theme lands here only once
// the owner has approved it, with its sheet (`load`, a lazy chunk); Default Light / Dark live in `tokens.css`.

import { t as tr } from "../../core/i18n";
import type { SoundName } from "../sound";

export type ThemeScheme = "light" | "dark";

/** The three synced values, raw (`user_settings.theme / theme_light / theme_dark`). */
export interface ThemeChoice {
  /** The Single theme's id; `""` = Match system. */
  theme: string;
  /** Match system's light-mode pick; `""` = Default Light. */
  light: string;
  /** Match system's dark-mode pick; `""` = Default Dark. */
  dark: string;
}

export interface ThemeInfo {
  /** 1-32 characters of a-z, 0-9 and - (the server's rule). */
  id: string;
  title: string;
  scheme: ThemeScheme;
  /** The theme's `--background`, verbatim: the boot paints it before any sheet has loaded. */
  background: string;
  /** Loads the theme's sheet (a lazy chunk); none for the two defaults. */
  load?: () => Promise<unknown>;
  /** The theme's own completion voice: while the theme is shown it replaces the chosen sound (Off stays off). Christmas: snowball. */
  voice?: SoundName;
}

export const DEFAULT_LIGHT = "light";
export const DEFAULT_DARK = "dark";

// Values equal tokens.css (`tokens.test.ts` checks them). The picker's tile colours are `tiles.ts`, only the
// picker's lazy chunk reads them: the shell carries a theme's id, title, scheme, background and loader.
export const THEMES: readonly ThemeInfo[] = [
  {
    id: DEFAULT_LIGHT,
    title: tr("Light"),
    scheme: "light",
    background: "oklch(0.957 0.008 85)",
  },
  {
    id: DEFAULT_DARK,
    title: tr("Dark"),
    scheme: "dark",
    background: "oklch(0.182 0 0)",
  },
  // Paper (themes round 1): ivory paper, ink, Literata.
  { id: "paper", title: tr("Paper"), scheme: "light", background: "oklch(0.951 0.017 85)", load: () => import("./paper.css"), voice: "drop" },
  // Sakura (themes round 3, named Blossom until the owner renamed it on 2026-11-22; its id stays `blossom`, the synced
  // `user_settings.theme` value): pastel pink, a pink highlight, Rubik, very round shapes, sakura pointer, petals and koto.
  { id: "blossom", title: tr("Sakura"), scheme: "light", background: "oklch(0.966 0.015 357)", load: () => import("./blossom.css"), voice: "koto" },
  // Mint (themes round 4): pale mint, a deep mint highlight, Nunito Sans, Default's shapes.
  { id: "mint", title: tr("Mint"), scheme: "light", background: "oklch(0.967 0.012 165)", load: () => import("./mint.css"), voice: "breeze" },
  // Lavender (themes round 5): a lilac haze, a lavender highlight, Lora, Default's shapes.
  { id: "lavender", title: tr("Lavender"), scheme: "light", background: "oklch(0.957 0.014 300)", load: () => import("./lavender.css"), voice: "bowl" },
  // Nordic (themes round 8): cool white and grey, a graphite highlight, IBM Plex Sans, sharp corners, no shadows.
  { id: "nordic", title: tr("Nordic"), scheme: "light", background: "oklch(0.973 0.002 248)", load: () => import("./nordic.css"), voice: "compass" },
  // Ann (themes round 7, the owner's own request and name): the owner's pink as the ground, a warm grey text, a vivid pink highlight, Shantell Sans.
  { id: "ann", title: tr("Ann"), scheme: "light", background: "oklch(0.893 0.069 330)", load: () => import("./ann.css"), voice: "sparkle" },
  // Espresso (themes round 11): Paper's night twin: espresso brown, cream text, latte gold, Source Serif 4, small corners.
  { id: "espresso", title: tr("Espresso"), scheme: "dark", background: "oklch(0.212 0.013 44)", load: () => import("./espresso.css"), voice: "spoon" },
  // Christmas (themes round 9, the owner's own request): a pine night, a cranberry highlight, gold, Merriweather; rings as baubles.
  { id: "christmas", title: tr("Christmas"), scheme: "dark", background: "oklch(0.245 0.045 160)", load: () => import("./christmas.css"), voice: "snowball" },
  // Halloween (themes round 10, the owner's own request): a purple night, pumpkin orange and slime green, Philosopher; rings as pumpkins, a ghostly theremin.
  { id: "halloween", title: tr("Halloween"), scheme: "dark", background: "oklch(0.205 0.035 305)", load: () => import("./halloween.css"), voice: "ghost" },
  // Olive (themes round 6, the owner's own request): a sage ground, pale olive-cream text, Fira Sans.
  { id: "olive", title: tr("Olive"), scheme: "dark", background: "oklch(0.48 0.045 118)", load: () => import("./olive.css"), voice: "oil" },
  // Forest (themes round 12): a pine-black night, lichen-white text, a pale fern highlight, Alegreya Sans, round controls; a bird's trill.
  { id: "forest", title: tr("Forest"), scheme: "dark", background: "oklch(0.217 0.015 157)", load: () => import("./forest.css"), voice: "hum" },
  // OLED (themes round 13): pure black for OLED screens, a white highlight, Geist, round controls, no shadows.
  { id: "oled", title: "OLED", scheme: "dark", background: "oklch(0 0 0)", load: () => import("./oled.css"), voice: "stutter" },
  { id: "neon", title: tr("Neon"), scheme: "dark", background: "oklch(0 0 0)", load: () => import("./neon.css"), voice: "stutter" },
  // Midnight (themes round 2): night blue, a light-blue highlight, Commissioner.
  { id: "midnight", title: tr("Midnight"), scheme: "dark", background: "oklch(0.202 0.034 265)", load: () => import("./midnight.css"), voice: "meteor" },
];

export function themeById(id: string): ThemeInfo | undefined {
  return THEMES.find((t) => t.id === id);
}

const fallback = (systemDark: boolean): ThemeInfo => themeById(systemDark ? DEFAULT_DARK : DEFAULT_LIGHT)!;

/**
 * The theme on screen: the Single theme when one is set (an unknown id: the Default of the OS's scheme), else
 * Match system's pick for the OS's scheme (an unknown or empty pick: that slot's Default).
 */
export function resolveTheme(c: ThemeChoice, systemDark: boolean): ThemeInfo {
  if (c.theme !== "") return themeById(c.theme) ?? fallback(systemDark);
  return themeById(systemDark ? c.dark : c.light) ?? fallback(systemDark);
}

const ICON_ALIAS: Readonly<Record<string, string>> = { light: "default", dark: "default", blossom: "sakura", oled: "neon" };

/** The icon slug for a theme id (`public/app-icons/{plastic,real}-<slug>-64.png`); unknown ids fall back to `"default"`. */
export function themeIconId(id: string): string {
  if (Object.hasOwn(ICON_ALIAS, id)) return ICON_ALIAS[id]!;
  return themeById(id) ? id : "default";
}

/**
 * The 2D theme mascot URL for the top bar (64 px transparent PNG) when the 3D mascot is off, loading, or unavailable.
 * Keeps Realistic when chosen and Plastic otherwise (including under Standard app icon, so the top bar shows the
 * theme's mascot rather than the default green mark).
 */
export function themeMascotIconUrl(themeId: string, style: "plastic" | "realistic" | "standard" = "plastic"): string {
  return `/app-icons/${style === "realistic" ? "real" : "plastic"}-${themeIconId(themeId)}-64.png`;
}
