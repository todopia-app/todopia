<script lang="ts" module>
  /** How long a dragged task rests on the strip (or on the whole lists' bar) before the other part opens under it. */
  export const REST_MS = 600;
  /** This device has dragged a task from the sheet to a day: the hint has done its work. */
  const HINT_KEY = "tp.sheetHint";
  /** A pull shorter than this (px) goes back. */
  const PULL_PX = 32;
  /** The strip's height, and the share of the calendar's height the half's lists take: `Shell`'s `--foot` and `--lists` too. */
  export const STRIP_PX = 44;
  export const LISTS = 0.4;
  /** Where the sheet stands: its strip alone, over the calendar's lower part, or over all of it. */
  export type SheetAt = "strip" | "half" | "full";
</script>

<script lang="ts">
  import { flushSync, onDestroy, onMount, tick, untrack, type Snippet } from "svelte";
  import { t } from "../lib/core/i18n";
  import type { DragItem } from "../lib/model/drop";
  import { Icon } from "../lib/ui";
  import type { DropZones } from "../lib/widgets";

  // A phone's lists: a sheet under its calendar (owner 2026-12-23, in place of the bar's Lists / Calendar switch). Its strip
  // stands at the calendar's foot; pulled up, the lists take the lower part, and a task goes from a list to a day and back by
  // a finger; pulled on, they take the screen, with the search and the goals. The calendar ends where the half sheet begins,
  // never under it: both sides find a drag's target by its rect. Off a phone it is no box at all (`display: contents`): the
  // sidebar inside stays mounted, whatever the layout.
  let {
    on,
    at,
    onat,
    away,
    dragging,
    storage,
    label,
    count,
    zones,
    ondropped,
    children,
  }: {
    /** A phone with its calendar and lists; otherwise the children stand alone. */
    on: boolean;
    at: SheetAt;
    onat: (at: SheetAt) => void;
    /** A task of the lists is over the calendar: the sheet makes way. */
    away: boolean;
    /** A task of the lists is being dragged. */
    dragging: boolean;
    /** The device's storage (none in the demo). */
    storage: Storage | null;
    label: string;
    count: number;
    zones: DropZones<DragItem>;
    /** The lists come back after a drop at `y` (client px) that they would cover from `top` on: the calendar scrolls it clear. */
    ondropped: (y: number, top: number) => void;
    children: Snippet;
  } = $props();

  /** Made way for a drag; back when it ends, or when the task rests on the strip. */
  let lowered = $state(false);
  let resting = $state(false);
  let strip = $state<HTMLElement>();
  let sheet = $state<HTMLElement>();
  let bar = $state<HTMLElement>();
  const half = $derived(on && at === "half");
  const full = $derived(on && at === "full");
  const shown = $derived(half && !lowered);
  $effect(() => {
    if (away && untrack(() => half)) lowered = true;
  });
  let lastY = 0;
  /** The drag of a task of the lists has ended (`app`). */
  export function settle(): void {
    if (!lowered) return;
    lowered = false;
    if (!half) return;
    learned = true;
    try {
      storage?.setItem(HINT_KEY, "1");
    } catch {
      // A blocked storage forgets: the hint shows again.
    }
    dropped = lastY;
  }

  // The slide: a transform alone, on the compositor, a finger's and its own (2026-12-23: the height and place it moved by
  // laid the page out every frame). The panel is as tall as what shows of it at rest (`tall` while it moves above the half),
  // and has no transform there: a row's menu inside is `position: fixed`.
  const SLIDE_MS = 240;
  let tall = $state(false);
  let rested = $state(true);
  let slide: Animation | undefined;
  /** The half sheet stands still: the calendar may end above it (while it slides the calendar keeps its height under it). */
  export const isRested = () => shown && rested;
  /** The room of the lists, px: at half, and over the whole calendar. */
  const rooms = () => {
    const { height, bottom } = sheet!.offsetParent!.getBoundingClientRect();
    return { lists: height * LISTS, max: height - STRIP_PX, bottom };
  };
  /** How much of the lists shows now, wherever a slide is at. */
  const seen = () => {
    const r = rooms();
    return r.bottom - sheet!.getBoundingClientRect().top - STRIP_PX;
  };
  const place = $derived<SheetAt | undefined>(!on ? undefined : full ? "full" : shown ? "half" : "strip");
  let from: number | undefined;
  let last: SheetAt | undefined;
  $effect.pre(() => {
    const next = place;
    // Before the page changes: from where it stands, in whatever slide.
    if (next !== undefined && last !== undefined && next !== last && sheet) from ??= untrack(seen);
  });
  $effect(() => {
    const next = place;
    const before = last;
    last = next;
    if (next === undefined || before === undefined || next === before || !sheet) return void (from = undefined);
    untrack(() => slideTo(next));
  });
  function slideTo(to: SheetAt) {
    const start = from ?? seen();
    from = undefined;
    const { lists, max } = rooms();
    const end = to === "full" ? max : to === "half" ? lists : 0;
    slide?.cancel();
    const high = Math.max(start, end) > lists + 1;
    flushSync(() => {
      tall = high;
      rested = false;
    });
    const top = high ? max : lists;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const run = sheet!.animate([{ transform: `translateY(${top - start}px)` }, { transform: `translateY(${top - end}px)` }], { duration: still ? 0 : SLIDE_MS, easing: "cubic-bezier(0.2, 0, 0, 1)", fill: "both" });
    slide = run;
    run.onfinish = () => {
      if (slide !== run) return;
      flushSync(() => {
        tall = false;
        rested = true;
      });
      run.cancel();
      slide = undefined;
      const drop = dropped;
      dropped = undefined;
      if (drop !== undefined && shown) ondropped(drop, rooms().bottom - rooms().lists - STRIP_PX);
    };
  }
  onDestroy(() => slide?.cancel());
  /** Where a task was let go, until the lists are back. */
  let dropped: number | undefined;

  let learned = $state(untrack(() => readLearned()));
  function readLearned(): boolean {
    try {
      return storage?.getItem(HINT_KEY) != null;
    } catch {
      return false;
    }
  }

  /** The strip counts a rest: not while the finger that opened the calendar from the bar is still where the strip came up. */
  let armed = true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const leave = () => {
    clearTimeout(timer);
    timer = undefined;
    resting = false;
  };
  const rest = (then: () => void) => {
    if (timer !== undefined) return;
    resting = true;
    timer = setTimeout(() => {
      leave();
      then();
    }, REST_MS);
  };
  onDestroy(leave);
  const task = (item: DragItem) => item.kind === "task";
  onMount(() => {
    const z = untrack(() => zones);
    // Let go on either before the other part opens: the task stays where it was.
    const offStrip = z.register({
      ghost: "source",
      element: () => (on && !full && !shown ? strip : undefined),
      accepts: task,
      over: () => {
        if (armed)
          rest(() => {
            lowered = false;
            onat("half");
          });
        return { allowed: true };
      },
      leave: () => {
        armed = true;
        leave();
      },
      drop: leave,
    });
    const offBar = z.register({
      ghost: "source",
      element: () => (full ? bar : undefined),
      accepts: task,
      over: () => {
        rest(() => {
          armed = false;
          lowered = true;
          onat("half");
        });
        return { allowed: true };
      },
      leave,
      drop: leave,
    });
    return () => {
      offStrip();
      offBar();
    };
  });

  // The strip follows the finger; let go, the sheet goes to the place it was pulled towards. A tap is the button's click.
  // Not state: a move writes one transform.
  let pull: { id: number; y: number; from: number; now: number; lists: number; max: number } | undefined;
  let pulled = false;
  function down(ev: PointerEvent) {
    if (ev.button !== 0 || !sheet || !strip) return;
    pulled = false;
    const now = seen();
    const { lists, max } = rooms();
    pull = { id: ev.pointerId, y: ev.clientY, from: now, now, lists, max };
    strip.setPointerCapture(ev.pointerId);
  }
  function move(ev: PointerEvent) {
    if (pull?.id !== ev.pointerId) return;
    const by = pull.y - ev.clientY;
    if (!pulled) {
      if (Math.abs(by) <= 6) return;
      pulled = true;
      slide?.cancel();
      slide = undefined;
      flushSync(() => {
        tall = true;
        rested = false;
      });
    }
    pull.now = Math.max(0, Math.min(pull.max, pull.from + by));
    sheet!.style.transform = `translateY(${pull.max - pull.now}px)`;
  }
  function up(ev: PointerEvent) {
    if (pull?.id !== ev.pointerId) return;
    const { from: start, now, lists, max } = pull;
    pull = undefined;
    if (!pulled) return;
    const by = now - start;
    let to = at;
    if (by > PULL_PX) to = at === "half" || now > lists + (max - lists) / 4 ? "full" : "half";
    else if (by < -PULL_PX) to = at === "half" || now < lists / 2 ? "strip" : "half";
    from = now;
    sheet!.style.transform = "";
    if (to !== at) onat(to);
    // Not moved (a short pull, a refused command): back to where it stands.
    void tick().then(() => from !== undefined && place && slideTo(place));
  }
