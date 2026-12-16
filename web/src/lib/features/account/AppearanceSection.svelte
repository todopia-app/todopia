<script lang="ts">
  import type { Commands } from "../../commands";
  import { preferences, type CursorSizeChoice, type MascotLightingChoice, type SidebarCoversChoice } from "../../model/settings";
  import type { SyncEngine } from "../../sync";
  import { Segmented, type ThemeChoice } from "../../ui";
  import type { AppIconStyle } from "../../ui/theme-icon";
  import ThemePicker from "../../widgets/ThemePicker.svelte";
  import AppIconPicker from "./AppIconPicker.svelte";
  import Group from "./Group.svelte";
  import Row from "./Row.svelte";
  import Switch from "./Switch.svelte";

  // The Appearance section of the settings screen (themes spec): the theme picker inline, the same component as
  // the top bar's theme window, and the only way in on a narrow screen (no Theme button there). Trying a tile on
  // shows it on the whole app, settings included. Then the app icon (app icons spec 2026-11-29): the chosen theme's icon
  // in Plastic or Realistic, or the Standard brand mark, on this tab and the phones' home screens. Then the cursor size (themes spec, Cursor size): how big a theme's
  // own pointer shows; the system's cursors (Default Light / Dark) keep theirs. Then the sidebar covers (list covers
  // spec §4.5): how a cover shows on the sidebar's rows. Then the mascot (app mascot spec, Settings): the 3D theme
  // mascot in the top bar, its sounds and its lighting, the last two disabled while it is off. While the settings
  // row has not arrived the controls show their defaults, disabled.
  let {
    commands,
    engine,
    userId,
    choice,
    systemDark,
    onpreview,
  }: {
    commands: Commands;
    engine: SyncEngine;
    userId: string | undefined;
    choice: ThemeChoice;
    systemDark: boolean;
    onpreview: (id: string | null) => void;
  } = $props();

  const loaded = $derived(userId !== undefined && engine.settingsOf(userId) !== undefined);
  const size = $derived(preferences(engine, userId).cursorSize);
  const SIZES: { value: CursorSizeChoice; label: string }[] = [
    { value: "small", label: "Small" },
    { value: "medium", label: "Medium" },
    { value: "big", label: "Big" },
  ];
  const appIcon = $derived(preferences(engine, userId).appIcon);
  const ICONS: { value: AppIconStyle; label: string }[] = [
    { value: "plastic", label: "Plastic" },
    { value: "realistic", label: "Realistic" },
    { value: "standard", label: "Standard" },
  ];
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
    <div class="picker"><ThemePicker {commands} {choice} {systemDark} {onpreview} /></div>
  </Group>
  <Group label="Icon" disabled={!loaded}>
    <Row label="App icon" hint={choice.theme ? "The theme's icon in this tab, on your phone's home screen and on the installed app, where Chrome asks you to update it." : "The icon of the theme on screen in this tab, the light theme's on your phone's home screen and on the installed app, where Chrome asks you to update it."} stack>
      <AppIconPicker
        value={appIcon}
        {choice}
        options={ICONS.map((o) => ({ ...o, title: commands.title("settings.appIcon", { style: o.value }) }))}
        onselect={(v) => commands.run("settings.appIcon", { style: v })}
      />
    </Row>
  </Group>
  <Group label="Mascot" disabled={!loaded}>
    <Row label="Mascot" hint="The theme's 3D mascot in place of the logo. Hold it to play." as="label">
      {#snippet children({ hintId })}
        <Switch checked={mascot} describedby={hintId} onchange={(v) => commands.run("settings.mascot", { on: v })} />
      {/snippet}
    </Row>
    <!-- `display: contents`: one card, yet its controls disabled while the mascot is off. -->
    <fieldset class="contents" disabled={!mascot}>
      <Row label="Mascot sounds" hint="Its sounds while you play; music in the big mode." as="label">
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
  </Group>
  <Group label="Pointer" disabled={!loaded}>
    <Row label="Cursor size" hint="For themes with their own pointer.">
      <Segmented
        label="Cursor size"
        value={size}
        options={SIZES.map((o) => ({ ...o, title: commands.title("settings.cursorSize", { size: o.value }) }))}
        onselect={(v) => commands.run("settings.cursorSize", { size: v })}
      />
    </Row>
  </Group>
  <Group label="Covers" disabled={!loaded}>
    <Row label="Show covers as" hint="How a list's or a task's cover shows in the sidebar and on the calendar.">
      <Segmented
        label="Show covers as"
        value={covers}
        options={COVERS.map((o) => ({ ...o, title: commands.title("settings.sidebarCovers", { covers: o.value }) }))}
        onselect={(v) => commands.run("settings.sidebarCovers", { covers: v })}
      />
    </Row>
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
  /* On the section's card like every other section's rows (settings polish, item D). */
  .picker {
    padding: var(--space-4) 0;
  }
</style>
