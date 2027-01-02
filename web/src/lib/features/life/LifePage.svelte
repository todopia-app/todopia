<script lang="ts">
  // First, so that the pages' own styles come after it and win.
  import "./ui/ui.css";
  import "./art/art.css";
  import "./today/today.css";
  import "./planner.css";
  import "./touch.css";
  import { tick, untrack, type Snippet } from "svelte";
  import type { Commands } from "../../commands";
  import { t } from "../../core/i18n";
  import type { LifeArea, LifePage } from "../../life/pages";
  import { providePlanner } from "../../life/planner.svelte";
  import { provideGo, provideRead, pageOfClick, type Go } from "./go";
  import { provideLook } from "./look.svelte";
  import { PAGES } from "./pages";
  import type { LifeSession } from "./session.svelte";
  import { provideWeather } from "./weather";

  // One life page in the place of the calendar. The page before stays until the next one's chunk is here.
  interface Props {
    session: LifeSession;
    commands: Commands;
    page: LifePage;
    area?: LifeArea;
    /** The theme on screen: its scene and whether it is dark. */
    theme: string;
    /** The page came by a click, not by the start: it takes the focus. */
    arrived: boolean;
    /** What stands in the page's place in the same dress: a goal's own page (ADR 0100), another feature's. */
    within?: Snippet;
    /** A book that is open for reading, over the page (ADR 0114). */
    book?: string;
  }
  let { session, commands, page, area, theme, arrived, within, book }: Props = $props();

  const planner = providePlanner(untrack(() => session.planner));
  const go: Go = provideGo((to, of) => {
    if (to === "calendar") commands.run("nav.calendar");
    else commands.run("nav.page", { page: to, ...(of && { area: of }) });
  });
  provideRead((id) => commands.run("nav.page", { page: "library", book: id }));
  /** Its record may still be on its way to this device. */
  const open = $derived(planner.s.books.find(({ id, file }) => id === book && file));
  const look = provideLook(() => theme);
  provideWeather(() => session.weather);

  type Shown = { page: LifePage; area: LifeArea | undefined; Page: Awaited<ReturnType<(typeof PAGES)["today"]["load"]>>["default"] };
  let shown = $state.raw<Shown | undefined>(untrack(() => ready(page, area)));
  let failed = $state(false);
  let root = $state<HTMLElement>();

  function ready(page: LifePage, area: LifeArea | undefined): Shown | undefined {
    const loaded = PAGES[page].loaded();
    return loaded && { page, area, Page: loaded.default };
  }
  async function show(page: LifePage, area: LifeArea | undefined, focus: boolean) {
    failed = false;
    try {
      await PAGES[page].load();
    } catch {
      failed = true;
      return;
    }
    if (page !== wanted.page || area !== wanted.area) return;
    shown = ready(page, area);
    if (!focus) return;
    await tick();
    root?.scrollTo(0, 0);
    const heading = root?.querySelector<HTMLElement>("h1");
    // A window that opened with the page (a new note from ⌘K) is being written in already.
    if (!heading || document.querySelector('[aria-modal="true"]')) return;
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
  }
  const wanted = $derived({ page, area });
  let isFirst = true;
  $effect(() => {
    const { page: next, area: of } = wanted;
    const focus = !isFirst || arrived;
    isFirst = false;
    untrack(() => void show(next, of, focus));
  });

  /** As the menu calls it: the words of Chill Planner say "Home" for Today. */
  const nameOf = ({ page, area }: { page: LifePage; area?: LifeArea }): string =>
    page === "area" ? planner.t.areas[area ?? "body"] : page === "today" ? t("Today") : planner.t.places[page];

  function follow(event: MouseEvent) {
    const to = pageOfClick(event);
    if (!to) return;
    event.preventDefault();
    go(to.page, to.area);
  }
</script>

<!-- The links inside are real; this only keeps a plain click in the app. -->
<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<main class="pp app" data-scheme={look.scheme} data-page={shown?.page} aria-label={shown && nameOf(shown)} bind:this={root} onclick={follow}>
  {#if within}
    <div class="page">{@render within()}</div>
  {:else if shown}
    {#key `${shown.page}/${shown.area}`}
      <div class="page"><shown.Page area={shown.area} /></div>
    {/key}
  {/if}
  {#if failed && !within}
    <p class="failed" role="alert">
      {nameOf({ page, area })}: <button type="button" onclick={() => void show(page, area, true)}>↻</button>
    </p>
  {/if}
</main>

<!-- Beside the page, not in it: the page's sheet dresses headings and sliders, and a book has its own. -->
{#if open}
  {#await import("./reader/Reader.svelte") then { default: Reader }}
    {#key open.id}<Reader id={open.id} onclose={() => go("library")} />{/key}
  {:catch}
    <p class="failed" role="alert">{t("This page could not load.")} <button type="button" onclick={() => location.reload()}>{t("Retry")}</button></p>
  {/await}
{/if}

<style>
  main:focus,
  main :global(h1:focus) {
    outline: none;
  }
  .failed {
    display: grid;
    place-items: center;
    min-height: 40vh;
    color: var(--mut);
  }
</style>
