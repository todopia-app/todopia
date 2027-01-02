import type { DeviceStorage } from "../../../life/device";

// How a book is shown on this device (ADR 0114 §5): a size that is right on a phone is wrong on a laptop.

export const THEMES = ["auto", "light", "sepia", "dark", "black", "own"] as const;
export type ReaderTheme = (typeof THEMES)[number];
export const TURNS = ["curl", "slide", "none"] as const;
export type Turn = (typeof TURNS)[number];

/** Typefaces made for long reading, each with Latin, Cyrillic and Greek or near them; the system's own stand behind. */
export const FONTS = {
  literata: { name: "Literata", family: '"Literata Variable"', serif: true },
  lora: { name: "Lora", family: '"Lora Variable"', serif: true },
  source: { name: "Source Serif", family: '"Source Serif 4 Variable"', serif: true },
  merriweather: { name: "Merriweather", family: '"Merriweather Variable"', serif: true },
  inter: { name: "Inter", family: '"Inter Variable"', serif: false },
  plex: { name: "IBM Plex Sans", family: '"IBM Plex Sans Variable"', serif: false },
} as const;
export type FontId = keyof typeof FONTS;
export const FONT_IDS = Object.keys(FONTS) as FontId[];
export const familyOf = (font: FontId): string => `${FONTS[font].family}, ${FONTS[font].serif ? "Georgia, serif" : "system-ui, sans-serif"}`;

export interface ReaderSettings {
  theme: ReaderTheme;
  /** The colours of the theme `own`. */
  paper: string;
  ink: string;
  /** 1 is the screen's own. */
  brightness: number;
  font: FontId;
  /** In pixels. */
  size: number;
  weight: number;
  /** In sizes of the text: a line, the room between paragraphs, the first line's indent. */
  line: number;
  gap: number;
  indent: number;
  /** In pixels, beside the text. */
  margin: number;
  justify: boolean;
  hyphens: boolean;
  turn: Turn;
  /** Two pages side by side where there is room. */
  double: boolean;
  clock: boolean;
  /** The screen does not go dark over a page. */
  awake: boolean;
  /** Reading aloud. */
  voice: string;
  rate: number;
  /** PDF: 1 is the whole page; its white edges are cut off. */
  zoom: number;
  trim: boolean;
}

/** What a number may be: from, to, and a step of its − and +. */
export const STEPS = {
  brightness: [0.25, 1, 0.05],
  size: [12, 44, 1],
  weight: [300, 700, 100],
  line: [1.1, 2.4, 0.1],
  gap: [0, 2, 0.25],
  indent: [0, 3, 0.5],
  margin: [8, 160, 8],
  rate: [0.6, 2, 0.1],
  zoom: [1, 4, 0.25],
} as const satisfies Partial<Record<keyof ReaderSettings, readonly [number, number, number]>>;
export type Stepped = keyof typeof STEPS;

export const defaults = ({ phone, still }: { phone: boolean; still: boolean }): ReaderSettings => ({
  theme: "auto",
  paper: "#f2ead8",
  ink: "#3a3127",
  brightness: 1,
  font: "literata",
  size: phone ? 19 : 20,
  weight: 400,
  line: 1.6,
  gap: 0,
  indent: 1.5,
  margin: phone ? 24 : 64,
  justify: true,
  hyphens: true,
  turn: still ? "none" : "curl",
  double: true,
  clock: false,
  awake: true,
  voice: "",
  rate: 1,
  zoom: 1,
  trim: phone,
});

/** One step from a value, on the grid of its steps. */
export function stepped(key: Stepped, value: number, by: 1 | -1): number {
  const [low, high, step] = STEPS[key];
  const next = Math.round((value + by * step) / step) * step;
  return Number(Math.min(high, Math.max(low, next)).toFixed(2));
}

/** What was stored, each field by itself: a wrong one is the default's. */
export function repair(raw: unknown, base: ReaderSettings): ReaderSettings {
  if (typeof raw !== "object" || raw === null) return base;
  const said = raw as Record<string, unknown>;
  const out: Record<string, unknown> = { ...base };
  const options: Partial<Record<keyof ReaderSettings, readonly string[]>> = { theme: THEMES, turn: TURNS, font: FONT_IDS };
  for (const [key, own] of Object.entries(base) as [keyof ReaderSettings, unknown][]) {
    const value = said[key];
    if (typeof value !== typeof own) continue;
    if (typeof value === "number") {
      const [low, high] = STEPS[key as Stepped];
      if (Number.isFinite(value)) out[key] = Math.min(high, Math.max(low, value));
    } else if (key === "paper" || key === "ink") {
      if (/^#[0-9a-f]{6}$/i.test(value as string)) out[key] = value;
    } else if (!options[key] || options[key].includes(value as string)) out[key] = value;
  }
  return out as unknown as ReaderSettings;
}

const KEY = "tp.life.reader.v1";

export function readSettings(storage: DeviceStorage, device: { phone: boolean; still: boolean }): ReaderSettings {
  try {
    return repair(JSON.parse(storage.getItem(KEY) ?? "null"), defaults(device));
  } catch {
    return defaults(device); // blocked, or written by somebody else
  }
}
export function writeSettings(storage: DeviceStorage, settings: ReaderSettings): void {
  try {
    storage.setItem(KEY, JSON.stringify(settings));
  } catch (error) {
    console.warn("life: the reader's settings cannot be remembered on this device", error);
  }
}

/** The themes' paper and ink, and what stands between them. `own` mixes its own. */
export const PAPERS: Record<Exclude<ReaderTheme, "auto" | "own">, { paper: string; ink: string; dark: boolean }> = {
  light: { paper: "#ffffff", ink: "#1d1d1f", dark: false },
  sepia: { paper: "#f6eddb", ink: "#4a3b2a", dark: false },
  dark: { paper: "#1f2023", ink: "#cfcfd2", dark: true },
  black: { paper: "#000000", ink: "#b9b9bd", dark: true },
};

/** Whether a colour `#rrggbb` is a dark one. */
export function isDark(colour: string): boolean {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(colour.slice(at, at + 2), 16) / 255) as [number, number, number];
  return 0.299 * r + 0.587 * g + 0.114 * b < 0.5;
}

export function paperOf({ theme, paper, ink }: ReaderSettings, scheme: "light" | "dark"): { paper: string; ink: string; dark: boolean } {
  if (theme === "own") return { paper, ink, dark: isDark(paper) };
  return PAPERS[theme === "auto" ? scheme : theme];
}
