<script lang="ts">
  import { t } from "../../core/i18n";
  import { Icon } from "../../ui";
  import { formatTemp, resolveUnit, skyIcon, skyLabel, type DayWeather } from "../../weather";

  // The day's forecast in its date cell (weather spec §5.1): the sky's icon and the high. The tooltip and the accessible name
  // carry the whole day, "Rain · 8° / 3° · 6 mm" (the rain only from 1 mm). Below the width where the number would touch the
  // date label (a container query on the date cell) only the icon stays.
  let { day, unit }: { day: DayWeather; unit: "auto" | "c" | "f" } = $props();

  const u = $derived(resolveUnit(unit, navigator.language));
  const high = $derived(formatTemp(day.max, u));
  const text = $derived(
    `${skyLabel(day.sky)} · ${high} / ${formatTemp(day.min, u)}${day.precip >= 1 ? ` · ${t("{n} mm", { n: Math.round(day.precip) })}` : ""}`,
  );
</script>

<span class="weather-chip" role="img" aria-label={text} data-tip={text} data-weather-day={day.date}>
  <Icon paths={skyIcon(day.sky, true)} size={13} />
  <span class="temp">{high}</span>
</span>

<style>
  /* Sits inside `.date-meta` on the single-line date row beside the day progress ring. */
  .weather-chip {
    display: inline-flex;
    flex: none;
    align-items: center;
    gap: 0.1875rem;
    color: color-mix(in oklch, var(--muted-foreground) 78%, transparent);
    font-size: var(--text-11);
    font-variant-numeric: tabular-nums lining-nums;
    letter-spacing: var(--tracking-figures);
    line-height: 1rem;
  }
  /* Drop the temperature once a column is too narrow to hold date + icon + temp + ring comfortably. */
  @container (width < 7.5rem) {
    .temp {
      display: none;
    }
  }
  @container (width < 4.5rem) {
    .weather-chip {
      display: none;
    }
  }
</style>
