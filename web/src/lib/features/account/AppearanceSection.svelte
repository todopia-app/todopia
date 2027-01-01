<script module lang="ts">
  import { site } from "../../core/site";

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
  // The mascot is todopia's: another site's tiles are discs in the themes' own colours (ADR 0111).
  const hasMascot = !site.mark;
  if (hasMascot) for (const url of Object.values(pictures)) new Image().src = url;
</script>

<script lang="ts">
  import type { Snippet } from "svelte";
  import type { Commands } from "../../commands";
  import { t, tc } from "../../core/i18n";
  import { preferences, type CursorSizeChoice, type MascotLightingChoice } from "../../model/settings";
  import type { SyncEngine } from "../../sync";
  import { Segmented, type ThemeChoice } from "../../ui";
  import { themeIconId } from "../../ui/themes/catalog";
  import type { AppIconStyle } from "../../ui/theme-icon";
  import ThemePicker from "../../widgets/ThemePicker.svelte";
  import AppIconPicker from "./AppIconPicker.svelte";
  import Group from "./Group.svelte";
  import LanguageRow from "./LanguageRow.svelte";
  import Row from "./Row.svelte";
  import Switch from "./Switch.svelte";

  // The Appearance section of the settings screen (themes spec): landing-style circular theme swatches,
  // app icon cards (Minimal & Realistic on Light/Dark, plus Standard on custom themes), the 2-column mascot
  // showcase handed in by `app`, the cursor (Off / Small / Medium / Big)
  // with a live preview from the preloaded `AppearancePreviews` chunk.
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
    { value: "off", label: t("Off") },
    { value: "small", label: t("Small") },
    { value: "medium", label: tc("size", "Medium") },
    { value: "big", label: t("Big") },
  ];
  const appIcon = $derived(preferences(engine, userId).appIcon);
  const ICONS: { value: AppIconStyle; label: string }[] = [
    { value: "plastic", label: t("Minimal") },
    { value: "realistic", label: t("Realistic") },
    { value: "standard", label: t("Standard") },
  ];
  // On Light and Dark themes, Minimal (`plastic-default`) and Standard (`standard`) are the exact same
  // green icon, so only show Standard when a theme with its own icon is selected.
  const iconTheme = $derived(choice.theme || choice.light || "light");
  const hasThemeIcon = $derived(themeIconId(iconTheme) !== "default");
  const visibleIcons = $derived(hasThemeIcon ? ICONS : ICONS.filter((o) => o.value !== "standard"));
  const shownAppIcon = $derived<AppIconStyle>(!hasThemeIcon && appIcon === "standard" ? "plastic" : appIcon);
  const mascot = $derived(preferences(engine, userId).mascot);
  const mascotSounds = $derived(preferences(engine, userId).mascotSounds);
  const lighting = $derived(preferences(engine, userId).mascotLighting);
  const LIGHTINGS: { value: MascotLightingChoice; label: string }[] = [
    { value: "classic", label: t("Classic") },
    { value: "soft", label: t("Soft") },
  ];

  // The theme tiles' mascots come alive while Mascot is on, from their own lazy chunk; their pictures until then.
  let themes = $state<HTMLElement>();
  $effect(() => {
    if (!hasMascot || !loaded || !mascot || !themes) return;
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
  {#if hasMascot && pictures[id]}
    <img class="still" src={pictures[id]} alt="" draggable="false" onerror={(e) => ((e.currentTarget as HTMLElement).hidden = true)} />
  {/if}
{/snippet}

<div class="groups">
  <Group label={t("Language")} disabled={!loaded}>
    <LanguageRow {commands} language={preferences(engine, userId).language} />
  </Group>
  <Group label={t("Theme")}>
    <div class="themes" bind:this={themes}><ThemePicker {commands} {choice} {systemDark} {onpreview} layout="swatches" {figure} /></div>
  </Group>
  {#if hasMascot}
  <Group label={t("Icon")} disabled={!loaded}>
    <div class="with-preview">
      <Row label={t("App icon")} hint={choice.theme ? t("Tab and home screen icon.") : t("Tab icon follows your theme; home screen uses the light one.")} />
      <AppIconPicker
        value={shownAppIcon}
        {choice}
        options={visibleIcons.map((o) => ({ ...o, title: commands.title("settings.appIcon", { style: o.value }) }))}
        onselect={(v) => commands.run("settings.appIcon", { style: v })}
      />
    </div>
  </Group>
  <Group label={t("Mascot")} disabled={!loaded}>
    <div class="mascot-layout" class:has-preview={Boolean(mascotPreview)}>
      {#if mascotPreview}
        <div class="mascot-stage">
          {@render mascotPreview({ on: mascot, sounds: mascotSounds, lighting, iconStyle: appIcon })}
        </div>
      {/if}
      <div class="mascot-rows">
        <Row label={t("Mascot")} hint={t("3D mascot in place of the logo. Hold to play.")} as="label">
          {#snippet children({ hintId })}
            <Switch checked={mascot} describedby={hintId} onchange={(v) => commands.run("settings.mascot", { on: v })} />
          {/snippet}
        </Row>
        <!-- `display: contents`: one card, yet its controls disabled while the mascot is off. -->
        <fieldset class="contents" disabled={!mascot}>
          <Row label={t("Mascot sounds")} hint={t("Playful sounds and big-mode music.")} as="label">
            {#snippet children({ hintId })}
              <Switch checked={mascotSounds} describedby={hintId} onchange={(v) => commands.run("settings.mascotSounds", { on: v })} />
            {/snippet}
          </Row>
          <Row label={t("Mascot lighting")}>
            <Segmented
              label={t("Mascot lighting")}
              value={lighting}
              options={LIGHTINGS.map((o) => ({ ...o, title: commands.title("settings.mascotLighting", { lighting: o.value }) }))}
              onselect={(v) => commands.run("settings.mascotLighting", { lighting: v })}
            />
          </Row>
        </fieldset>
      </div>
    </div>
  </Group>
  {/if}
  <Group label={t("Pointer")} disabled={!loaded}>
    <div class="with-preview">
      <Row label={t("Cursor")} hint={t("Theme pointer size, or Off for the system cursor.")}>
        <Segmented
          label={t("Cursor")}
          value={size}
          options={SIZES.map((o) => ({ ...o, title: commands.title("settings.cursorSize", { size: o.value }) }))}
          onselect={(v) => commands.run("settings.cursorSize", { size: v })}
        />
      </Row>
      {#await loadPreviews() then { default: Previews }}
        <Previews {size} {choice} {systemDark} />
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
