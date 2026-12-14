<script lang="ts">
  import type { Goal, GoalCheckin, Task } from "../../core/pb/todopia/sync/v1/entities_pb";
  import { isoOfEpochDay, wallClock } from "../../core/time";
  import { formatCompact, progress } from "../../model/goal-math";
  import { dayMonth, monthYear } from "./page";
  import { planMark, roadPoint, roadStops } from "./road";

  export type StepsMode = "stones" | "next-up" | "timeline";

  interface PlacedStep {
    task: Task;
    done: boolean;
    x: number;
    y: number;
    ridgeY: number;
    dateLabel: string;
    isFirstOpen?: boolean;
    isLastDone?: boolean;
  }

  // Panoramic left-to-right alpine traverse with interactive goal steps (Stones, Next up, Timeline):
  // faceted sunlit/shadowed peaks, dynamic sky/sun light, atmospheric valley mist, base-camp milestones,
  // and live task markers with hover tooltips, click-to-open, and bidirectional highlight with the Steps list.
  let {
    goal,
    value,
    from,
    plan,
    mascot,
    locale,
    doneSteps = [],
    openSteps = [],
    checkins = [],
    zone = "UTC",
    stepsMode = "stones",
    highlightedId,
    onhover,
    onopen,
  }: {
    goal: Goal;
    value: number;
    from?: number;
    plan?: number;
    mascot?: string;
    locale: string;
    /** Completed tasks linked to this goal, chronological oldest first. */
    doneSteps?: Task[];
    /** Open tasks linked to this goal, in Steps order. */
    openSteps?: Task[];
    /** Goal check-ins by date (used by Timeline mode to anchor done tasks to their altitude at completion). */
    checkins?: GoalCheckin[];
    zone?: string;
    stepsMode?: StepsMode;
    highlightedId?: string;
    onhover?: (id: string | undefined) => void;
    onopen?: (id: string) => void;
  } = $props();

  const uid = $props.id();
  const MAX_DONE_STONES = 18;
  const MAX_OPEN_STONES = 5;

  const TRAIL =
    "M 62 224 C 128 218, 174 190, 242 182 C 304 175, 344 186, 408 164 C 476 140, 524 114, 594 116 C 664 118, 712 88, 780 80 C 824 75, 854 72, 876 66";
  const FORE_MASS = `${TRAIL} L 948 126 L 1000 166 L 1000 236 L 0 236 L 0 228 Z`;
  const FORE_SHADE_MAIN = "M 876 66 L 892 114 L 916 154 L 944 236 L 1000 236 L 1000 166 L 948 126 Z";
  const FORE_SHADE_MID = "M 594 116 L 618 156 L 656 196 L 688 236 L 636 236 L 604 182 Z";
  const FORE_SHADE_LOW = "M 242 182 L 266 208 L 298 236 L 262 236 Z";
  const SNOW_LIT = "M 876 66 L 818 76 L 838 92 L 854 84 L 868 96 L 882 88 Z";
  const SNOW_SHADE = "M 876 66 L 882 88 L 896 96 L 912 88 L 932 112 L 914 96 Z";
  const FAR_RANGE =
    "M 0 236 L 0 184 L 98 136 L 172 164 L 288 104 L 386 152 L 502 84 L 618 138 L 742 64 L 840 122 L 938 82 L 1000 126 L 1000 236 Z";
  const MID_RANGE =
    "M 0 236 L 0 202 L 138 152 L 236 186 L 352 128 L 468 170 L 580 102 L 692 148 L 802 92 L 908 148 L 1000 120 L 1000 236 Z";
  const MID_SHADE =
    "M 352 128 L 380 170 L 424 236 L 468 170 Z M 580 102 L 616 154 L 664 236 L 692 148 Z M 802 92 L 842 148 L 884 236 L 908 148 Z";

  const STARS = [
    { x: 92, y: 34, r: 1.3 },
    { x: 186, y: 24, r: 1.1 },
    { x: 312, y: 42, r: 1.4 },
    { x: 438, y: 26, r: 1.0 },
    { x: 562, y: 36, r: 1.3 },
    { x: 676, y: 22, r: 1.2 },
    { x: 774, y: 38, r: 1.0 },
  ];

  let path = $state<SVGPathElement>();
  const length = $derived(path?.getTotalLength() ?? 0);
  const at = (f: number) => (path ? roadPoint(path, f) : { x: 62, y: 224 });

  const p = $derived(Math.min(1, Math.max(0, progress(goal, value))));
  const stops = $derived(roadStops(goal, value));
  const fromAt = $derived(from === undefined ? undefined : progress(goal, from));
  const planAt = $derived(planMark(goal, value, plan));
  const me = $derived(at(p));
  const start = $derived(at(0));
  const label = $derived(formatCompact(value, goal.prefix, locale));
  const deadline = $derived(goal.deadline === "" ? "" : monthYear(goal.deadline));

  const sun = $derived({
    x: 132 + 210 * p,
    y: 162 - 110 * Math.sin(p * 1.15),
  });

  const pillWidth = $derived(Math.max(36, 18 + label.length * 8.4));
  const pillDx = $derived.by(() => {
    const half = pillWidth / 2;
    if (me.x - half < 12) return 12 - (me.x - half);
    if (p > 0.9) return -28;
    if (me.x + half > 988) return 988 - (me.x + half);
    return 0;
  });

  function taskCompletedIso(t: Task): string {
    if (t.completedAt === undefined) return "";
    const ms = Number(t.completedAt.seconds) * 1000 + t.completedAt.nanos / 1e6;
    return isoOfEpochDay(wallClock(ms, zone).day);
  }

  function truncate(text: string, max: number): string {
    const clean = text.trim();
    return clean.length <= max ? clean : `${clean.slice(0, max - 1)}…`;
  }

  /** Nudge a fraction gently away from milestone tents so stones never disappear behind a tent. */
  function dodgeStops(f: number, stopFracs: number[], minF: number, maxF: number): number {
    let out = f;
    for (const sf of stopFracs) {
      const diff = out - sf;
      if (Math.abs(diff) < 0.024) {
        out = sf + (diff >= 0 ? 0.026 : -0.026);
      }
    }
    return Math.min(maxF, Math.max(minF, out));
  }

  /** Estimate the goal's metric value on `isoDate` from check-in history (for Timeline mode). */
  function valueOnDate(iso: string): number {
    if (iso === "" || checkins.length === 0) return value;
    let v = goal.startValue;
    for (const c of checkins) {
      if (c.date <= iso) v = c.value;
      else break;
    }
    return v;
  }

  const visibleDone = $derived(doneSteps.slice(-MAX_DONE_STONES));
  const extraDoneCount = $derived(Math.max(0, doneSteps.length - visibleDone.length));
  const visibleOpen = $derived(openSteps.slice(0, MAX_OPEN_STONES));

  const placedSteps = $derived.by((): PlacedStep[] => {
    if (!path) return [];
    const milestoneFracs = stops.filter((s) => !s.finish).map((s) => s.at);
    const out: PlacedStep[] = [];

    if (stepsMode === "timeline") {
      // Anchor each completed task to the metric altitude when it was finished; fan out same-altitude bursts down the slope.
      const buckets: { f: number; items: Task[] }[] = [];
      for (const t of visibleDone) {
        const iso = taskCompletedIso(t);
        const valThen = valueOnDate(iso);
        const rawF = Math.min(Math.max(0.035, p - 0.015), Math.max(0.035, progress(goal, valThen)));
        const bucket = buckets.find((b) => Math.abs(b.f - rawF) < 0.026);
        if (bucket) bucket.items.push(t);
        else buckets.push({ f: rawF, items: [t] });
      }
      for (const b of buckets) {
        const pt = at(b.f);
        b.items.forEach((t, idx) => {
          const iso = taskCompletedIso(t);
          // Fan cleanly down the mountain slope below the ridge line (never collides with trail or tents).
          const spreadX = b.items.length > 1 ? (idx - (b.items.length - 1) / 2) * 14 : 0;
          const y = Math.min(226, pt.y + 20 + (idx % 3) * 11);
          out.push({
            task: t,
            done: true,
            x: Math.min(930, Math.max(40, pt.x + spreadX)),
            y,
            ridgeY: pt.y,
            dateLabel: iso ? dayMonth(iso) : "",
            isLastDone: t.id === visibleDone[visibleDone.length - 1]?.id,
          });
        });
      }
    } else {
      // Stones & Next-up: evenly paced stepping stones along the climbed ridge (or base-camp cluster if at 0%).
      const n = visibleDone.length;
      if (n > 0) {
        if (p < 0.085) {
          visibleDone.forEach((t, i) => {
            const iso = taskCompletedIso(t);
            const pt = at(0.025 + i * 0.018);
            out.push({
              task: t,
              done: true,
              x: pt.x,
              y: pt.y,
              ridgeY: pt.y,
              dateLabel: iso ? dayMonth(iso) : "",
              isLastDone: i === n - 1,
            });
          });
        } else {
          const lo = 0.04;
          const hi = Math.max(lo + 0.02, p - 0.042);
          visibleDone.forEach((t, i) => {
            const rawF = lo + ((hi - lo) * (i + 1)) / (n + 1);
            const f = dodgeStops(rawF, milestoneFracs, lo, hi);
            const pt = at(f);
            const iso = taskCompletedIso(t);
            out.push({
              task: t,
              done: true,
              x: pt.x,
              y: pt.y,
              ridgeY: pt.y,
              dateLabel: iso ? dayMonth(iso) : "",
              isLastDone: i === n - 1,
            });
          });
        }
      }
    }

    // Open steps ahead of the mascot along the dashed unclimbed ridge.
    const m = visibleOpen.length;
    if (m > 0 && p < 0.94) {
      const lo = Math.min(0.92, p + 0.065);
      const span = Math.min(0.94 - lo, 0.08 + m * 0.075);
      const hi = Math.min(0.94, lo + span);
      visibleOpen.forEach((t, i) => {
        const rawF = m === 1 ? lo : lo + ((hi - lo) * i) / (m - 1);
        const f = dodgeStops(rawF, milestoneFracs, lo, 0.945);
        const pt = at(f);
        out.push({
          task: t,
          done: false,
          x: pt.x,
          y: pt.y,
          ridgeY: pt.y,
          dateLabel: "",
          isFirstOpen: i === 0,
        });
      });
    }

    return out;
  });

  // Active hovered/focused step (either hovered on the SVG or highlighted from the Steps card below).
  const activeStep = $derived(highlightedId === undefined ? undefined : placedSteps.find((s) => s.task.id === highlightedId));

  // In "next-up" mode, keep a subtle ambient signpost for the #1 open step (or latest done step if none open) when idle.
  const ambientStep = $derived.by((): PlacedStep | undefined => {
    if (stepsMode !== "next-up" || activeStep !== undefined) return undefined;
    return placedSteps.find((s) => s.isFirstOpen) ?? placedSteps.find((s) => s.isLastDone);
  });

  function calloutGeometry(step: PlacedStep, prefix: string) {
    const text = `${prefix}${truncate(step.task.title, 24)}${step.done && step.dateLabel ? ` · ${step.dateLabel}` : ""}`;
    const width = Math.max(68, Math.min(248, 22 + text.length * 6.8));
    const cx = Math.min(986 - width / 2, Math.max(14 + width / 2, step.x));
    const nearMascot = Math.hypot(step.x - me.x, step.y - me.y) < 62;
    const placeBelow = step.y < 52 || nearMascot;
    const cy = placeBelow ? Math.min(222, step.y + 26) : step.y - 26;
    return { text, width, cx, cy, placeBelow };
  }

  function stepKeydown(e: KeyboardEvent, id: string) {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onopen?.(id);
    }
  }
