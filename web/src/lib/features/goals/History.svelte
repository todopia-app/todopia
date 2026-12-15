<script lang="ts">
  import type { Commands } from "../../commands";
  import type { Goal, GoalCheckin } from "../../core/pb/todopia/sync/v1/entities_pb";
  import { epochDayOfIso } from "../../core/time";
  import { formatCompact, formatFull, type GoalNumbers } from "../../model/goal-math";
  import { Menu } from "../../ui";
  import LogPopover from "./LogPopover.svelte";
  import { dayMonth, signed } from "./page";

  // The history (goals spec §6.2): a small chart — the user's line with a soft fill, the plan's dashed line (a
  // deadline), the forecast's dotted line, a "today" rule — and the last four check-ins with their deltas, newest
  // first. A click on one offers Edit (a value popover: `goal.editCheckin`) and Delete (`goal.deleteCheckin`: the
  // whole day, undoable, R10).
  let {
    goal,
    rows,
    numbers,
    today,
    locale,
    commands,
  }: {
    goal: Goal;
    /** The check-ins as read (one per date), by date. */
    rows: GoalCheckin[];
    numbers: GoalNumbers;
    today: string;
    locale: string;
    commands: Commands;
  } = $props();

  const uid = $props.id();

  const W = 560;
  const early = $derived(rows.length < 2);
  const H = $derived(early ? 112 : 176);
  const PAD = { l: 44, r: 10, t: 14, b: 20 };
  /** A forecast further out than this many times the history so far is cut at the chart's edge. */
  const FORECAST_REACH = 2;

  const day = (iso: string) => epochDayOfIso(iso) ?? 0;

  const chart = $derived.by(() => {
    const startDay = day(goal.startDate);
    const todayDay = day(today);
    const pts = [{ d: startDay, v: goal.startValue }, ...rows.map((r) => ({ d: day(r.date), v: r.value }))];
    const last = pts[pts.length - 1]!;
    const deadline = goal.deadline === "" ? undefined : day(goal.deadline);
    const forecast = typeof numbers.forecast === "string" ? day(numbers.forecast) : undefined;
    const reach = todayDay + Math.max(30, (todayDay - startDay) * FORECAST_REACH);
    const x1 = Math.max(todayDay, last.d, deadline ?? todayDay, forecast === undefined ? todayDay : Math.min(forecast, reach), startDay + 1);
    const values = [goal.startValue, goal.targetValue, ...pts.map((p) => p.v)];
    const lo = Math.min(...values);
    const hi = Math.max(...values);
    const X = (d: number) => PAD.l + ((W - PAD.l - PAD.r) * (d - startDay)) / (x1 - startDay);
    const Y = (v: number) => PAD.t + (H - PAD.t - PAD.b) * (1 - (v - lo) / (hi - lo || 1));
    const line = pts.map((p, i) => `${i ? "L" : "M"} ${X(p.d).toFixed(1)} ${Y(p.v).toFixed(1)}`).join(" ");
    const base = goal.targetValue >= goal.startValue ? lo : hi;
    const years: { x: number; label: string }[] = [];
    for (let y = Number(goal.startDate.slice(0, 4)) + 1; y <= Number(goal.startDate.slice(0, 4)) + 100; y++) {
      const d = day(`${y}-01-01`);
      if (d > x1) break;
      years.push({ x: X(d), label: String(y) });
    }
    return {
      line,
      area: `${line} L ${X(last.d).toFixed(1)} ${Y(base).toFixed(1)} L ${X(startDay).toFixed(1)} ${Y(base).toFixed(1)} Z`,
      plan: deadline === undefined ? undefined : { x1: X(startDay), y1: Y(goal.startValue), x2: X(deadline), y2: Y(goal.targetValue) },
      ahead: forecast === undefined ? undefined : { x1: X(last.d), y1: Y(last.v), x2: X(forecast), y2: Y(goal.targetValue) },
      today: X(todayDay),
      dot: { x: X(last.d), y: Y(last.v) },
      ticks: [lo, (lo + hi) / 2, hi].map((v) => ({ y: Y(v), label: formatCompact(v, goal.prefix, locale) })),
      years,
    };
  });

  // The last four check-ins, newest first, each with its change from the one before (the first from the start).
  const recent = $derived(
    rows
      .map((r, i) => ({ row: r, delta: r.value - (i === 0 ? goal.startValue : rows[i - 1]!.value) }))
      .slice(-4)
      .reverse(),
  );

  let menu = $state<{ row: GoalCheckin; anchor: HTMLElement }>();
  let editing = $state<{ row: GoalCheckin; anchor: HTMLElement }>();

  function onselect(id: string) {
    const m = menu;
    if (m === undefined) return;
    if (id === "delete") commands.run("goal.deleteCheckin", { id: m.row.id });
    else editing = m;
  }

  // The popover closes once the edit ran (also after the step's lazy chunk lands): a refused one keeps the typed value.
  function saveEdit(value: number) {
    const e = editing;
    if (e === undefined) return;
    const done = () => editing === e && (editing = undefined);
    const ran = commands.run("goal.editCheckin", { id: e.row.id, value });
    if (ran === "ran") done();
    else if (ran instanceof Promise) void ran.then((o) => o.ok && done());
  }
  // "today" stands beside its rule, inward; near the right edge it turns to the left.
  const lateToday = $derived(chart.today > W - PAD.r - 40);
</script>

