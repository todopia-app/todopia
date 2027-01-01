<script lang="ts">
  import { onMount, tick, untrack } from "svelte";
  import { t } from "../../core/i18n";
  import { civilOfEpochDay, epochDayOfIso, isoOfEpochDay } from "../../core/time";
  import { Popover } from "../../ui";
  import MonthGrid from "../../ui/MonthGrid.svelte";

  // The month label's dropdown (UX polish 4): a month grid under "November 2026 ⌄", on the month the
  // calendar shows, today marked and the visible days highlighted. A picked day answers its epoch day
  // (the calendar runs `calendar.goToDate {day}`); a press outside or `Esc` closes it. A drag picks
  // the day it started on (`MonthGrid`'s first plain pick), once. A lazy chunk
  // (`month-menu-chunk`), loaded at the first click, so the shell does not carry the grid.
  let {
    anchor,
    from,
    to,
    today,
    weekStart,
    onpick,
    onclose,
  }: {
    anchor: HTMLElement | null;
    from: number;
    to: number;
    today: number;
    weekStart: number;
    onpick: (day: number) => void;
    onclose: () => void;
  } = $props();

  // Opens on the month the calendar shows; then paged by the grid's own arrows.
  let month = $state(untrack(() => {
    const c = civilOfEpochDay(from);
    return { year: c.year, month: c.month };
  }));
  const selected = $derived({ from: isoOfEpochDay(from), to: isoOfEpochDay(to) });
  let root = $state<HTMLElement>();

  onMount(() => void tick().then(() => root?.querySelector<HTMLElement>('[role="gridcell"][tabindex="0"]')?.focus()));
</script>

<Popover {anchor} open label={t("Go to date")} placement="bottom-start" onclose={() => onclose()}>
  <div class="month-menu" bind:this={root}>
    <MonthGrid
      {month}
      {weekStart}
      {selected}
      today={isoOfEpochDay(today)}
      onpick={(iso, extend) => {
        // One day, no range: a Shift pick or a drag's extension is ignored (a drag would otherwise
        // jump twice in one event: to the day it started on, then to the day it entered).
        if (extend) return;
        const day = epochDayOfIso(iso);
        if (day !== undefined) onpick(day);
      }}
      onmonth={(m) => (month = m)}
    />
  </div>
</Popover>

<style>
  .month-menu {
    padding: var(--space-3);
  }
</style>
