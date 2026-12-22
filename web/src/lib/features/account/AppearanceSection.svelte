<script module lang="ts">
  let previewsPromise: Promise<typeof import("./AppearancePreviews.svelte")> | undefined;
  const loadPreviews = () =>
    (previewsPromise ??= import("./AppearancePreviews.svelte").catch((e: unknown) => {
      previewsPromise = undefined;
      throw e;
    }));
  loadPreviews().catch(() => {});

  // Each theme's mascot as a picture (`scripts/theme-stills.mjs`), asked for as this chunk loads: there when the tiles are.
  const files = import.meta.glob<string>("../../widgets/theme-stills/*.webp", { query: "?no-inline", import: "default", eager: true });
  const pictures = Object.fromEntries(Object.entries(files).map(([path, url]) => [path.slice(path.lastIndexOf("/") + 1, -5), url]));
  for (const url of Object.values(pictures)) new Image().src = url;
</script>

<script lang="ts">
  import type { Snippet } from "svelte";
  import type { Commands } from "../../commands";
  import { preferences, type CursorSizeChoice, type MascotLightingChoice, type SidebarCoversChoice } from "../../model/settings";
  import type { SyncEngine } from "../../sync";
  import { Segmented, type ThemeChoice } from "../../ui";
  import { themeIconId } from "../../ui/themes/catalog";
  import type { AppIconStyle } from "../../ui/theme-icon";
  import ThemePicker from "../../widgets/ThemePicker.svelte";
  import AppIconPicker from "./AppIconPicker.svelte";
  import Group from "./Group.svelte";
  import Row from "./Row.svelte";
  import Switch from "./Switch.svelte";

  // The Appearance section of the settings screen (themes spec): landing-style circular theme swatches,
  // app icon cards (Minimal & Realistic on Light/Dark, plus Standard on custom themes), the 2-column mascot
  // showcase handed in by `app`, the cursor (Off / Small / Medium / Big) and covers (Photo / Thumbnail),
  // each with an integrated live preview from the preloaded `AppearancePreviews` chunk.
  let {
    commands,
    engine,
    userId,
    choice,
    systemDark,
    onpreview,
    mascotPreview,
  }: {
    commands: Commands;
    engine: SyncEngine;
    userId: string | undefined;
    choice: ThemeChoice;
    systemDark: boolean;
    onpreview: (id: string | null) => void;
    mascotPreview?: Snippet<[{ on: boolean; sounds: boolean; lighting: MascotLightingChoice; iconStyle: AppIconStyle }]>;
  } = $props();

  const loaded = $derived(userId !== undefined && engine.settingsOf(userId) !== undefined);
  const size = $derived(preferences(engine, userId).cursorSize);
  const SIZES: { value: CursorSizeChoice; label: string }[] = [
    { value: "off", label: "Off" },
    { value: "small", label: "Small" },
    { value: "medium", label: "Medium" },
    { value: "big", label: "Big" },
  ];
  const appIcon = $derived(preferences(engine, userId).appIcon);
  const ICONS: { value: AppIconStyle; label: string }[] = [
    { value: "plastic", label: "Minimal" },
    { value: "realistic", label: "Realistic" },
    { value: "standard", label: "Standard" },
  ];
  // On Light and Dark themes, Minimal (`plastic-default`) and Standard (`standard`) are the exact same
  // green icon, so only show Standard when a theme with its own icon is selected.
  const iconTheme = $derived(choice.theme || choice.light || "light");
  const hasThemeIcon = $derived(themeIconId(iconTheme) !== "default");
  const visibleIcons = $derived(hasThemeIcon ? ICONS : ICONS.filter((o) => o.value !== "standard"));
  const shownAppIcon = $derived<AppIconStyle>(!hasThemeIcon && appIcon === "standard" ? "plastic" : appIcon);
  const covers = $derived(preferences(engine, userId).sidebarCovers);
  const mascot = $derived(preferences(engine, userId).mascot);
  const mascotSounds = $derived(preferences(engine, userId).mascotSounds);
  const lighting = $derived(preferences(engine, userId).mascotLighting);
  const LIGHTINGS: { value: MascotLightingChoice; label: string }[] = [
    { value: "classic", label: "Classic" },
    { value: "soft", label: "Soft" },
  ];
  const COVERS: { value: SidebarCoversChoice; label: string }[] = [
    { value: "photo", label: "Photo" },
    { value: "thumbnail", label: "Thumbnail" },
  ];

  // The theme tiles' mascots come alive while Mascot is on, from their own lazy chunk; their pictures until then.
  let themes = $state<HTMLElement>();
  $effect(() => {
    if (!loaded || !mascot || !themes) return;
    const el = themes;
    let undress: (() => void) | undefined;
    let gone = false;
    import("../../widgets/theme-mascots").then(
      (m) => {
        if (!gone) undress = m.dressTiles(el);
      },
      (e: unknown) => console.error("theme mascots: chunk failed to load", e), // the pictures stay
    );
    return () => {
      gone = true;
      undress?.();
    };
  });
</script>

