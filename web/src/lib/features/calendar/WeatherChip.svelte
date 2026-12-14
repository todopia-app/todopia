<script lang="ts">
  import { Icon } from "../../ui";
  import { formatTemp, resolveUnit, skyIcon, skyLabel, type DayWeather } from "../../weather";

  // The day's forecast in its date cell (weather spec §5.1): the sky's icon and the high. The tooltip and the accessible name
  // carry the whole day, "Rain · 8° / 3° · 6 mm" (the rain only from 1 mm). Below the width where the number would touch the
  // date label (a container query on the date cell) only the icon stays.
  let { day, unit }: { day: DayWeather; unit: "auto" | "c" | "f" } = $props();

  const u = $derived(resolveUnit(unit, navigator.language));
  const high = $derived(formatTemp(day.max, u));
  const text = $derived(
    `${skyLabel(day.sky)} · ${high} / ${formatTemp(day.min, u)}${day.precip >= 1 ? ` · ${Math.round(day.precip)} mm` : ""}`,
  );
</script>

<span class="weather-chip" role="img" aria-label={text} data-tip={text} data-weather-day={day.date}>
  <Icon paths={skyIcon(day.sky, true)} size={13} />
  <span class="temp">{high}</span>
</span>

<style>
  /* On the day number's row, at the cell's right edge: the top right corner belongs to the day ring. The weekday's size, so the
     hint stays quieter than the date. */
  .weather-chip {
    position: absolute;
    top: 1.875rem;
    right: var(--space-2);
    display: inline-flex;
    align-items: center;
    gap: 0.1875rem;
    color: color-mix(in oklch, var(--muted-foreground) 80%, transparent);
    font-size: var(--text-11);
    font-variant-numeric: tabular-nums lining-nums;
    letter-spacing: var(--tracking-figures);
    line-height: 1rem;
  }
  /* The number is centred, so the temperature fits while half the cell clears half the number plus the chip (the query
     measures the cell's content box, inside its side padding). */
  @container (width < 7.75rem) {
    .temp {
      display: none;
    }
  }
</style>
