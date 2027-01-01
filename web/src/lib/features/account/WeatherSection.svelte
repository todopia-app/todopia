<script lang="ts">
  import { t } from "../../core/i18n";
  import type { Commands } from "../../commands";
  import { preferences, type TemperatureUnitChoice, type WeatherChoice } from "../../model/settings";
  import type { SyncEngine } from "../../sync";
  import { Segmented } from "../../ui";
  import TextInput from "../../ui/TextInput.svelte";
  import { createWeatherClient, type PlaceHit, type WeatherClient, type WeatherError } from "../../weather/client";
  import Group from "./Group.svelte";
  import Row from "./Row.svelte";

  // Settings → Weather (weather spec §6), a lazy section: the look (Off / By day / By day and hour), the place (a
  // search over our own geocoding endpoint, or the browser's location named by the nearest city on our server — the
  // coordinates reach no third party), the unit and the attribution both data licences ask for. Every write is a
  // command (the place through the internal `settings.weatherPlace`); the lookups are server calls awaited here, not
  // user data (invariant 1), and their failures show inline.
  let {
    commands,
    engine,
    userId,
    client = createWeatherClient(),
  }: { commands: Commands; engine: SyncEngine; userId: string | undefined; client?: WeatherClient } = $props();

  const loaded = $derived(userId !== undefined && engine.settingsOf(userId) !== undefined);
  const prefs = $derived(preferences(engine, userId));
  const mode = $derived(prefs.weather);
  const place = $derived(prefs.weatherPlace);
  const unit = $derived(prefs.temperatureUnit);

  const MODES: { value: WeatherChoice; label: string }[] = [
    { value: "off", label: t("Off") },
    { value: "day", label: t("By day") },
    { value: "hours", label: t("By day and hour") },
  ];
  const UNITS: { value: TemperatureUnitChoice; label: string }[] = [
    { value: "auto", label: t("Auto") },
    { value: "c", label: "°C" },
    { value: "f", label: "°F" },
  ];

  const SEARCH_DEBOUNCE_MS = 250;
  const MIN_QUERY = 2;
  const MAX_HITS = 5;
  const LOCATE_TIMEOUT_MS = 10_000;
  const LOCATE_MAX_AGE_MS = 10 * 60_000;

  let query = $state("");
  let hits = $state<PlaceHit[]>([]);
  let changing = $state(false);
  let note = $state("");
  let locating = $state(false);
  let field = $state<HTMLElement>();
  const canLocate = typeof navigator !== "undefined" && "geolocation" in navigator;
  const showField = $derived(place === null || changing);

  const errorNote = (e: WeatherError) =>
    e === "unavailable" ? t("Weather is not available right now.") : e === "rate_limited" ? t("Too many searches. Try again in a moment.") : t("The search failed. Try again.");

  const label = (h: PlaceHit) => [h.name, h.region, h.country].filter((p) => p !== "").join(", ");
  const storedName = (h: PlaceHit) => [h.name, h.country].filter((p) => p !== "").join(", ");

  // A request older than the latest is aborted; its answer is never shown.
  let timer: ReturnType<typeof setTimeout> | undefined;
  let inflight: AbortController | undefined;
  function cancelSearch() {
    clearTimeout(timer);
    inflight?.abort();
    inflight = undefined;
  }
  function onquery() {
    cancelSearch();
    note = "";
    const q = query.trim();
    if ([...q].length < MIN_QUERY) {
      hits = [];
      return;
    }
    timer = setTimeout(async () => {
      const ctl = new AbortController();
      inflight = ctl;
      const r = await client.places(q, ctl.signal);
      if (ctl.signal.aborted) return;
      inflight = undefined;
      if (r.ok) hits = r.value.slice(0, MAX_HITS);
      else {
        hits = [];
        note = errorNote(r.error);
      }
    }, SEARCH_DEBOUNCE_MS);
  }
  $effect(() => () => cancelSearch());

  function choose(h: PlaceHit) {
    cancelSearch();
    commands.run("settings.weatherPlace", { place: { name: storedName(h), lat: h.lat, lon: h.lon } });
    query = "";
    hits = [];
    note = "";
    changing = false;
  }

  const round2 = (v: number) => Math.round(v * 100) / 100;

  function locate() {
    note = "";
    locating = true;
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = round2(pos.coords.latitude);
        const lon = round2(pos.coords.longitude);
        const r = await client.near(lat, lon);
        locating = false;
        if (!r.ok) {
          note = errorNote(r.error);
          return;
        }
        choose(r.value === null ? { name: t("Current location"), region: "", country: "", lat, lon } : { ...r.value, lat, lon });
      },
      (err) => {
        locating = false;
        note = err.code === err.PERMISSION_DENIED ? t("Location access was denied.") : t("Your location could not be found.");
      },
      { timeout: LOCATE_TIMEOUT_MS, maximumAge: LOCATE_MAX_AGE_MS },
    );
  }

  function change() {
    changing = true;
    note = "";
  }

  // Weather on with no place (chosen here, or by `⌘K`, which opens this section): the field takes the focus.
  $effect(() => {
    if (loaded && mode !== "off" && place === null) field?.querySelector("input")?.focus();
  });
  $effect(() => {
    if (changing) field?.querySelector("input")?.focus();
  });
