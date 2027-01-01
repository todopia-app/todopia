<script lang="ts">
  import { flushSync, onDestroy, tick } from "svelte";
  import { t as tr } from "../lib/core/i18n";
  import type { Commands } from "../lib/commands";
  import type { Goal } from "../lib/core/pb/todopia/sync/v1/entities_pb";
  import { liveGoal } from "../lib/model/goal";
  import { PINNED_GOALS_MAX } from "../lib/model/settings";
  import type { SyncEngine } from "../lib/sync";
  import { CommandMenu, DragGhost, createDrag, type DropZones } from "../lib/widgets";
  // Not in the widgets' index: that would put it in the shell.
  import GoalPill from "../lib/widgets/GoalPill.svelte";

  // The goals in the top bar (goals spec §6.6, ADR 0090): up to three pills beside the motto. A goal dragged from the
  // sidebar lands here (`zones`), its pill already standing where it would stay; a pill drags along the bar to another
  // place and out of it to go. Every change is one `goal.pin` or `goal.unpin`. A lazy chunk (`pinned-goals-chunk.ts`).
  let {
    engine,
    commands,
    goals,
    dragged,
    zones,
    bar,
    settle,
  }: {
    engine: SyncEngine;
    commands: Commands;
    /** The pinned goals, live, in their order. */
    goals: Goal[];
    /** The goal a drag carries in the sidebar, for as long as it does: the bar shows the place for it. */
    dragged: string | undefined;
    zones: DropZones<{ id: string }>;
    /** The top bar: all of it takes a goal, and a pill dragged past it is let go. */
    bar: HTMLElement | undefined;
    /** Measures the middle of the bar now (the calendar's toolbar centres it, else with the next frame's sizes). */
    settle: () => void;
  } = $props();

  /** How far past the bar (px) a pill is let go: an unsteady hand along the bar unpins nothing. */
  const OUT = 24;
  const still = window.matchMedia("(prefers-reduced-motion: reduce)");

  let row = $state<HTMLElement>();
  let lastX: number | undefined;
  /** An element's left edge where the layout has it, without the slide it may be in (below). */
  const leftOf = (el: HTMLElement) => el.getBoundingClientRect().left - new DOMMatrix(getComputedStyle(el).transform).m41;
  /**
   * The place among the other pills for the pointer at `x`: past the middles before it. `shown`, the place on show, holds
   * while the pointer rests: the pills still slide apart then, and the goal lands where the bar shows it.
   */
  function placeAt(id: string, x: number, shown: number | undefined): number {
    if (shown !== undefined && x === lastX) return shown;
    lastX = x;
    return [...(row?.querySelectorAll<HTMLElement>("[data-pinned]") ?? [])].filter((el) => el.dataset.pinned !== id && leftOf(el) + el.offsetWidth / 2 < x).length;
  }

  // From the sidebar: over the bar the goal's pill stands in its place; a full bar leaves the row in the hand, and the
  // drop's command says why.
  let over = $state<number>();
  const fits = (id: string) => goals.length < PINNED_GOALS_MAX || goals.some((g) => g.id === id);
  $effect(() =>
    zones.register({
      element: () => bar,
      get ghost() {
        return dragged !== undefined && !fits(dragged) ? "source" : "zone";
      },
      accepts: () => true,
      over({ id }, x) {
        over = fits(id) ? placeAt(id, x, over) : undefined;
        return { allowed: over !== undefined };
      },
      leave: () => (over = undefined),
      drop({ id }, x) {
        const at = placeAt(id, x, over);
        over = undefined;
        commands.run("goal.pin", { id, at });
      },
    }),
  );

  // A pill's own drag: the bar is its ground, a place along it or out of it.
  let own = $state<number>();
  const drag = createDrag<{ id: string }, { kind: "place"; at: number } | { kind: "out" }>({
    scroller: () => bar,
    resolve: ({ id }, y, _copy, x) => {
      own = y < -OUT || y > (bar?.clientHeight ?? 0) + OUT ? undefined : placeAt(id, x, own);
      return { target: own === undefined ? { kind: "out" } : { kind: "place", at: own }, indicator: { kind: "none" } };
    },
    drop: ({ id }, t) => void (t.kind === "out" ? commands.run("goal.unpin", { id }) : commands.run("goal.pin", { id, at: t.at })),
  });
  onDestroy(drag.dispose);
  $effect(() => {
    if (!drag.active) own = undefined;
  });

  /** The goal in the hand while the bar has a place for it to show, and the pills as a drop now would leave them. */
  const held = $derived(drag.active?.id ?? (over === undefined ? undefined : dragged));
  const shown = $derived.by(() => {
    const g = liveGoal(engine, held);
    if (g === undefined) return goals;
    const next = goals.filter((o) => o.id !== held);
    const at = drag.active ? own : over;
    if (at !== undefined) next.splice(at, 0, g);
    return next;
  });
  const invites = $derived(dragged !== undefined && over === undefined && goals.length < PINNED_GOALS_MAX && !goals.some((g) => g.id === dragged));

  let menu = $state<{ id: string; at: { x: number; y: number } }>();

  // What stands in the middle of the bar (the motto, the pills, the place) slides to where a change puts it, and what is
  // new fades in. By hand, not Svelte's `animate:` and `transition:`: their runtime would land in the shell's chunk.
  const middle = (left: (el: HTMLElement) => number) => new Map([...(bar?.querySelectorAll<HTMLElement>(".motto, [data-pinned], .place") ?? [])].filter((el) => el.offsetWidth > 0).map((el) => [el, left(el)]));
  $effect.pre(() => {
    void shown;
    void invites;
    if (still.matches) return;
    const before = middle((el) => el.getBoundingClientRect().left);
    void tick().then(() => {
      settle();
      flushSync();
      for (const [el, left] of middle(leftOf)) {
        const was = before.get(el);
        if (was === undefined) el.animate([{ opacity: 0, offset: 0 }], { duration: 160, easing: "ease-out" });
        else if (Math.abs(was - left) >= 1) el.animate({ transform: [`translateX(${was - left}px)`, "none"] }, { duration: 160, easing: "ease-out" });
      }
    });
  });