</script>

<svelte:window onpointerupcapture={(ev) => (lastY = ev.clientY)} />

<div
  bind:this={sheet}
  class="side"
  class:sheet={on}
  class:shown
  class:full
  class:tall
  class:moving={!rested}
>
  {#if on}
    <button
      bind:this={strip}
      type="button"
      class="handle"
      data-lists-handle
      class:resting
      aria-expanded={at !== "strip"}
      aria-label={at === "strip" ? t("Show the lists: {label}, {n}", { label, n: count }) : at === "half" ? t("Hide the lists") : t("Show the calendar")}
      style:--rest="{REST_MS}ms"
      onpointerdown={down}
      onpointermove={move}
      onpointerup={up}
      onpointercancel={up}
      onclick={() => {
        if (!pulled) onat(at === "strip" ? "half" : "strip");
        pulled = false;
      }}
    >
      <span class="grip"></span>
      {#if full}<span class="name"><Icon name="calendar" size={15} />{t("Calendar")}</span>
      {:else if !shown}<span class="name">{label}{#if count > 0}<span class="count">{count}</span>{/if}</span>
      {:else if !learned}<span class="hint">{t("Hold a task, then drag it to a day")}</span>{/if}
    </button>
  {/if}
  <div class="lists" inert={on && at === "strip"}>{@render children()}</div>
  {#if full && dragging}
    <div bind:this={bar} class="bar" class:resting style:--rest="{REST_MS}ms" aria-hidden="true">{t("Hold here to open the calendar")}</div>
  {/if}
</div>

<style>
  .side,
  .lists {
    display: contents;
  }
  .side.sheet {
    position: absolute;
    z-index: 10; /* over the calendar's sticky rows */
    inset-inline: 0;
    /* `--strip`, `--lists`: the body's (`Shell`), which ends the calendar above them. */
    bottom: calc(-1 * var(--lists));
    display: flex;
    flex-direction: column;
    height: calc(var(--strip) + var(--lists));
    border-radius: 1rem 1rem 0 0;
    background: var(--background);
    box-shadow:
      0 -1px 0 var(--border),
      0 -6px 20px oklch(0 0 0 / 0.07);
  }
  .side.sheet.shown,
  .side.sheet.full,
  .side.sheet.moving {
    bottom: 0;
  }
  .side.sheet.full,
  .side.sheet.tall {
    height: 100%;
  }
  .side.sheet.moving {
    will-change: transform;
  }
  .sheet .lists {
    display: flex;
    flex: 1;
    min-height: 0;
  }
  .handle {
    position: relative;
    display: flex;
    flex: none;
    align-items: center;
    justify-content: center;
    height: var(--strip);
    padding: 0.375rem var(--space-4) 0;
    border: 0;
    border-radius: 1rem 1rem 0 0;
    overflow: hidden;
    background: transparent;
    color: var(--foreground);
    font: inherit;
    font-size: var(--text-14);
    touch-action: none;
  }
  /* Half open, the handle is its grip alone, with the hint until it is learned. */
  .shown .handle {
    height: 1.625rem;
  }
  .shown .handle:has(.hint) {
    height: 2.375rem;
  }
  .grip {
    position: absolute;
    top: 0.375rem;
    width: 2.25rem;
    height: 0.25rem;
    border-radius: 9999px;
    background: color-mix(in oklch, var(--foreground) 22%, transparent);
  }
  .name {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    font-weight: 500;
  }
  .count {
    color: var(--muted-foreground);
    font-weight: 400;
    font-variant-numeric: tabular-nums;
  }
  .hint {
    color: var(--muted-foreground);
    font-size: var(--text-13);
  }
  .bar {
    position: relative;
    display: flex;
    flex: none;
    align-items: center;
    justify-content: center;
    height: 4rem;
    margin: 0 var(--space-3) var(--space-3);
    border-radius: 0.875rem;
    overflow: hidden;
    background: var(--secondary);
    color: var(--secondary-foreground);
    font-size: var(--text-14);
    font-weight: 500;
  }
  /* A task resting there: it fills until the other part opens. */
  .bar::before,
  .handle::before {
    content: "";
    position: absolute;
    inset: 0;
    background: color-mix(in oklch, var(--foreground) 9%, transparent);
    transform: scaleX(0);
    transform-origin: left;
  }
  .bar.resting::before,
  .handle.resting::before {
    transform: none;
    transition: transform var(--rest) linear;
  }
  .handle:focus-visible {
    outline: 2px solid var(--ring);
    outline-offset: -2px;
  }
</style>
