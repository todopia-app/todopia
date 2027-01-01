import { getContext, setContext } from "svelte";

/** The person's place: Settings → Weather, the calendar's own. Null while there is none. */
export interface WeatherAt {
  name: string;
  lat: number;
  lon: number;
  unit: "auto" | "c" | "f";
  /** The forecast is on; the sun rises at the place without it, too. */
  isShown: boolean;
}

const KEY = Symbol("life-weather");
export const provideWeather = (at: () => WeatherAt | null): void => void setContext(KEY, at);
/** Undefined where nobody provides it: a piece shown alone. */
export const useWeather = (): (() => WeatherAt | null) => getContext<(() => WeatherAt | null) | undefined>(KEY) ?? (() => null);
