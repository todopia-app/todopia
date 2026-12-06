// The weather chunk (weather spec §8): the date cells' chip, the forecast store and its client, loaded by `Calendar`
// only while the weather is on with a place. This module is the chunk's facade (`assets/weather-[hash].js`, named in
// `vite.config.ts`); nothing imports it statically, only `Calendar`'s dynamic import. The hourly marks (`WeatherHours`, §5.2) are in it too.
import { createWeatherClient, createWeatherStore, type WeatherStore } from "../../weather";
import WeatherCell from "./WeatherCell.svelte";
import WeatherChip from "./WeatherChip.svelte";
import WeatherHours from "./WeatherHours.svelte";

export { WeatherCell, WeatherChip, WeatherHours };

/**
 * The calendar's store and the component of a cell, made here so the shell names neither the client nor the storage. A
 * browser that blocks site data throws on `localStorage`: reported, and the store then keeps no cache (an in-memory one).
 */
export function startWeather(): { store: WeatherStore; Cell: typeof WeatherCell; Hours: typeof WeatherHours } {
  let storage: Storage;
  try {
    storage = localStorage;
  } catch (err) {
    console.warn("weather: the device storage is blocked, the forecast is not cached", err);
    const m = new Map<string, string>();
    storage = {
      getItem: (k) => m.get(k) ?? null,
      setItem: (k, v) => void m.set(k, v),
    } as Storage;
  }
  return { store: createWeatherStore({ client: createWeatherClient(), storage }), Cell: WeatherCell, Hours: WeatherHours };
}
