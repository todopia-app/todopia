<script lang="ts">
  import { t } from "../../lib/core/i18n";
  import type { Commands, Route } from "../../lib/commands";
  import type { LifeArea, LifePage } from "../../lib/life/pages";
  import { Dialog } from "../../lib/ui";
  import NavIcon from "./NavIcon.svelte";
  import { AREA_PLACES, AREAS_COLOUR, isAt, MORE_PLACES, THUMB_PLACES, type Place } from "./places";

  // A phone's menu: three places and the plus under the thumb, everything else one tap away.
  let { commands, at, onnear }: { commands: Commands; at: Route; onnear(page: LifePage): void } = $props();

  let moreOpen = $state(false);
  /** When the page is one of those under More, its button wears that page's icon. */
  const elsewhere = $derived(MORE_PLACES.find(({ page }) => isAt(at, page)));
  const area = $derived(at.name === "page" && at.page === "area" ? at.area : undefined);

  function go(page: Place["page"] | "area", of?: LifeArea) {
    moreOpen = false;
    if (page === "calendar") commands.run("nav.calendar");
    else commands.run("nav.page", { page, ...(of && { area: of }) });
  }
  function openSettings() {
    moreOpen = false;
    commands.run("nav.settings");
  }
  const near = (page: Place["page"]) => page !== "calendar" && onnear(page);
</script>

{#snippet thumb({ page, icon, label, colour }: Place)}
  <button type="button" class={{ on: isAt(at, page) }} aria-label={label} aria-current={isAt(at, page) ? "page" : undefined} style:--c={colour} onpointerdown={() => near(page)} onclick={() => go(page)}><i><NavIcon name={icon} /></i></button>
{/snippet}

<nav class="bar" aria-label={t("Pages")} data-testid="nav-bar">
  {@render thumb(THUMB_PLACES[0]!)}
  {@render thumb(THUMB_PLACES[1]!)}
  <button type="button" class="jot" disabled={!commands.canEdit} aria-label={commands.title("life.quickAdd")} onclick={() => commands.run("life.quickAdd")}>
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" aria-hidden="true"><path d="M5 12h14M12 5v14" /></svg>
  </button>
  {@render thumb(THUMB_PLACES[2]!)}
  <button type="button" class={{ on: elsewhere || area }} aria-label={t("More pages")} aria-haspopup="dialog" aria-expanded={moreOpen} style:--c={elsewhere?.colour ?? AREAS_COLOUR} onclick={() => (moreOpen = true)}>
    <i>
      {#if elsewhere}<NavIcon name={elsewhere.icon} />{:else if area}<NavIcon name="areas" />{:else}<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16" /></svg>{/if}
    </i>
  </button>
</nav>

{#if moreOpen}
  <Dialog title={t("Pages")} onclose={() => (moreOpen = false)}>
    <div class="more">
      {#each MORE_PLACES as { page, icon, label, colour } (page)}
        <button type="button" class="row" aria-current={isAt(at, page) ? "page" : undefined} style:--c={colour} onpointerdown={() => near(page)} onclick={() => go(page)}><i><NavIcon name={icon} /></i>{label}</button>
      {/each}
      <hr />
      {#each AREA_PLACES as { area: id, label, colour } (id)}
        <button type="button" class="row" aria-current={area === id ? "page" : undefined} style:--c={colour} onclick={() => go("area", id)}><i><em></em></i>{label}</button>
      {/each}
      <hr />
      <button type="button" class="row" style:--c="var(--nav-settings, var(--muted-foreground))" onclick={openSettings}><i><NavIcon name="settings" /></i>{t("Settings")}</button>
    </div>
  </Dialog>
{/if}

<style>
  .bar {
    flex: none;
    display: grid;
    grid-template-columns: repeat(5, 1fr);
    align-items: center;
    height: calc(3.625rem + env(safe-area-inset-bottom, 0px));
    padding: 0 var(--space-2) env(safe-area-inset-bottom, 0px);
    background: var(--nav-ground, var(--nav-bar, var(--background)));
    box-shadow: 0 -1px 0 color-mix(in oklch, var(--border) 70%, transparent);
  }
  button {
    display: grid;
    place-items: center;
    min-width: 0;
    height: 3.25rem;
    padding: 0;
    border: 0;
    background: none;
    color: inherit;
    font: inherit;
    touch-action: manipulation;
  }
  i {
    display: grid;
    place-items: center;
    width: 2.375rem;
    height: 2.375rem;
    border-radius: min(var(--radius-control), 0.75rem);
    color: var(--c);
    font-style: normal;
  }
  .on i {
    --cut: var(--c);
    color: var(--nav-lit-ink, #fff);
    background: var(--c);
    box-shadow: 0 4px 12px -4px color-mix(in oklch, var(--c) 65%, transparent);
  }
  .jot {
    justify-self: center;
    width: 2.875rem;
    height: 2.875rem;
    border-radius: 50%;
    color: var(--life-on-accent, var(--brand-foreground));
    background: var(--life-accent, var(--brand));
  }
  .jot:disabled {
    opacity: 0.42;
  }
  .more {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 2px var(--space-2);
  }
  .row {
    display: flex;
    align-items: center;
    gap: var(--space-1);
    min-height: 2.875rem;
    height: auto;
    border-radius: var(--radius-control);
    font-size: var(--text-14);
    font-weight: 500;
    line-height: 1.2;
    text-align: left;
    hyphens: auto;
  }
  .row[aria-current="page"] {
    background: color-mix(in oklch, var(--c) 13%, transparent);
    font-weight: 600;
  }
  hr {
    grid-column: 1 / -1;
    width: 100%;
    margin: var(--space-2) 0;
    border: 0;
    border-top: 1px solid var(--border);
  }
  em {
    width: 0.5rem;
    height: 0.5rem;
    border-radius: 50%;
    background: var(--c);
  }
</style>
