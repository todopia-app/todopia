// The forecast's one localStorage key (weather spec §9). A module of its own with no imports, so the account wipe
// (`model/account.svelte.ts`, in the shell) imports it by this path and never pulls the weather barrel's store, client and icons in.
export const WEATHER_CACHE_KEY = "tp.weather.v1";