{#snippet figure(id: string)}
  {#if pictures[id]}
    <img class="still" src={pictures[id]} alt="" draggable="false" onerror={(e) => ((e.currentTarget as HTMLElement).hidden = true)} />
  {/if}
{/snippet}

<div class="groups">
  <Group label="Theme">
    <div class="themes" bind:this={themes}><ThemePicker {commands} {choice} {systemDark} {onpreview} layout="swatches" {figure} /></div>
  </Group>
  <Group label="Icon" disabled={!loaded}>
    <div class="with-preview">
      <Row label="App icon" hint={choice.theme ? "Tab and home screen icon." : "Tab icon follows your theme; home screen uses the light one."} />
      <AppIconPicker
        value={shownAppIcon}
        {choice}
        options={visibleIcons.map((o) => ({ ...o, title: commands.title("settings.appIcon", { style: o.value }) }))}
        onselect={(v) => commands.run("settings.appIcon", { style: v })}
      />
    </div>
  </Group>
  <Group label="Mascot" disabled={!loaded}>
    <div class="mascot-layout" class:has-preview={Boolean(mascotPreview)}>
      {#if mascotPreview}
        <div class="mascot-stage">
          {@render mascotPreview({ on: mascot, sounds: mascotSounds, lighting, iconStyle: appIcon })}
        </div>
      {/if}
      <div class="mascot-rows">
        <Row label="Mascot" hint="3D mascot in place of the logo. Hold to play." as="label">
          {#snippet children({ hintId })}
            <Switch checked={mascot} describedby={hintId} onchange={(v) => commands.run("settings.mascot", { on: v })} />
          {/snippet}
        </Row>
        <!-- `display: contents`: one card, yet its controls disabled while the mascot is off. -->
        <fieldset class="contents" disabled={!mascot}>
          <Row label="Mascot sounds" hint="Playful sounds and big-mode music." as="label">
            {#snippet children({ hintId })}
              <Switch checked={mascotSounds} describedby={hintId} onchange={(v) => commands.run("settings.mascotSounds", { on: v })} />
            {/snippet}
          </Row>
          <Row label="Mascot lighting">
            <Segmented
              label="Mascot lighting"
              value={lighting}
              options={LIGHTINGS.map((o) => ({ ...o, title: commands.title("settings.mascotLighting", { lighting: o.value }) }))}
              onselect={(v) => commands.run("settings.mascotLighting", { lighting: v })}
            />
          </Row>
        </fieldset>
      </div>
    </div>
  </Group>
  <Group label="Pointer" disabled={!loaded}>
    <div class="with-preview">
      <Row label="Cursor" hint="Theme pointer size, or Off for the system cursor.">
        <Segmented
          label="Cursor"
          value={size}
          options={SIZES.map((o) => ({ ...o, title: commands.title("settings.cursorSize", { size: o.value }) }))}
          onselect={(v) => commands.run("settings.cursorSize", { size: v })}
        />
      </Row>
      {#await loadPreviews() then { default: Previews }}
        <Previews kind="cursor" {size} {choice} {systemDark} />
      {/await}
    </div>
  </Group>
  <Group label="Covers" disabled={!loaded}>
    <div class="with-preview">
      <Row label="Show covers as" hint="How covers appear in the sidebar and on the calendar.">
        <Segmented
          label="Show covers as"
          value={covers}
          options={COVERS.map((o) => ({ ...o, title: commands.title("settings.sidebarCovers", { covers: o.value }) }))}
          onselect={(v) => commands.run("settings.sidebarCovers", { covers: v })}
        />
      </Row>
      {#await loadPreviews() then { default: Previews }}
        <Previews kind="covers" {covers} />
      {/await}
    </div>
  </Group>
</div>

<style>
  /* A theme's tile is its mascot and nothing else, no disc and no ring (owner 2026-12-22); the chosen one is told by the
     tile's fill and its name. A picture that did not load leaves the dot. */
  .themes :global(.tile .swatch) {
    width: 3.5rem;
    height: 3.5rem;
  }
  .themes :global(.tile[data-theme-tile] .swatch:has(img:not([hidden]), .theme-actor.is-ready)) {
    background: none;
    box-shadow: none;
  }
  /* The picture and the live mascot's canvas (`theme-mascots.ts`) in one place, larger than the swatch: a hop, a scarf or a
     bow is not cut. The pictures are taken at this size (`scripts/theme-stills.mjs`). */
  .still {
    position: absolute;
    inset: -1.125rem;
    width: 5.75rem;
    height: 5.75rem;
    max-width: none;
    pointer-events: none;
  }
  :global(.swatch:has(.theme-actor.is-ready)) .still {
    visibility: hidden;
  }
  .contents {
    display: contents;
  }
  .groups {
    display: flex;
    flex-direction: column;
    gap: var(--space-5);
  }
  .with-preview {
    display: flex;
    flex-direction: column;
  }
  .mascot-layout {
    display: flex;
    flex-direction: column;
  }
  .mascot-layout.has-preview {
    display: grid;
    grid-template-columns: 126px minmax(0, 1fr);
    gap: var(--space-4);
    align-items: stretch;
  }
  .mascot-stage {
    padding: var(--space-3) 0;
    display: flex;
  }
  .mascot-rows {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  @media (max-width: 560px) {
    .mascot-layout.has-preview {
      grid-template-columns: 1fr;
      gap: 0;
    }
    .mascot-stage {
      padding-bottom: 0;
    }
  }
</style>
