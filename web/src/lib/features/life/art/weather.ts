import type { Sky } from '../../../weather';
import { mix } from './colour';

/** What the weather outside does to a scene, each from 0 to 1. */
export interface SceneWeather {
  /** How much of the sky is under clouds: it takes the sun, the stars and the colours. */
  cover: number;
  rain: number;
  snow: number;
  fog: number;
  thunder: number;
}

/** As a scene is drawn while nobody knows the weather: a friendly sky with a few clouds. */
export const FAIR: SceneWeather = { cover: 0, rain: 0, snow: 0, fog: 0, thunder: 0 };

const SKIES: Record<Sky, SceneWeather> = {
  clear: FAIR,
  partly_cloudy: { ...FAIR, cover: 0.3 },
  cloudy: { ...FAIR, cover: 0.85 },
  fog: { ...FAIR, cover: 0.7, fog: 1 },
  drizzle: { ...FAIR, cover: 0.8, rain: 0.35 },
  rain: { ...FAIR, cover: 1, rain: 0.8 },
  snow: { ...FAIR, cover: 0.85, snow: 1 },
  thunder: { ...FAIR, cover: 1, rain: 1, thunder: 1 }
};
export const weatherIn = (sky: Sky | undefined): SceneWeather => (sky && SKIES[sky]) ?? FAIR;

/** A grey just as light as `colour`, so that words on it read as well as before; a little blue, as clouds are. */
function greyOf(colour: string): string {
  const [red = 0, green = 0, blue = 0] = [1, 3, 5].map((at) => parseInt(colour.slice(at, at + 2), 16));
  return mix('#05080f', '#f3f6fb', (red * 0.3 + green * 0.59 + blue * 0.11) / 255);
}

/** How light a colour is to the eye, 0 to 1. */
const lightness = (colour: string): number => [1, 3, 5].reduce((sum, at, i) => sum + [0.2126, 0.7152, 0.0722][i]! * (parseInt(colour.slice(at, at + 2), 16) / 255) ** 2.2, 0);

/** Which of two inks reads better on `sky`; never one between them, which reads on nothing. */
export function betterInk(sky: string, ink: string, other: string): string {
  const behind = lightness(sky) + 0.05;
  const contrast = (words: string): number => Math.max(behind, lightness(words) + 0.05) / Math.min(behind, lightness(words) + 0.05);
  return contrast(other) > contrast(ink) ? other : ink;
}

/** The words on a clouded sky: clouds bring the evening forward, so they turn light as soon as light ones read better on `sky`. */
export const inkUnder = (ink: string, sky: string, { cover }: SceneWeather, light = '#ffffff'): string => (cover < 0.35 ? ink : betterInk(sky, ink, light));

/** The colours of a scene under this weather. `ground` names those that snow lies on; `ink` stays what reads on the sky. */
export function under<T extends { [Part in keyof T]: string }>(colours: T, { cover, rain, snow, fog }: SceneWeather, ground: readonly (keyof T)[], night: number): T {
  const snowy = mix('#ffffff', '#6f7fa6', night);
  const misty = mix('#eef2f5', '#39435e', night);
  return Object.fromEntries(
    Object.entries<string>(colours).map(([part, colour]) => {
      if (part === 'ink') return [part, colour];
      const onGround = ground.includes(part as keyof T);
      // The land keeps more of its colour than the sky.
      let seen = mix(colour, greyOf(colour), cover * (onGround ? 0.3 : 0.72));
      if (onGround) seen = mix(seen, snowy, snow * 0.62);
      // What falls needs something darker behind it by day, and the light words of the evening under clouds.
      else seen = mix(mix(seen, '#64768f', (rain * 0.24 + snow * 0.26) * (1 - night)), '#353d5a', cover * 0.62 * Math.min(1, night * 3) * (1 - night));
      return [part, mix(seen, misty, fog * 0.3)];
    })
  ) as unknown as T;
}