</script>

{#if shown.length > 0 || invites || drag.active}
  <div class="pinned" class:many={shown.length > 1} bind:this={row} role="group" aria-label={tr("Pinned goals")}>
    {#each shown as g (g.id)}
      <!-- The menu's and the drag's surface; its button is the control. -->
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <span
        class="pin"
        class:held={g.id === held}
        data-pinned={g.id}
        use:drag.source={{ item: { id: g.id }, enabled: commands.canEdit }}
        oncontextmenu={(e) => {
          e.preventDefault();
          menu = { id: g.id, at: { x: e.clientX, y: e.clientY } };
        }}
      >
        <GoalPill {engine} {commands} goalId={g.id} />
      </span>
    {/each}
    {#if invites}<span class="place">{tr("Pin here")}</span>{/if}
  </div>
{/if}

{#if menu}
  <CommandMenu
    {commands}
    at={menu.at}
    entries={[
      { id: "goal.editDialog", args: { id: menu.id } },
      { id: "goal.unpin", args: { id: menu.id }, label: tr("Unpin from top bar") },
    ]}
    onclose={() => (menu = undefined)}
  />
{/if}

<DragGhost {drag}>
  <div class="ghost" inert>
    {#if own === undefined}<span class="let-go">{tr("Unpin")}</span>{:else}<GoalPill {engine} {commands} goalId={drag.active?.id} />{/if}
  </div>
</DragGhost>

<style>
  /* Never narrower than its goals: short of room the motto gives way. */
  div.pinned {
    display: flex;
    flex: none;
    align-items: center;
    gap: var(--space-1);
  }
  /* Beside the motto, not at the cell's start. */
  .pinned:not(:first-child) {
    margin-inline-start: var(--space-2);
  }
  .pin,
  .place {
    display: inline-flex;
    flex: none;
    white-space: nowrap;
  }
  /* Where it lands: the pill itself, on a soft ground, no edge. */
  .held,
  .place {
    border-radius: var(--radius-control);
    background: var(--accent);
  }
  .held :global(.pill) {
    opacity: 0.55;
  }
  .place {
    align-items: center;
    box-sizing: border-box;
    height: 1.75rem;
    padding: 0 0.625rem;
    color: var(--muted-foreground);
    font-size: var(--text-12);
  }
  .ghost {
    display: flex;
    justify-content: center;
  }
  .let-go {
    height: 1.75rem;
    font-size: var(--text-13);
    font-weight: 500;
    line-height: 1.75rem;
  }
  /* Two or three on a small window: each shows where it stands, not its target. */
  @media (max-width: 1100px) {
    .many :global(.pill .of) {
      display: none;
    }
  }
</style>
