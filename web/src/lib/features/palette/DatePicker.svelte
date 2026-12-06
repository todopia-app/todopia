<script lang="ts">
  import { onMount, tick } from "svelte";
  import { deviceZone, epochDayOf, isoDate, localDay, nowInstant, parseIsoDate } from "../../core/time";
  import { preferences } from "../../model/settings";
  import type { SyncEngine } from "../../sync";
  import { Dialog } from "../../ui";
  import MonthGrid from "../../ui/MonthGrid.svelte";

  // The "Go to date" dialog (M4c A19, R15): the body of `app`'s `pickDate` port, in this lazy chunk
  // for the shell budget (spec §12's first lever; `g d` is an awaited effect). A `ui/Dialog` titled
  // `title` with the month grid on today's month (the device zone), today focused; a picked day
  // (click, `Enter`, `Space`) answers its epoch day, `Esc` / × answer `undefined`.
  let {
    engine,
    userId,
    title,
    onanswer,
  }: { engine: SyncEngine; userId: string | undefined; title: string; onanswer: (day: number | undefined) => void } = $props();

  const today = isoDate(localDay(nowInstant(), deviceZone()));
  const start = parseIsoDate(today);
  let month = $state({ year: start.year, month: start.month });
  const weekStart = $derived(preferences(engine, userId).weekStart);
  let root = $state<HTMLElement>();

  // The dialog focuses its first control (the grid's "Previous month") on mount: today's cell instead, after it.
  onMount(() => void tick().then(() => root?.querySelector<HTMLElement>('[role="gridcell"][tabindex="0"]')?.focus()));
</script>

<Dialog {title} onclose={() => onanswer(undefined)}>
  <div bind:this={root}>
    <MonthGrid
      {month}
      {weekStart}
      selected={null}
      {today}
      onpick={(iso) => onanswer(epochDayOf(parseIsoDate(iso)))}
      onmonth={(m) => (month = m)}
    />
  </div>
</Dialog>
