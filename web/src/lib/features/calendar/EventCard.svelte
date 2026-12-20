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
  const durMin = $derived(Math.max(item.endMin - item.startMin, MIN_PACK_MIN));
  const y = $derived(isIdentity(axis) ? undefined : place(axis, item.startMin));
  const y2 = $derived(isIdentity(axis) ? undefined : place(axis, item.startMin + durMin));
</script>

<div
  class="event"
  class:hollow={look.hollow}
  class:short={durMin <= 45}
  class:stacked={columns > 1}
  data-event-id={item.id}
  style:--start-min={item.startMin}
  style:--dur-min={durMin}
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
      <span class="title">{#if event?.conferenceUrl}<span class="video"><Icon paths={VIDEO} size={13} /></span>{/if}{look.title}</span>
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
    --avail: calc(100% - 2 * var(--slot-end));
    --step: min(1.75rem, calc(var(--avail) * 0.65 / var(--columns)));
    --offset: calc(var(--column) * var(--step));
    position: absolute;
    top: calc(var(--start-min) / 1440 * 100% + var(--slot-start));
    left: calc(var(--slot-end) + var(--offset));
    width: calc(var(--avail) - var(--offset));
    height: calc(var(--dur-min) / 1440 * 100% - var(--slot-start) - var(--slot-end));
    min-height: 1rem;
    box-sizing: border-box;
    overflow: hidden;
    --card-r: min(0.375rem, var(--radius-card));
    --edge-r: calc(var(--card-edge) + (1 - sign(var(--card-edge))) * var(--card-r));
    border-left: var(--card-edge) solid var(--edge);
    border-radius: var(--edge-r) var(--card-r) var(--card-r) var(--edge-r);
    box-shadow: var(--card-shadow);
    background: var(--surface);
    color: var(--card-text);
    container: event / size;
  }
  .event.short {
    --card-r: min(0.25rem, var(--radius-card));
  }
  .stacked {
    box-shadow:
      0 0 0 1px var(--background),
      var(--card-shadow);
    z-index: calc(min(var(--column), 8));
  }
  @media (hover: hover) and (pointer: fine) {
    .event:not(.hollow):hover {
      background: color-mix(in oklab, var(--card-text) 5%, var(--surface));
      box-shadow: var(--shadow-sm);
    }
    .stacked:not(.hollow):hover {
      box-shadow:
        0 0 0 1px var(--background),
        var(--shadow-sm);
    }
  }
  /* A collapsed night: placed as `Card` is (spec 2026-11-30 §3.1). */
  :global(.night) .event {
    top: calc(var(--y-vis) / var(--vis-min) * (100% - var(--strips) * var(--night-strip)) + var(--y-strips) * var(--night-strip) + var(--slot-start));
    height: calc(
      (var(--y2-vis) - var(--y-vis)) / var(--vis-min) * (100% - var(--strips) * var(--night-strip)) +
        (var(--y2-strips) - var(--y-strips)) * var(--night-strip) - var(--slot-start) - var(--slot-end)
    );
  }
  .event:not(.hollow) {
    --time-color: color-mix(in oklch, var(--card-text) 68%, transparent);
  }
  /* Not answered yet (tentative): subtle diagonal hatch over the ground with a quiet 1 px tinted hairline. */
  .hollow {
    background:
      repeating-linear-gradient(
        -45deg,
        color-mix(in oklch, var(--surface) 42%, transparent) 0 4px,
        transparent 4px 8px
      ),
      var(--background);
    /* The page's text and time on the page, not a lit card's (Neon). */
    color: color-mix(in oklch, var(--foreground) 86%, transparent);
    --card-text-muted: var(--muted-foreground);
    --card-accent: initial;
    outline: none;
    box-shadow: inset 0 0 0 1px color-mix(in oklch, var(--edge) 32%, transparent);
  }
  .hollow.stacked {
    box-shadow:
      0 0 0 1px var(--background),
      inset 0 0 0 1px color-mix(in oklch, var(--edge) 32%, transparent);
  }
  @media (hover: hover) and (pointer: fine) {
    .hollow:hover {
      background:
        repeating-linear-gradient(
          -45deg,
          color-mix(in oklch, var(--surface) 58%, transparent) 0 4px,
          transparent 4px 8px
        ),
        var(--background);
      box-shadow: inset 0 0 0 1px color-mix(in oklch, var(--edge) 50%, transparent);
    }
    .hollow.stacked:hover {
      box-shadow:
        0 0 0 1px var(--background),
        inset 0 0 0 1px color-mix(in oklch, var(--edge) 50%, transparent);
    }
  }
  .open {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    width: 100%;
    padding: 0 0.25rem 0 0.4375rem;
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    font-size: var(--text-13);
    line-height: min(1.125rem, 100cqh);
    letter-spacing: -0.006em;
    text-align: left;
    cursor: var(--cursor-hand);
    touch-action: manipulation;
  }
  .text {
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    gap: 0.0625rem;
    min-width: 0;
    min-height: 0;
    padding-block: clamp(0px, (100cqh - 1.125rem) / 2, 0.3125rem);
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
    vertical-align: -0.125rem;
    color: var(--card-accent, var(--edge));
    opacity: 0.85;
  }
  .open:focus-visible {
    outline: 1.5px solid var(--ring);
    outline-offset: -1.5px;
  }
</style>
