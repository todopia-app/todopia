<script lang="ts">
  import { pieceOf, place, type Piece, type TimeAxis } from "../../model/time-axis";

  // The hour lines of a collapsed night (spec 2026-11-30 §3.2): one layer over the whole grid body
  // (the ribbon's `underlay`, under the columns, so the cards are above it), not a gradient per
  // column, whose fixed `100% / 24` cannot follow the axis. A line per hour placed by `place(h·60)`
  // (the body's `.night` rule, as a card's top), none inside a collapsed piece (the line at a
  // piece's start is the strip's top edge): at most 23. With the night open (owner 2026-11-30) all 24
  // on the linear day, those inside the night (`dim`, the range shown: a handle's preview included)
  // fainter, by `--night-hour-opacity`. Mounted only while a night is shown; off, the day columns
  // keep their gradient (`DayColumn`).
  let { axis, dim = [] }: { axis: TimeAxis; dim?: readonly Piece[] } = $props();

  const lines = $derived.by(() => {
    const out: { h: number; vis?: number; strips?: number; night: boolean }[] = [];
    for (let h = 0; h < 24; h++) {
      const m = h * 60;
      if (!axis.collapsed) {
        out.push({ h, night: dim.some((p) => m >= p.from && m < p.to) });
        continue;
      }
      if (pieceOf(axis, m) !== null) continue;
      const y = place(axis, m);
      out.push({ h, vis: y.vis, strips: y.strips, night: false });
    }
    return out;
  });
</script>

<div class="hour-lines" class:open={!axis.collapsed} data-hour-lines aria-hidden="true">
  {#each lines as l (l.h)}
    <div class="line" data-hour={l.h} data-night={l.night ? "" : undefined} style:--y-vis={l.vis} style:--y-strips={l.strips} style:--h={axis.collapsed ? undefined : l.h}></div>
  {/each}
</div>

<style>
  .hour-lines {
    position: absolute;
    inset: 0;
    pointer-events: none;
  }
  /* In the ribbon's `--grid-line` (UX polish 3), as the columns' gradient; placed by the body's `.night` contract
     (`--y-vis` / `--y-strips` are registered by `Card`; `--vis-min`, `--strips` inherited from the body). */
  .line {
    position: absolute;
    top: calc(var(--y-vis) / var(--vis-min) * (100% - var(--strips) * var(--night-strip)) + var(--y-strips) * var(--night-strip));
    right: 0;
    left: 0;
    height: 1px;
    background: var(--grid-line, var(--border));
  }
  /* The night open: the linear day, as the columns' gradient (a 24th each). */
  .open .line {
    top: calc(var(--h) / 24 * 100%);
  }
  .line[data-night] {
    opacity: var(--night-hour-opacity);
  }
</style>
