<script lang="ts">
  import { t } from "../../lib/core/i18n";
  import type { Commands, Route } from "../../lib/commands";
  import type { LifeArea, LifePage } from "../../lib/life/pages";
  import { pagePath } from "../../lib/life/pages";
  import NavIcon from "./NavIcon.svelte";
  import { AREA_PLACES, AREAS_COLOUR, isAt, PLACES, type Place } from "./places";

  // The side menu (ADR 0097): the calendar and the pages beside it. Settings hides it on every device; its width is this
  // device's. A page is prepared as soon as a pointer or the focus reaches its place.
  interface Props {
    commands: Commands;
    /** The place on screen, under the settings if they are open. */
    at: Route;
    wide: boolean;
    /** The settings lie over the place. */
    inSettings: boolean;
    /** The gear, for what hangs on it (the theme's window over a page). */
    foot?: HTMLElement | null;
    onwide(wide: boolean): void;
    onnear(page: LifePage): void;
  }
  let { commands, at, wide, inSettings, foot = $bindable(null), onwide, onnear }: Props = $props();

  const settings = $derived(inSettings ? t("Back to planner") : t("Settings"));

  let areasOpen = $state(false);
  const area = $derived(at.name === "page" && at.page === "area" ? at.area : undefined);

  function toggleAreas() {
    areasOpen = !wide || !areasOpen;
    if (!wide) onwide(true);
  }
  /** The places are links, so that one can be opened in a tab of its own; a plain click stays in the app. */
  function go(event: MouseEvent, page: LifePage | "calendar", of?: LifeArea) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    event.preventDefault();
    if (page === "calendar") commands.run("nav.calendar");
    else commands.run("nav.page", { page, ...(of && { area: of }) });
  }
  const near = (page: Place["page"]) => page !== "calendar" && onnear(page);
</script>

