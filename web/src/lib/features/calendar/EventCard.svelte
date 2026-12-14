<script lang="ts">
  import type { Commands } from "../../commands";
  import { formatTime, formatTimeRange } from "../../core/time";
  import { MIN_PACK_MIN, type GridItem } from "../../model/calendar";
  import { eventLook } from "../../model/external-calendars";
  import { IDENTITY, isIdentity, place, type TimeAxis } from "../../model/time-axis";
  import type { SyncEngine } from "../../sync";
  import { Icon } from "../../ui";
  import CardTime from "./CardTime.svelte";

  // An external calendar's timed event in its day column (spec 2026-11-27 §5.3, ADR 0045): placed exactly as a task's
  // `Card` (the same `--start-min` / `--dur-min` / `--column` / `--columns` contract, read only on this element) and
  // drawn in its calendar's hue with the card's tokens (`--card-edge`, `--radius-card`, `--card-shadow`), filled, or
  // hollow while the person has not said yes (tentative, not answered). Read-only: no checkbox, no cover, no resize
  // zones, no `data-task-item` (the gestures, the rubber band and the selection never see it); the press starts no
  // gesture (`[data-event-id]`), a click opens the event's popover (`event.open`). Not a Tab stop (the calendar's
  // one Tab stop walks tasks). A video icon marks an event with a meeting link. On a collapsed night's `axis` it is
  // placed as `Card` is (`--y-vis` … `--y2-strips` from `place()`, the body's `.night` rule).
  let {
    engine,
    commands,
    item,
    column,
    columns,
    dayLabel,
    hour12,
    axis = IDENTITY,
  }: {
    engine: SyncEngine;
    commands: Commands;
    item: GridItem;
    column: number;
    columns: number;
    /** The day in the accessible name (`Mon 16 Nov`). */
    dayLabel: string;
    hour12: boolean;
    /** The time axis the ribbon shows (`model/time-axis`): a collapsed night places the card by `place()`. */
    axis?: TimeAxis;
  } = $props();

  // Feather's `video`, beside the only component that draws it (the shell's icon table stays small).
  const VIDEO = '<polygon points="23 7 16 12 23 17 23 7"></polygon><rect x="1" y="5" width="15" height="14" rx="2" ry="2"></rect>';

  const event = $derived(engine.externalEvent(item.task));
  const calendar = $derived(event ? engine.externalCalendar(event.calendarId) : undefined);
  const look = $derived(event && calendar ? eventLook(event, calendar) : { hue: "neutral" as const, hollow: false, title: "" });
  const ends = $derived(item.endMin > item.startMin ? formatTimeRange(item.startMin, item.endMin, hour12) : undefined);
  const start = $derived(ends?.start ?? formatTime(item.startMin, hour12));
  const end = $derived(ends?.end);
  const range = $derived(end === undefined ? start : `${start}–${end}`);
  const y = $derived(isIdentity(axis) ? undefined : place(axis, item.startMin));
  const y2 = $derived(isIdentity(axis) ? undefined : place(axis, item.startMin + Math.max(item.endMin - item.startMin, MIN_PACK_MIN)));
</script>

<div
  class="event"
  class:hollow={look.hollow}
  class:stacked={columns > 1}
  data-event-id={item.id}
  style:--start-min={item.startMin}
  style:--dur-min={Math.max(item.endMin - item.startMin, MIN_PACK_MIN)}
  style:--column={column}
  style:--columns={columns}
  style:--y-vis={y?.vis}
  style:--y-strips={y?.strips}
  style:--y2-vis={y2?.vis}
  style:--y2-strips={y2?.strips}
  style:--surface={`var(--pop-${look.hue}-card)`}
  style:--edge={`var(--pop-${look.hue}-ink)`}
>
  <button
    type="button"
    class="open"
    tabindex={-1}
    data-popover-placement="right-start"
    aria-label="{look.title}, {dayLabel}, {range}{calendar ? `, ${calendar.name}` : ''}"
    onclick={() => commands.run("event.open", { id: item.id })}
  >
    <span class="text">
      <span class="title">{#if event?.conferenceUrl}<span class="video"><Icon paths={VIDEO} size={16} /></span>{/if}{look.title}</span>
      <CardTime {start} {end} />
    </span>
  </button>
</div>

<style>
  /* The card's place and shape, as `Card`'s (its `@property` registrations of the place numbers are global). */
  /* The keyboard's ring and a set's outline in the card's own colours (Neon's lit cards take dark ones). */
  .event:not(.hollow) {
    --ring: var(--card-ring);
    --selection-ring: var(--card-selection);
  }
  .event {
    --inset-l: 2px;
    --inset-r: 6px;
    position: absolute;
    top: calc(var(--start-min) / 1440 * 100%);
    left: calc(var(--column) / var(--columns) * (100% - var(--inset-l) - var(--inset-r)) + var(--inset-l));
    width: calc((100% - var(--inset-l) - var(--inset-r)) * (var(--columns) - var(--column)) / var(--columns));
    height: calc(var(--dur-min) / 1440 * 100% - 1px);
    box-sizing: border-box;
    overflow: hidden;
    --edge-r: calc(var(--card-edge) + (1 - sign(var(--card-edge))) * var(--radius-card) / 4);
    border-left: var(--card-edge) solid var(--edge);
    border-radius:
      var(--edge-r) calc(var(--radius-card) / 4) calc(var(--radius-card) / 4) var(--edge-r) /
      min(calc(var(--radius-card) / 4), 15%);
    box-shadow: var(--card-shadow);
    background: var(--surface);
    color: var(--card-text);
    container-type: size;
  }
  /* A collapsed night: placed as `Card` is (spec 2026-11-30 §3.1). */
  :global(.night) .event {
    top: calc(var(--y-vis) / var(--vis-min) * (100% - var(--strips) * var(--night-strip)) + var(--y-strips) * var(--night-strip));
    height: calc(
      (var(--y2-vis) - var(--y-vis)) / var(--vis-min) * (100% - var(--strips) * var(--night-strip)) +
        (var(--y2-strips) - var(--y-strips)) * var(--night-strip) - 1px
    );
  }
  /* Not answered yet: the ground shows through, outlined in the hue's ink. */
  .hollow {
    background: var(--background);
    /* The page's text and time on the page, not a lit card's (Neon). */
    color: var(--foreground);
    --card-text-muted: var(--muted-foreground);
    --card-accent: initial;
    outline: 1px dashed var(--edge);
    outline-offset: -1px;
    box-shadow: none;
  }
  .open {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    width: 100%;
    padding: 0 0.25rem 0 0.375rem;
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    font-size: var(--text-13);
    line-height: 1.125rem;
    letter-spacing: -0.006em;
    text-align: left;
    cursor: var(--cursor-hand);
    touch-action: manipulation;
  }
  .text {
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    padding-block: 0.25rem;
    overflow: hidden;
    container-type: size;
  }
  .title {
    min-width: 0;
    overflow: hidden;
    font-weight: var(--weight-title);
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .video {
    display: inline-flex;
    margin-right: 0.25rem;
    vertical-align: -0.1875rem;
    color: var(--card-accent, var(--edge));
  }
  .open:focus-visible {
    outline: 1.5px solid var(--ring);
    outline-offset: -1.5px;
  }
</style>
