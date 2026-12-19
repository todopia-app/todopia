<script module lang="ts">
  let previewsPromise: Promise<typeof import("./AppearancePreviews.svelte")> | undefined;
  const loadPreviews = () =>
    (previewsPromise ??= import("./AppearancePreviews.svelte").catch((e: unknown) => {
      previewsPromise = undefined;
      throw e;
    }));
  loadPreviews().catch(() => {});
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
</script>

<div class="groups">
  <Group label="Theme">
    <ThemePicker {commands} {choice} {systemDark} {onpreview} layout="swatches" />
  </Group>
  <Group label="Icon" disabled={!loaded}>
    <div class="with-preview">
      <Row label="App icon" hint={choice.theme ? "Tab and home screen icon." : "Tab icon follows your theme; home screen uses the light one."}>
        {#snippet children()}{/snippet}
      </Row>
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
  .mascot-rows > :global(* + *),
  .mascot-rows > fieldset > :global(*) {
    border-top: 1px solid var(--background);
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
