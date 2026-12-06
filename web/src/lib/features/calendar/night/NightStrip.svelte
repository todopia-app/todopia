<script lang="ts">
  import { NIGHT_HOLD_MS, nightPieces, place, sameAxis, type TimeAxis } from "../../../model/time-axis";

  // The night across the grid ("Hide the night", spec 2026-11-30 §2), in the ribbon's `underlay` (under the columns, so
  // the cards are above it, after `HourLines`, so it is above the lines): collapsed, one strip per piece (at most two
  // for the whole body, never one per column), `--night-strip` tall at the axis's place (the body's `.night` contract,
  // as a card's top); open, every hidden piece at its real height under a faint wash that fades in. Visual only
  // (`aria-hidden`): the gutter's label is the control and names the counts; a click on a strip is the gesture
  // controller's (it opens the night). `axis` is the axis the ribbon SHOWS; `start` / `end` the range, a handle's live
  // preview included (the open wash follows it). `hold`: the piece a drag's pointer rests on while the hold that opens
  // the night counts (the gesture controller's `nightHold`, owner 2026-11-30): that strip is marked (`data-holding`) and
  // a fill grows across the days on screen (`days` columns from the grid's visible left edge) over `NIGHT_HOLD_MS`.
  // The open's and the collapse's motion (owner 2026-11-30, spec §2): the axis switches at once, anchored, as before.
  // Just opened from collapsed (the same pieces), one mask per piece in the ground's colour, above the day columns
  // (`z-index` in the grid's stacking context, under its overlay: the ghost stays above), folds away towards the
  // piece's foot (`transform: scaleY`, ~200 ms ease-out), so the night appears to unfold under it; it goes when its
  // animation ends. Just collapsed from open, the strip settles in from its top edge (`data-folding`, which stays until
  // the next axis change: it plays once). Compositor-only, as wide as the days on screen (sticky at the grid's visible
  // left edge: the layer spans the ribbon's whole canvas). Never on a first mount or a range change; under reduced
  // motion neither animation is declared and the mask is not drawn.
  let { axis, start, end, hold, days = 1 }: { axis: TimeAxis; start: number; end: number; hold?: number; days?: number } = $props();

  const strips = $derived(axis.collapsed ? axis.pieces.map((p, i) => ({ i, ...place(axis, p.from) })) : []);
  let shown: TimeAxis | undefined;
  let folding = $state(false);
  let unfolding = $state(false);
  $effect.pre(() => {
    const a = axis;
    const same = shown !== undefined && shown.collapsed !== a.collapsed && sameAxis({ pieces: shown.pieces, collapsed: a.collapsed }, a);
    folding = same && a.collapsed;
    unfolding = same && !a.collapsed;
    shown = a;
  });
  const washes = $derived(axis.pieces.length > 0 && !axis.collapsed ? nightPieces(start, end) : []);
</script>

<div class="night-layer" aria-hidden="true">
  {#each strips as s (s.i)}
    <div
      class="strip"
      data-night-strip
      data-piece={s.i}
      data-holding={hold === s.i ? "" : undefined}
      data-folding={folding ? "" : undefined}
      style:--y-vis={s.vis}
      style:--y-strips={s.strips}
    >
      {#if hold === s.i}<div class="hold-fill" data-night-hold-fill style:--hold-ms="{NIGHT_HOLD_MS}ms" style:--hold-days={days}></div>{/if}
    </div>
  {/each}
  {#each washes as w, i (i)}
    <div class="wash" data-night-wash data-piece={i} style:--from={w.from} style:--to={w.to}></div>
    {#if unfolding}
      <div class="piece" style:--from={w.from} style:--to={w.to}>
        <div class="unfold" data-night-unfold style:--days={days} onanimationend={() => (unfolding = false)}></div>
      </div>
    {/if}
  {/each}
</div>

<style>
  .night-layer {
    position: absolute;
    inset: 0;
    pointer-events: none;
  }
  /* A quiet hatched band (the theme's `--night-strip-*`). Its top edge is drawn here: `HourLines` leaves out the line at
     a piece's start and keeps the one at its end, which is the strip's bottom edge. */
  .strip {
    position: absolute;
    top: calc(var(--y-vis) / var(--vis-min) * (100% - var(--strips) * var(--night-strip)) + var(--y-strips) * var(--night-strip));
    right: 0;
    left: 0;
    height: var(--night-strip);
    box-sizing: border-box;
    border-top: 1px solid var(--grid-line, var(--border));
    /* The hatch as a fixed 17 px tile (four stripes 6 px apart on its diagonal, so it repeats seamlessly): drawn once
       and repeated, it does not depend on the band's size or place, so a zoom or new columns repaint nothing of it (a
       gradient across the whole band was re-rasterized on every zoom frame: spec 2026-11-30 §10). */
    background:
      repeating-linear-gradient(135deg, var(--night-strip-line) 0 1px, transparent 1px 25%) 0 0 / 17px 17px,
      var(--night-strip-bg);
  }
  /* The hold (owner 2026-11-30): a drag resting on the strip marks it, and a fill grows left → right across the days on
     screen over `--hold-ms` (`NIGHT_HOLD_MS`); when it is full the night opens. Sticky at the grid's visible left edge
     (the strip spans the ribbon's whole canvas) and one transform animation, so the compositor alone draws its frames.
     Leaving the strip removes it at once. Under reduced motion it stands full and still: a static highlight. */
  .strip[data-holding] {
    box-shadow: inset 0 0 0 1px var(--night-hold-line);
  }
  .hold-fill {
    position: sticky;
    left: var(--gutter-w, 0px);
    width: calc(var(--hold-days) * var(--col-w, 100%));
    height: 100%;
    background: var(--night-hold-fill);
    transform-origin: left center;
  }
  @media (prefers-reduced-motion: no-preference) {
    .hold-fill {
      animation: night-hold var(--hold-ms) linear both;
    }
  }
  @keyframes night-hold {
    from {
      transform: scaleX(0);
    }
  }
  /* Just collapsed: the strip settles in from its top edge (~200 ms), a transform only. */
  @media (prefers-reduced-motion: no-preference) {
    .strip[data-folding] {
      transform-origin: top;
      animation: night-fold 200ms var(--ease-out);
    }
  }
  @keyframes night-fold {
    from {
      transform: scaleY(0);
    }
  }
  /* Open: the piece at its real height (the identity layout, in % of the day). */
  .wash,
  .piece {
    position: absolute;
    top: calc(var(--from) / 1440 * 100%);
    right: 0;
    left: 0;
    height: calc((var(--to) - var(--from)) / 1440 * 100%);
    background: var(--night-wash);
  }
  /* Spec §2: the opened night's wash fades in; nothing moves under reduced motion. */
  @media (prefers-reduced-motion: no-preference) {
    .wash {
      animation: night-fade 120ms var(--ease-out) both;
    }
  }
  /* Just opened: the mask over the piece, above the day columns, folding away towards its foot. */
  .piece {
    z-index: 1;
    background: none;
  }
  .unfold {
    position: sticky;
    left: var(--gutter-w, 0px);
    display: none;
    width: calc(var(--days) * var(--col-w, 100%));
    height: 100%;
    background: var(--background);
    transform-origin: bottom;
  }
  @media (prefers-reduced-motion: no-preference) {
    .unfold {
      display: block;
      animation: night-unfold 200ms var(--ease-out) both;
    }
  }
  @keyframes night-unfold {
    to {
      transform: scaleY(0);
    }
  }
  @keyframes night-fade {
    from {
      opacity: 0;
    }
  }
</style>
