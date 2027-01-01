import { getContext, setContext, type Component, type Snippet } from "svelte";
import { createLazyChunk } from "../../core/lazy";
import type { FlowerId, Habit } from "../../life/domain/types";
import type { SceneWeather } from "./art/weather";
import { themeById, type ThemeScheme } from "../../ui/themes/catalog";

// What a theme brings to the life pages (spec 2026-12-31 §6): a sheet that dresses them and a scene for Today. Both are
// chunks of the theme on screen; a theme without its own wears the tokens' colours and the lake.

export interface SceneProps {
  /** Every habit grows in the scene. */
  habits: Habit[];
  /** The time of day over it, 5 to 24. */
  time: number;
  /** A habit was tapped. Without it the scene is only a picture. */
  onflower?: (habit: Habit) => void;
  /** Begin at first light and let the day come up to `time`. */
  sunrise?: boolean;
  /** The weather outside; without it the scene has its own fair sky. */
  weather?: SceneWeather;
  /** Drawn over the scene; gets the time shown while the day moves. `--ink` is the colour that reads on the sky. */
  children?: Snippet<[shown: number]>;
}
export type Scene = Component<SceneProps>;

export interface MiniProps {
  /** The habit's kind: each is another plant of the theme. */
  type: FlowerId;
  color: string;
  /** How much of the habit is done, 0 to 1; at 1 the plant is open. */
  progress?: number;
  /** Width in pixels. */
  size?: number;
}
/** The plant of the scene as small as a card needs it. Drawn by `art/HabitPlant.svelte`. */
export type Mini = Component<MiniProps>;

/** A scene exports its `Mini` beside itself, so that the two are one chunk; without one the cards draw the lake's flower. */
type SceneModule = { default: Scene; Mini?: Mini };
const scene = (load: () => Promise<unknown>) => createLazyChunk(load as () => Promise<SceneModule>);

const LAKE = scene(() => import("./art/Lake.svelte"));
const SCENES: Readonly<Record<string, typeof LAKE>> = {
  light: LAKE,
  dark: scene(() => import("./scenes/dark/Dark.svelte")),
  paper: scene(() => import("./scenes/paper/Paper.svelte")),
  blossom: scene(() => import("./scenes/blossom/Blossom.svelte")),
  mint: scene(() => import("./scenes/mint/Mint.svelte")),
  lavender: scene(() => import("./scenes/lavender/Lavender.svelte")),
  nordic: scene(() => import("./scenes/nordic/Nordic.svelte")),
  ann: scene(() => import("./scenes/ann/Ann.svelte")),
  espresso: scene(() => import("./scenes/espresso/Espresso.svelte")),
  christmas: scene(() => import("./scenes/christmas/Christmas.svelte")),
  halloween: scene(() => import("./scenes/halloween/Halloween.svelte")),
  olive: scene(() => import("./scenes/olive/Olive.svelte")),
  forest: scene(() => import("./scenes/forest/Forest.svelte")),
  oled: scene(() => import("./scenes/oled/Oled.svelte")),
  neon: scene(() => import("./scenes/neon/Neon.svelte")),
  midnight: scene(() => import("./scenes/midnight/Midnight.svelte")),
};
const SHEETS: Readonly<Record<string, () => Promise<unknown>>> = {
  light: () => import("./look/light.css"),
  dark: () => import("./look/dark.css"),
  paper: () => import("./look/paper.css"),
  blossom: () => import("./look/blossom.css"),
  mint: () => import("./look/mint.css"),
  lavender: () => import("./look/lavender.css"),
  nordic: () => import("./look/nordic.css"),
  ann: () => import("./look/ann.css"),
  espresso: () => import("./look/espresso.css"),
  christmas: () => import("./look/christmas.css"),
  halloween: () => import("./look/halloween.css"),
  olive: () => import("./look/olive.css"),
  forest: () => import("./look/forest.css"),
  oled: () => import("./look/oled.css"),
  neon: () => import("./look/neon.css"),
  midnight: () => import("./look/midnight.css"),
};

export const loadScene = (theme: string): Promise<SceneModule> => (SCENES[theme] ?? LAKE).load();

/** The theme's dress, before the page is drawn; the tokens' colours do if it cannot be fetched. */
export async function loadLook(theme: string): Promise<void> {
  try {
    await SHEETS[theme]?.();
  } catch (error) {
    console.warn(`life: the look of ${theme} did not load; the page wears the theme's plain colours`, error);
  }
}

export interface Look {
  readonly theme: string;
  readonly scheme: ThemeScheme;
  /** The scene of the theme on screen, once it is here; the one before it until then. */
  readonly Scene: Scene | undefined;
  /** Its small plant; null: the lake's flower; undefined: not known before the scene is here. */
  readonly Mini: Mini | null | undefined;
}

const KEY = Symbol("look");

export function provideLook(theme: () => string): Look {
  let shown = $state.raw<SceneModule | undefined>((SCENES[theme()] ?? LAKE).loaded());
  /** No scene at all: the cards go on without it. */
  let failed = $state(false);
  $effect(() => {
    const wanted = theme();
    void loadLook(wanted);
    loadScene(wanted).then(
      (module) => {
        if (theme() === wanted) shown = module;
      },
      (error: unknown) => {
        failed = true;
        console.warn(`life: the scene of ${wanted} did not load`, error);
      },
    );
  });
  return setContext(KEY, {
    get theme() {
      return theme();
    },
    get scheme() {
      return themeById(theme())?.scheme ?? "light";
    },
    get Scene() {
      return shown?.default;
    },
    get Mini() {
      if (shown) return shown.Mini ?? null;
      return failed || (SCENES[theme()] ?? LAKE) === LAKE ? null : undefined;
    },
  });
}
export const useLook = (): Look => getContext<Look>(KEY);