</script>

<div class="groups">
  <Group label={t("Weather")} disabled={!loaded}>
    <Row label={t("Show")} hint={t("The forecast on the calendar's days and on Today.")}>
      <Segmented
        label={t("Show weather")}
        value={mode}
        options={MODES.map((o) => ({ ...o, title: commands.title("settings.weather", { weather: o.value }) }))}
        onselect={(v) => commands.run("settings.weather", { weather: v })}
      />
    </Row>
    <Row label={t("Place")} stack>
      {#if place !== null && !changing}
        <div class="chosen">
          <span class="place">{place.name}</span>
          <button type="button" class="link" onclick={change}>{t("Change")}</button>
        </div>
      {/if}
      {#if showField}
        <div class="search" bind:this={field}>
          <div class="search-bar">
            <div class="search-input">
              <TextInput bind:value={query} placeholder={t("Search city…")} attrs={{ "aria-label": t("Search for a place"), autocomplete: "off", oninput: onquery }} />
            </div>
            {#if canLocate}
              <button type="button" class="loc-btn" disabled={locating} onclick={locate}>{t("Use my location")}</button>
            {/if}
          </div>
          {#if hits.length > 0}
            <ul class="hits">
              {#each hits as h (`${h.lat},${h.lon},${h.name}`)}
                <li><button type="button" class="hit" onclick={() => choose(h)}>{label(h)}</button></li>
              {/each}
            </ul>
          {/if}
        </div>
      {/if}
      {#if note}<p class="note" role="alert">{note}</p>{/if}
    </Row>
    <Row label={t("Unit")}>
      <Segmented
        label={t("Temperature unit")}
        value={unit}
        options={UNITS.map((o) => ({ ...o, title: commands.title("settings.temperatureUnit", { unit: o.value }) }))}
        onselect={(v) => commands.run("settings.temperatureUnit", { unit: v })}
      />
    </Row>
  </Group>
  <p class="attribution">
    {t("Weather data:")} <a href="https://api.met.no/" target="_blank" rel="noopener noreferrer">MET Norway</a> · {t("Places:")}
    <a href="https://www.geonames.org/" target="_blank" rel="noopener noreferrer">GeoNames</a>
  </p>
</div>

<style>
  .groups {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }
  .chosen {
    display: flex;
    align-items: baseline;
    gap: var(--space-3);
  }
  .place {
    font-size: var(--text-13);
  }
  .search {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    --input: var(--background);
  }
  .search-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
  }
  .search-input {
    flex: 1 1 12rem;
    min-width: 0;
  }
  .search-input :global(.input) {
    border-color: color-mix(in oklch, var(--border) 82%, transparent);
  }
  .loc-btn {
    display: inline-flex;
    flex: none;
    align-items: center;
    height: 2rem;
    padding: 0 0.75rem;
    border: 0;
    border-radius: var(--radius-control);
    background: var(--background);
    color: var(--secondary-foreground);
    font: inherit;
    font-size: var(--text-12);
    font-weight: 500;
    white-space: nowrap;
    cursor: var(--cursor-hand);
    box-shadow:
      inset 0 0 0 1px color-mix(in oklch, var(--border) 82%, transparent),
      var(--shadow-xs);
  }
  .loc-btn:disabled {
    cursor: default;
    opacity: 0.5;
  }
  @media (hover: hover) and (pointer: fine) {
    .loc-btn:not(:disabled):hover {
      background: var(--accent);
      color: var(--foreground);
      box-shadow:
        inset 0 0 0 1px color-mix(in oklch, var(--border) 95%, transparent),
        var(--shadow-sm);
    }
  }
  .hits {
    display: flex;
    flex-direction: column;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .hit,
  .link {
    padding: var(--space-1) 0;
    border: 0;
    background: none;
    color: var(--foreground);
    font: inherit;
    font-size: var(--text-13);
    text-align: left;
    cursor: pointer;
  }
  .hit {
    width: 100%;
    padding: var(--space-2) var(--space-2);
    border-radius: var(--radius-control);
  }
  .hit:hover {
    background: var(--accent);
  }
  .link {
    color: var(--muted-foreground);
    text-decoration: underline;
  }
  .link:disabled {
    cursor: default;
    opacity: 0.5;
  }
  .note {
    margin: 0;
    color: var(--muted-foreground);
    font-size: var(--text-13);
  }
  .attribution {
    margin: 0;
    color: var(--muted-foreground);
    font-size: var(--text-13);
  }
  .attribution a {
    color: inherit;
  }
</style>