</script>

<svg
  class="ridge"
  viewBox="0 0 1000 264"
  role="img"
  aria-label="Alpine ridge climb to {formatCompact(goal.targetValue, goal.prefix, locale)}"
>
  <defs>
    <clipPath id="{uid}-frame">
      <rect x="0" y="4" width="1000" height="232" rx="12" />
    </clipPath>
    <linearGradient id="{uid}-sky" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" class="sky-top" />
      <stop offset="68%" class="sky-mid" />
      <stop offset="100%" class="sky-horizon" />
    </linearGradient>
    <radialGradient id="{uid}-sun-glow">
      <stop offset="0%" stop-color="var(--pop-amber-ink)" stop-opacity="0.34" />
      <stop offset="48%" stop-color="var(--pop-amber-ink)" stop-opacity="0.1" />
      <stop offset="100%" stop-color="var(--pop-amber-ink)" stop-opacity="0" />
    </radialGradient>
    <linearGradient id="{uid}-mist" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="var(--card)" stop-opacity="0" />
      <stop offset="100%" stop-color="var(--card)" stop-opacity="0.55" />
    </linearGradient>
  </defs>

  <g clip-path="url(#{uid}-frame)">
    <rect x="0" y="4" width="1000" height="232" fill="url(#{uid}-sky)" />

    <g class="stars" opacity={Math.max(0.08, 0.55 * (1 - p * 0.75))}>
      {#each STARS as st, i (i)}
        <circle cx={st.x} cy={st.y} r={st.r} />
      {/each}
    </g>

    <g class="clouds" opacity={0.18 + 0.14 * p}>
      <path d="M 390 62 H 458 A 9 9 0 0 0 448 48 A 14 14 0 0 0 422 45 A 10 10 0 0 0 402 52 A 7 7 0 0 0 390 62 Z" />
      <path d="M 654 44 H 710 A 7 7 0 0 0 702 34 A 11 11 0 0 0 680 32 A 8 8 0 0 0 654 44 Z" />
    </g>

    <circle cx={sun.x} cy={sun.y} r="108" fill="url(#{uid}-sun-glow)" />
    <circle class="sun-ring" cx={sun.x} cy={sun.y} r="28" />
    <circle class="sun" cx={sun.x} cy={sun.y} r="20" />

    <path class="far" d={FAR_RANGE} />
    <path class="mid" d={MID_RANGE} />
    <path class="mid-shade" d={MID_SHADE} />
    <rect x="0" y="132" width="1000" height="104" fill="url(#{uid}-mist)" />

    <path class="fore" d={FORE_MASS} />
    <path class="fore-shade" d={FORE_SHADE_MAIN} />
    <path class="fore-shade" d={FORE_SHADE_MID} />
    <path class="fore-shade" d={FORE_SHADE_LOW} />

    <path class="snow-lit" d={SNOW_LIT} />
    <path class="snow-shade" d={SNOW_SHADE} />

    <g class="pines">
      <path d="M 22 236 L 28 214 L 34 236 Z" />
      <path d="M 35 236 L 40 220 L 45 236 Z" />
      <path d="M 94 236 L 99 221 L 104 236 Z" />
      <path d="M 106 236 L 110 225 L 114 236 Z" />
      <path d="M 956 236 L 962 216 L 968 236 Z" />
      <path d="M 970 236 L 975 222 L 980 236 Z" />
    </g>
  </g>

  <line class="ground" x1="12" y1="236" x2="988" y2="236" />

  <!-- Trail -->
  <path class="bed" d={TRAIL} />
  <path class="rest" d={TRAIL} />
  <path class="done-glow" d={TRAIL} stroke-dasharray="{length * p} {length}" />
  <path class="done" d={TRAIL} bind:this={path} stroke-dasharray="{length * p} {length}" />

  <!-- Start camp + quiet steps summary when steps exist -->
  <g class="start">
    <circle cx={start.x} cy={start.y} r="5" />
    <text class="cap anchor-start" x={start.x} y="254">
      {monthYear(goal.startDate)}{extraDoneCount > 0 ? ` · +${extraDoneCount} earlier steps` : doneSteps.length > 0 ? ` · ${doneSteps.length} ${doneSteps.length === 1 ? "step" : "steps"} done` : ""}
    </text>
  </g>

  <!-- Plan pace beacon -->
  {#if planAt !== undefined && plan !== undefined}
    {@const q = at(planAt)}
    {@const nearStart = q.x < 120}
    <g class="plan" data-plan>
      <line class="plan-stem" x1={q.x} y1={q.y - 8} x2={q.x} y2={q.y - 24} />
      <circle cx={q.x} cy={q.y} r="7" />
      <text class="cap halo" class:anchor-start={nearStart} x={nearStart ? q.x - 4 : q.x} y={q.y - 30}>
        plan: {formatCompact(plan, goal.prefix, locale)}
      </text>
    </g>
  {/if}

  <!-- Milestones as alpine camps & summit flag -->
  {#each stops as s (s.value)}
    {@const q = at(s.at)}
    <g
      class="stop"
      class:passed={s.passed}
      class:pop={fromAt !== undefined && s.passed && s.at > fromAt}
      data-stop={s.value}
      data-passed={s.passed || undefined}
    >
      {#if s.finish}
        <g transform="translate({q.x} {q.y})">
          <line class="pole" x1="0" y1="0" x2="0" y2="-40" />
          <path class="flag" d="M 1 -40 L 26 -33 L 1 -25 Z" />
          <circle class="foot" r="5" />
        </g>
        <text class="value summit-val halo anchor-start" x={q.x + 32} y={q.y - 28}>
          {formatCompact(s.value, goal.prefix, locale)}
        </text>
        {#if deadline}
          <text class="cap summit-cap halo anchor-start" x={q.x + 32} y={q.y - 13}>{deadline}</text>
        {/if}
      {:else}
        <g class="camp" transform="translate({q.x} {q.y})">
          <path class="tent-lit" d="M -10 2 L 0 -13 L 0 2 Z" />
          <path class="tent-shade" d="M 0 -13 L 10 2 L 0 2 Z" />
          <path class="tent-outline" d="M -10 2 L 0 -13 L 10 2 Z" />
          <path class="door" d="M -2.5 2 L 0 -4.5 L 2.5 2" />
        </g>
        {#if Math.hypot(q.x - me.x, q.y - me.y) > 42}
          <text class="value small halo" x={q.x} y={q.y + 22}>{formatCompact(s.value, goal.prefix, locale)}</text>
        {/if}
      {/if}
    </g>
  {/each}

  <!-- Interactive task markers on the ridge / slope -->
  {#if placedSteps.length > 0}
    <g class="steps-layer" aria-label="Goal steps on the mountain">
      {#each placedSteps as st (st.task.id)}
        {@const active = highlightedId === st.task.id}
        {#if stepsMode === "timeline" && st.done}
          <line class="slope-tether" class:active x1={st.x} y1={st.ridgeY + 3} x2={st.x} y2={st.y - 4} />
        {/if}
        <g
          class="step-marker"
          class:is-done={st.done}
          class:is-open={!st.done}
          class:timeline-lantern={stepsMode === "timeline" && st.done}
          class:active
          data-step-marker={st.task.id}
          transform="translate({st.x} {st.y})"
          role="button"
          tabindex="0"
          aria-label="{st.done ? 'Completed step' : 'Next step'}: {st.task.title}"
          onmouseenter={() => onhover?.(st.task.id)}
          onmouseleave={() => onhover?.(undefined)}
          onfocus={() => onhover?.(st.task.id)}
          onblur={() => onhover?.(undefined)}
          onclick={() => onopen?.(st.task.id)}
          onkeydown={(e) => stepKeydown(e, st.task.id)}
        >
          <!-- Generous invisible hit area for effortless hover & click -->
          <circle class="hit" r="11" />
          {#if active}
            <circle class="step-halo" r="9.5" />
          {/if}
          {#if stepsMode === "timeline" && st.done}
            <!-- Warm glowing alpine cairn lantern on the slope -->
            <circle class="lantern-glow" r="7.5" />
            <circle class="lantern-core" r="3.8" />
          {:else if st.done}
            <!-- Luminous stepping stone embedded in the climbed trail -->
            <circle class="stone-done" r={active ? 5 : 3.8} />
          {:else}
            <!-- Hollow foothold ahead on the unclimbed ridge -->
            <rect
              class="stone-open"
              x={active ? -4.5 : -3.5}
              y={active ? -4.5 : -3.5}
              width={active ? 9 : 7}
              height={active ? 9 : 7}
              rx="1.5"
              transform="rotate(45)"
            />
          {/if}
        </g>
      {/each}
    </g>
  {/if}

  <!-- Climber (mascot or dot) + value pill -->
  <g class="me" transform="translate({me.x} {me.y})" data-marker data-value={value} data-progress={p}>
    <ellipse class="shadow" cx="0" cy="2" rx="13" ry="3.5" />
    <g class="bob">
      {#if mascot}
        <image data-mascot="icon" href={mascot} x="-18" y="-36" width="36" height="36" />
      {:else}
        <circle data-mascot="dot" cy="-10" r="9" />
      {/if}
      <g class="pill" transform="translate({pillDx} -50)">
        <rect x={-pillWidth / 2} y="-12" width={pillWidth} height="22" rx="11" />
        <text y="3">{label}</text>
      </g>
    </g>
  </g>

  <!-- Ambient signpost (Next up mode only, when not hovering another step) -->
  {#if ambientStep}
    {@const g = calloutGeometry(ambientStep, ambientStep.done ? "✓ " : "Next: ")}
    <g class="callout ambient" pointer-events="none">
      <line class="callout-stem" x1={ambientStep.x} y1={ambientStep.y + (g.placeBelow ? 6 : -6)} x2={ambientStep.x} y2={g.cy + (g.placeBelow ? -12 : 12)} />
      <rect x={g.cx - g.width / 2} y={g.cy - 12} width={g.width} height="23" rx="7" />
      <text x={g.cx} y={g.cy + 3.5}>{g.text}</text>
    </g>
  {/if}

  <!-- Active hover/focus tooltip (all modes) -->
  {#if activeStep}
    {@const g = calloutGeometry(activeStep, activeStep.done ? "✓ " : "○ ")}
    <g class="callout active" pointer-events="none">
      <line class="callout-stem" x1={activeStep.x} y1={activeStep.y + (g.placeBelow ? 7 : -7)} x2={activeStep.x} y2={g.cy + (g.placeBelow ? -13 : 13)} />
      <rect x={g.cx - g.width / 2} y={g.cy - 13} width={g.width} height="25" rx="7" />
      <text x={g.cx} y={g.cy + 3.5}>{g.text}</text>
    </g>
  {/if}
</svg>

<style>
  .ridge {
    display: block;
    width: 100%;
    height: auto;
    overflow: visible;
    font-variant-numeric: tabular-nums;
  }

  .sky-top {
    stop-color: light-dark(
      color-mix(in oklab, var(--goal-ink) 6%, var(--muted)),
      color-mix(in oklab, var(--background) 78%, var(--card))
    );
  }
  .sky-mid {
    stop-color: light-dark(
      color-mix(in oklab, var(--pop-amber-surface) 38%, var(--card)),
      color-mix(in oklab, var(--card) 92%, var(--background))
    );
  }
  .sky-horizon {
    stop-color: light-dark(
      color-mix(in oklab, var(--pop-amber-surface) 60%, var(--card)),
      color-mix(in oklab, var(--pop-amber-ink) 12%, var(--card))
    );
  }

  .stars circle {
    fill: light-dark(transparent, var(--foreground));
  }
  .clouds path {
    fill: light-dark(var(--card), var(--foreground));
  }

  .sun-ring {
    fill: color-mix(in oklab, var(--pop-amber-ink) 22%, transparent);
  }
  .sun {
    fill: light-dark(
      color-mix(in oklab, var(--pop-amber-ink) 65%, var(--pop-amber-surface)),
      color-mix(in oklab, var(--pop-amber-ink) 80%, var(--foreground))
    );
  }

  .far {
    fill: light-dark(
      color-mix(in oklab, var(--foreground) 8%, var(--card)),
      color-mix(in oklab, var(--foreground) 7%, var(--card))
    );
  }
  .mid {
    fill: light-dark(
      color-mix(in oklab, var(--foreground) 14%, var(--card)),
      color-mix(in oklab, var(--foreground) 12%, var(--card))
    );
  }
  .mid-shade {
    fill: light-dark(
      color-mix(in oklab, var(--foreground) 20%, var(--card)),
      color-mix(in oklab, var(--background) 52%, var(--card))
    );
  }
  .fore {
    fill: light-dark(
      color-mix(in oklab, var(--goal-ink) 14%, var(--muted)),
      color-mix(in oklab, var(--goal-ink) 14%, var(--muted))
    );
  }
  .fore-shade {
    fill: light-dark(
      color-mix(in oklab, var(--foreground) 14%, var(--muted)),
      color-mix(in oklab, var(--background) 62%, var(--muted))
    );
    opacity: 0.72;
  }

  .snow-lit {
    fill: light-dark(
      color-mix(in oklab, white 92%, var(--card)),
      color-mix(in oklab, var(--foreground) 86%, var(--card))
    );
  }
  .snow-shade {
    fill: light-dark(
      color-mix(in oklab, var(--border) 55%, white),
      color-mix(in oklab, var(--foreground) 58%, var(--card))
    );
  }

  .pines path {
    fill: light-dark(
      color-mix(in oklab, var(--foreground) 26%, var(--muted)),
      color-mix(in oklab, var(--background) 70%, var(--muted))
    );
  }

  .ground {
    stroke: var(--border);
    stroke-width: 1;
  }

  .bed {
    fill: none;
    stroke: color-mix(in oklab, var(--card) 55%, transparent);
    stroke-width: 9;
    stroke-linecap: round;
  }
  .rest {
    fill: none;
    stroke: color-mix(in oklab, var(--foreground) 28%, transparent);
    stroke-width: 2.5;
    stroke-dasharray: 4 7;
    stroke-linecap: round;
  }
  .done-glow {
    fill: none;
    stroke: var(--goal-ink);
    stroke-width: 13;
    stroke-linecap: round;
    opacity: 0.22;
  }
  path.done {
    fill: none;
    stroke: var(--goal-ink);
    stroke-width: 5.5;
    stroke-linecap: round;
  }

  .start circle {
    fill: var(--goal-ink);
    stroke: var(--card);
    stroke-width: 2;
  }

  text {
    fill: var(--foreground);
    text-anchor: middle;
  }
  .anchor-start {
    text-anchor: start;
  }
  .halo {
    paint-order: stroke;
    stroke: var(--card);
    stroke-width: 4px;
    stroke-linejoin: round;
  }
  .value {
    font-size: 15px;
    font-weight: 600;
  }
  .summit-val {
    font-size: 15px;
  }
  .small {
    font-size: 13px;
  }
  .cap {
    font-size: 12px;
    fill: var(--muted-foreground);
  }
  .summit-cap {
    font-size: 12px;
  }

  /* Two-tone faceted camp tents */
  .tent-lit {
    fill: var(--card);
  }
  .tent-shade {
    fill: var(--muted);
  }
  .tent-outline {
    fill: none;
    stroke: var(--foreground);
    stroke-width: 1.75;
    stroke-linejoin: round;
  }
  .door {
    fill: none;
    stroke: var(--foreground);
    stroke-width: 1.4;
    stroke-linecap: round;
  }
  .passed .tent-lit {
    fill: var(--goal-ink);
  }
  .passed .tent-shade {
    fill: color-mix(in oklab, var(--goal-ink) 78%, var(--background));
  }
  .passed .tent-outline {
    stroke: var(--goal-ink);
  }
  .passed .door {
    stroke: var(--card);
  }

  .pole {
    stroke: var(--foreground);
    stroke-width: 2.25;
    stroke-linecap: round;
  }
  .flag {
    fill: var(--card);
    stroke: var(--foreground);
    stroke-width: 1.8;
    stroke-linejoin: round;
  }
  .passed .flag {
    fill: var(--goal-ink);
    stroke: var(--goal-ink);
  }
  .foot {
    fill: var(--card);
    stroke: var(--foreground);
    stroke-width: 2;
  }
  .passed .foot {
    fill: var(--goal-ink);
    stroke: var(--card);
  }

  .plan-stem {
    stroke: var(--muted-foreground);
    stroke-width: 1.25;
    stroke-dasharray: 3 3;
    opacity: 0.65;
  }
  .plan circle {
    fill: var(--card);
    stroke: var(--muted-foreground);
    stroke-width: 2;
    stroke-dasharray: 3 2.5;
  }

  /* Interactive step markers */
  .step-marker {
    cursor: var(--cursor-hand, pointer);
    outline: none;
  }
  .hit {
    fill: transparent;
    stroke: none;
  }
  .step-halo {
    fill: var(--goal-ink);
    opacity: 0.28;
  }
  .stone-done {
    fill: var(--card);
    stroke: var(--goal-ink);
    stroke-width: 2;
  }
  .step-marker.active .stone-done {
    fill: var(--foreground);
    stroke: var(--goal-ink);
    stroke-width: 2.5;
  }
  .stone-open {
    fill: var(--card);
    stroke: var(--muted-foreground);
    stroke-width: 1.75;
  }
  .step-marker.active .stone-open {
    stroke: var(--goal-ink);
    stroke-width: 2.25;
  }

  /* Timeline mode slope cairn lanterns */
  .slope-tether {
    stroke: color-mix(in oklab, var(--goal-ink) 38%, transparent);
    stroke-width: 1;
    stroke-dasharray: 2 3;
  }
  .slope-tether.active {
    stroke: var(--goal-ink);
    stroke-width: 1.5;
    stroke-dasharray: none;
  }
  .lantern-glow {
    fill: var(--goal-ink);
    opacity: 0.22;
  }
  .lantern-core {
    fill: var(--goal-ink);
    stroke: var(--card);
    stroke-width: 1.5;
  }
  .step-marker.active .lantern-core {
    fill: var(--foreground);
    stroke: var(--goal-ink);
    stroke-width: 2;
  }

  /* Floating SVG callouts (ambient Next-up & active hover tooltip) */
  .callout-stem {
    stroke: var(--border);
    stroke-width: 1.25;
  }
  .callout rect {
    fill: var(--popover);
    stroke: var(--border);
    stroke-width: 1;
    filter: drop-shadow(0 3px 8px oklch(0 0 0 / 0.22));
  }
  .callout text {
    fill: var(--popover-foreground);
    font-size: 12px;
    font-weight: 500;
  }
  .callout.ambient rect {
    fill: color-mix(in oklab, var(--card) 92%, var(--foreground) 4%);
  }
  .callout.active rect {
    stroke: var(--goal-ink);
  }

  .shadow {
    fill: oklch(0 0 0 / 0.24);
  }
  [data-mascot="icon"] {
    filter: drop-shadow(0 3px 6px oklch(0 0 0 / 0.25));
  }
  [data-mascot="dot"] {
    fill: var(--goal-ink);
    stroke: var(--card);
    stroke-width: 3;
  }
  .bob {
    animation: bob 2.6s ease-in-out infinite;
  }
  @keyframes bob {
    50% {
      transform: translateY(-3px);
    }
  }
  .pop {
    animation: pop 0.6s var(--ease-out);
    transform-box: fill-box;
    transform-origin: center;
  }
  @keyframes pop {
    40% {
      transform: scale(1.4);
    }
  }

  .pill rect {
    fill: var(--primary);
  }
  .pill text {
    fill: var(--primary-foreground);
    font-size: 13px;
    font-weight: 650;
  }

  @media (prefers-reduced-motion: reduce) {
    .pop,
    .bob {
      animation: none;
    }
  }
</style>