{#snippet link({ page, icon, label, colour }: Place)}
  {@const on = isAt(at, page)}
  <a
    href={page === "calendar" ? "/app/calendar" : pagePath(page)}
    class={["place", { on }]}
    title={wide ? undefined : label}
    aria-label={label}
    aria-current={on ? "page" : undefined}
    style:--c={colour}
    onclick={(event) => go(event, page)}
    onpointerenter={() => near(page)}
    onfocus={() => near(page)}
  >
    <i><NavIcon name={icon} /></i><span>{label}</span>
  </a>
{/snippet}

<nav class={["rail", { wide }]} aria-label={t("Pages")} data-testid="nav-rail">
  <button type="button" class="fold" aria-label={wide ? t("Fold the menu") : t("Unfold the menu")} aria-expanded={wide} onclick={() => onwide(!wide)}>
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 17 5-5-5-5M13 17l5-5-5-5" /></svg>
  </button>
  <button type="button" class="jot" disabled={!commands.canEdit} title={wide ? undefined : commands.title("life.quickAdd")} aria-label={commands.title("life.quickAdd")} onclick={() => commands.run("life.quickAdd")}>
    <i><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" aria-hidden="true"><path d="M5 12h14M12 5v14" /></svg></i><span>{commands.title("life.quickAdd")}</span>
  </button>
  <div class="places">
    {#each PLACES as place (place.page)}{@render link(place)}{/each}
    <button type="button" class={["place", "areas-head", { on: area !== undefined && !(wide && areasOpen) }]} title={wide ? undefined : t("Life areas")} aria-label={t("Life areas")} aria-expanded={wide && areasOpen} style:--c={AREAS_COLOUR} onclick={toggleAreas}>
      <i><NavIcon name="areas" /></i><span>{t("Life areas")}</span>
      <svg class="chevron" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
    </button>
    {#if wide && areasOpen}
      {#each AREA_PLACES as { area: id, label, colour } (id)}
        <a href={pagePath("area", id)} class={["place", "sub", { on: area === id }]} aria-current={area === id ? "page" : undefined} style:--c={colour} onclick={(event) => go(event, "area", id)} onpointerenter={() => onnear("area")}>
          <i><em></em></i><span>{label}</span>
        </a>
      {/each}
    {/if}
  </div>
  <div class="foot" bind:this={foot}>
    <button type="button" class={["place", { on: inSettings }]} title={wide ? undefined : settings} aria-label={settings} style:--c="var(--nav-settings, var(--muted-foreground))" onclick={() => commands.run(inSettings ? "nav.home" : "nav.settings")}>
      <i><NavIcon name="settings" /></i><span>{t("Settings")}</span>
    </button>
  </div>
</nav>

<style>
  .rail {
    flex: none;
    display: flex;
    flex-direction: column;
    gap: 2px;
    width: 3.5rem;
    margin: var(--space-2) 0 var(--space-2) var(--space-2);
    padding: var(--space-2) 0.375rem;
    border-radius: var(--nav-radius, min(var(--radius-card), 1.125rem));
    background: var(--nav-ground, color-mix(in oklch, var(--card) 72%, transparent));
    transition: width 260ms cubic-bezier(0.22, 1, 0.36, 1);
    overflow: hidden auto;
    scrollbar-width: none;
    user-select: none;
  }
  .rail.wide {
    width: 13rem;
  }
  button,
  a {
    font: inherit;
    color: inherit;
    text-decoration: none;
    border: 0;
    background: none;
    cursor: var(--cursor-hand);
  }
  .place,
  .jot {
    flex: none;
    display: flex;
    align-items: center;
    gap: 0.625rem;
    width: 100%;
    height: 2.5rem;
    padding: 0 0.3125rem;
    border-radius: var(--radius-control);
    font-size: var(--text-13);
    font-weight: 500;
    text-align: left;
  }
  .place span,
  .jot span {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    opacity: 0;
    transition: opacity 160ms;
  }
  .wide :is(.place, .jot) span {
    opacity: 1;
  }
  i {
    position: relative;
    flex: none;
    display: grid;
    place-items: center;
    width: 2.125rem;
    height: 2.125rem;
    border-radius: min(var(--radius-control), 0.7rem);
    color: var(--c);
    font-style: normal;
    transition: background 200ms, color 200ms;
  }
  @media (hover: hover) and (pointer: fine) {
    .place:hover {
      background: color-mix(in oklch, var(--c) 11%, transparent);
    }
    .fold:hover {
      color: var(--foreground);
    }
  }
  .place.on {
    font-weight: 600;
  }
  .wide .place.on {
    background: color-mix(in oklch, var(--c) 13%, transparent);
  }
  .place.on:not(.sub) i {
    --cut: var(--c);
    color: var(--nav-lit-ink, #fff);
    background: var(--c);
    box-shadow: 0 4px 12px -4px color-mix(in oklch, var(--c) 65%, transparent);
  }
  .fold {
    flex: none;
    display: grid;
    place-items: center;
    align-self: center;
    width: 2.125rem;
    height: 2rem;
    padding: 0;
    color: var(--muted-foreground);
  }
  .fold svg {
    transition: rotate 260ms cubic-bezier(0.22, 1, 0.36, 1);
  }
  .wide .fold {
    align-self: flex-end;
  }
  .wide .fold svg {
    rotate: 180deg;
  }
  .jot {
    margin-bottom: var(--space-2);
  }
  .jot i {
    border-radius: 50%;
    color: var(--life-on-accent, var(--brand-foreground));
    background: var(--life-accent, var(--brand));
    transition: scale 200ms cubic-bezier(0.34, 1.56, 0.64, 1);
  }
  .jot:hover:enabled i {
    scale: 1.07;
  }
  .jot:disabled {
    opacity: 0.42;
    cursor: var(--cursor-arrow);
  }
  .places {
    flex: 1 0 auto;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .areas-head {
    margin-top: var(--space-2);
  }
  .chevron {
    flex: none;
    margin-left: auto;
    opacity: 0;
    color: var(--muted-foreground);
    transition: rotate 200ms;
  }
  .wide .chevron {
    opacity: 1;
  }
  .areas-head[aria-expanded="true"] .chevron {
    rotate: 180deg;
  }
  .sub {
    height: 2rem;
  }
  em {
    width: 0.5rem;
    height: 0.5rem;
    border-radius: 50%;
    background: var(--c);
  }
  .foot {
    margin-top: var(--space-2);
  }
  /* The window's own buttons lie over the menu in the installed app (ADR 0079). */
  @media (display-mode: window-controls-overlay) {
    .rail {
      margin-top: max(var(--space-2), env(titlebar-area-height, 0px));
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .rail,
    .rail * {
      transition: none;
    }
  }
</style>