<section class="panel" aria-labelledby="goal-history">
  <div class="title"><h2 id="goal-history">History</h2><span>{rows.length === 1 ? "1 check-in" : `${rows.length} check-ins`}</span></div>
  <svg class="chart" viewBox="0 0 {W} {H}" aria-hidden="true">
    <defs>
      <clipPath id="{uid}-clip"><rect x={PAD.l} y="0" width={W - PAD.l - PAD.r} height={H} /></clipPath>
      <linearGradient id="{uid}-fill" x1="0" y1="0" x2="0" y2="1">
        <stop class="fill-top" offset="0" />
        <stop class="fill-bottom" offset="1" />
      </linearGradient>
    </defs>
    {#each chart.ticks as t, i (i)}
      <line class="grid" x1={PAD.l} x2={W - PAD.r} y1={t.y} y2={t.y} />
      <text class="axis" x={PAD.l - 6} y={t.y + 4} text-anchor="end">{t.label}</text>
    {/each}
    {#each chart.years as y (y.label)}
      <text class="axis" x={y.x} y={H - 4} text-anchor="middle">{y.label}</text>
    {/each}
    <g clip-path="url(#{uid}-clip)">
      {#if chart.plan}<line class="plan" {...chart.plan} />{/if}
      {#if chart.ahead}<line class="ahead" {...chart.ahead} />{/if}
      <path class="area" d={chart.area} fill="url(#{uid}-fill)" />
      <path class="line" d={chart.line} />
    </g>
    <line class="today" x1={chart.today} x2={chart.today} y1={PAD.t} y2={H - PAD.b} />
    <!-- Beside its rule, inward: centred on it, it ran into the value axis's top label when today is the start. -->
    <text class="axis today-label" x={chart.today + (lateToday ? -4 : 4)} y={PAD.t - 4} text-anchor={lateToday ? "end" : "start"}>today</text>
    <circle class="dot" cx={chart.dot.x} cy={chart.dot.y} r="4.5" />
  </svg>
  {#if early}
    <p class="early-note">Log another check-in to trace your curve.</p>
  {/if}

  {#if recent.length > 0}
    <ul class="log" aria-label="Last check-ins">
      {#each recent as { row, delta } (row.id)}
        {@const full = formatFull(row.value, goal.prefix, locale)}
        <li>
          <button
            type="button"
            aria-label="Check-in {dayMonth(row.date)}: {full}"
            aria-haspopup="menu"
            onclick={(e) => (menu = { row, anchor: e.currentTarget })}
          >
            <span class="date">{dayMonth(row.date)}</span>
            <span><b>{full}</b> <span class="delta">{signed(delta, goal.prefix, locale)}</span></span>
          </button>
        </li>
      {/each}
    </ul>
  {/if}
</section>

{#if menu}
  <Menu
    anchor={menu.anchor}
    items={[
      { id: "edit", label: "Edit" },
      { id: "delete", label: "Delete", danger: true },
    ]}
    {onselect}
    onclose={() => (menu = undefined)}
  />
{/if}

{#if editing}
  <LogPopover
    anchor={editing.anchor}
    name="Edit check-in"
    label="{dayMonth(editing.row.date)} — value"
    initial={editing.row.value}
    prefix={goal.prefix}
    {locale}
    onsave={saveEdit}
    onclose={() => (editing = undefined)}
  />
{/if}

<style>
  .panel {
    min-width: 0;
  }
  .title {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    margin: 0 0 0.625rem;
  }
  h2 {
    margin: 0;
    font-size: var(--text-13);
    font-weight: 600;
    letter-spacing: -0.01em;
  }
  .title span {
    color: color-mix(in oklch, var(--muted-foreground) 75%, transparent);
    font-size: var(--text-12);
    font-weight: 400;
  }
  .early-note {
    margin: 0.25rem 0 0;
    color: color-mix(in oklch, var(--muted-foreground) 68%, transparent);
    font-size: var(--text-12);
  }
  .chart {
    display: block;
    width: 100%;
    height: auto;
  }
  .axis {
    fill: var(--muted-foreground);
    font-size: 11px;
  }
  .grid {
    stroke: color-mix(in oklch, var(--border) 42%, transparent);
  }
  .plan {
    stroke: var(--muted-foreground);
    stroke-width: 1.5;
    stroke-dasharray: 5 5;
  }
  .ahead {
    stroke: var(--goal-ink);
    stroke-width: 2;
    stroke-dasharray: 1 5;
    stroke-linecap: round;
  }
  .fill-top {
    stop-color: var(--goal-ink);
    stop-opacity: 0.25;
  }
  .fill-bottom {
    stop-color: var(--goal-ink);
    stop-opacity: 0;
  }
  .line {
    fill: none;
    stroke: var(--goal-ink);
    stroke-width: 2.5;
    stroke-linejoin: round;
    stroke-linecap: round;
  }
  .today {
    stroke: var(--foreground);
    opacity: 0.35;
  }
  .today-label {
    fill: var(--foreground);
  }
  .dot {
    fill: var(--goal-ink);
    stroke: var(--card);
    stroke-width: 2;
  }
  .log {
    margin: var(--space-3) 0 0;
    padding: var(--space-2) 0 0;
    border-top: 1px solid color-mix(in oklch, var(--border) 45%, transparent);
    list-style: none;
  }
  .log button {
    display: flex;
    justify-content: space-between;
    width: 100%;
    padding: 0.25rem var(--space-2);
    border: 0;
    border-radius: var(--radius-control);
    background: none;
    color: var(--muted-foreground);
    font: inherit;
    font-size: var(--text-12);
    font-variant-numeric: tabular-nums;
    cursor: var(--cursor-hand);
  }
  @media (hover: hover) and (pointer: fine) {
    .log button:hover {
      background: var(--accent);
    }
  }
  .log b {
    color: var(--foreground);
    font-weight: 550;
  }
  .delta {
    color: var(--goal-ink);
  }
</style>
