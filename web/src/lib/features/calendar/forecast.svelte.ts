import type { WeatherPlace } from "../../model/settings";

/** The weather chunk's store and the components that draw it (`weather-chunk.ts`). */
export type Forecast = ReturnType<(typeof import("./weather-chunk"))["startWeather"]>;

/**
 * The calendar's weather (weather spec §5.1, §8): a lazy chunk (the chip, the forecast store and its client), requested
 * only while the weather is on with a `place` (null: off). One store, re-keyed by the place and the device's `zone`,
 * disposed when the weather turns off or the calendar unmounts. Called while a component initialises.
 */
export function createForecast(place: () => WeatherPlace | null, zone: () => string): { readonly current: Forecast | undefined } {
  const on = $derived(place() !== null);
  let forecast = $state.raw<Forecast>();
  $effect(() => {
    if (!on) return;
    let gone = false;
    const off = new AbortController();
    const go = () =>
      import("./weather-chunk").then(
        (m) => {
          if (gone) return;
          try {
            forecast = m.startWeather();
          } catch (err) {
            console.warn("weather: the forecast could not start", err);
          }
        },
        (err: unknown) => {
          console.warn("weather: the chunk could not be loaded", err);
          // An offline cold start recovers once: on the next `online` or the page becoming visible.
          const again = () => {
            off.abort();
            void go();
          };
          addEventListener("online", again, { signal: off.signal });
          document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && again(), { signal: off.signal });
        },
      );
    void go();
    return () => {
      gone = true;
      off.abort();
      forecast?.store.dispose();
      forecast = undefined;
    };
  });
  $effect(() => forecast?.store.use(place(), zone()));
  return {
    get current() {
      return forecast;
    },
  };
}
