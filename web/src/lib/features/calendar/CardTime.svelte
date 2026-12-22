<script lang="ts">
  // The time range under a calendar card's title (UX polish 5, owner 2026-11-21: as TickTick), shared by the card,
  // the gesture's ghost and the draft so the three look the same: 12 px and muted (`--time-color` overrides it, light
  // on a cover photo), the whole range or none — never cut or clipped. Its container is the box holding the title's
  // line (20 px) and this one, its content box exactly that area: the card's `.text`, the ghost's `.text`, the draft.
  // One line tall, the range is one unbreakable box after an empty one (`.gate`: the break opportunity; WebKit takes
  // none at a `<wbr>` before an inline block), so when it is wider than the box it wraps onto the clipped second line
  // whole and the line shows nothing. Where two time lines fit, its parts may part: "1:45 PM" over "–6:15 PM". Too
  // short for a time line under the title: hidden. `alone`: no title above it (the ghost of a drawn slot, the time its
  // only feedback), so the same rules start at the box's top.
  let { start, end, alone = false }: { start: string; end?: string; alone?: boolean } = $props();
</script>

<span class="time" class:alone><span class="gate"></span><span class="range"><span>{start}</span>{#if end !== undefined}<span>–{end}</span>{/if}</span></span>

<style>
  .time {
    display: block;
    flex: none;
    height: 0.875rem;
    overflow: hidden;
    color: var(--time-color, var(--card-text-muted));
    font-size: var(--text-11);
    font-variant-numeric: tabular-nums;
    line-height: 0.875rem;
    opacity: 0.82;
  }
  .gate,
  .range {
    display: inline-block;
    white-space: nowrap;
  }
  /* The space under the title is this line's own, so the card, the ghost and the draft hold the time at one height: a
     card picked up or put down never moves it (owner 2026-12-22: the ghost and the draft had none, and it jumped). */
  .time:not(.alone) {
    margin-top: 0.0625rem;
  }
  @container (height >= 2.125rem) {
    .time:not(.alone) {
      margin-top: 0.125rem;
    }
  }
  /* Under the title's 18 px line there is no room for a 14 px time line (alone: no room for one at all). */
  @container (height < 2rem) {
    .time:not(.alone) {
      display: none;
    }
  }
  @container (height < 0.875rem) {
    .alone {
      display: none;
    }
  }
  /* Room for two time lines, and wide enough for either part (the widest, "–10:00 AM", is 60.4 px): a range wider
     than the box breaks between its parts. A narrower box stays all-or-nothing on one line. */
  @container (height >= 3rem) and (width >= 3.75rem) {
    .time:not(.alone) {
      height: 1.75rem;
    }
    .time:not(.alone) > .range {
      display: inline;
      white-space: normal;
    }
    .time:not(.alone) > .range > span {
      display: inline-block;
      white-space: nowrap;
    }
  }
  @container (height >= 1.75rem) and (width >= 3.75rem) {
    .alone {
      height: 1.75rem;
    }
    .alone > .range {
      display: inline;
      white-space: normal;
    }
    .alone > .range > span {
      display: inline-block;
      white-space: nowrap;
    }
  }
</style>
