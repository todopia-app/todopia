<script lang="ts">
  import { isApplePlatform, type Commands, type SidebarView } from "../../commands";
  import { preferences, type CompletionSoundChoice, type DeleteKeyChoice } from "../../model/settings";
  import type { SyncEngine } from "../../sync";
  import { Segmented } from "../../ui";
  import Group from "./Group.svelte";
  import Row from "./Row.svelte";
  import Switch from "./Switch.svelte";

  // The Tasks section of the settings screen: Title case, Completion sound, Celebrations, Move completed tasks to today,
  // the delete key (owner 2026-12-11), and the lists' completed tasks, notes and
  // scheduled tasks (settings polish 2026-11-21: every preference shows here, not only in `⌘K`). Each runs its
  // command: a synced preference (ADR 0011: not undoable), but scheduled tasks are this device's (`view`). The shell turns the
  // stored Title case into the `data-title-case` attribute that the global CSS rule reads, so titles
  // are only displayed capitalized, never rewritten; choosing a completion sound also plays it.
  // While the settings row has not arrived the controls show their defaults, disabled.
  let {
    commands,
    engine,
    userId,
    view,
  }: { commands: Commands; engine: SyncEngine; userId: string | undefined; view: SidebarView } = $props();

  const loaded = $derived(userId !== undefined && engine.settingsOf(userId) !== undefined);
  const on = $derived(preferences(engine, userId).titleCase);
  const sound = $derived(preferences(engine, userId).completionSound);
  const celebrations = $derived(preferences(engine, userId).celebrations);
  const showCompleted = $derived(!preferences(engine, userId).hideCompleted);
  const showNotes = $derived(!preferences(engine, userId).hideNotes);
  const showDoneSubtasks = $derived(!preferences(engine, userId).hideCompletedSubtasks);
  const moveDone = $derived(preferences(engine, userId).moveDoneToToday);
  const deleteKey = $derived(preferences(engine, userId).deleteKey);
  const DELETE_KEYS: { value: DeleteKeyChoice; label: string }[] = [
    { value: "plain", label: "⌫" },
    { value: "mod", label: isApplePlatform() ? "⌘ ⌫" : "Ctrl ⌫" },
  ];
  const SOUNDS: { value: CompletionSoundChoice; label: string }[] = [
    { value: "bubble", label: "Bubble" },
    { value: "glass", label: "Glass" },
    { value: "off", label: "Off" },
  ];
</script>

<div class="groups">
  <Group label="Task preferences" disabled={!loaded}>
    <Row label="Title case" hint="Show task titles with every word capitalized. What you type is not changed." as="label">
      {#snippet children({ hintId })}
        <Switch checked={on} describedby={hintId} onchange={(v) => commands.run("settings.titleCase", { on: v })} />
      {/snippet}
    </Row>
    <Row label="Completion sound" hint="Played when you complete a task.">
      <Segmented
        label="Completion sound"
        value={sound}
        options={SOUNDS.map((o) => ({ ...o, title: commands.title("settings.completionSound", { sound: o.value }) }))}
        onselect={(v) => commands.run("settings.completionSound", { sound: v })}
      />
    </Row>
    <Row label="Celebrations" hint="A fanfare when you close a day, progress rings on tasks with subtasks." as="label">
      {#snippet children({ hintId })}
        <Switch checked={celebrations} describedby={hintId} onchange={(v) => commands.run("settings.celebrations", { on: v })} />
      {/snippet}
    </Row>
    <Row label="Move completed tasks to today" hint="A task you complete moves to the day you complete it, keeping its time." as="label">
      {#snippet children({ hintId })}
        <Switch checked={moveDone} describedby={hintId} onchange={(v) => commands.run("settings.moveDoneToToday", { on: v })} />
      {/snippet}
    </Row>
    <Row label="Delete tasks with" hint="The key that moves a selected task to the trash.">
      <Segmented
        label="Delete tasks with"
        value={deleteKey}
        options={DELETE_KEYS.map((o) => ({ ...o, title: commands.title("settings.deleteKey", { key: o.value }) }))}
        onselect={(v) => commands.run("settings.deleteKey", { key: v })}
      />
    </Row>
  </Group>

  <Group title="Show in the lists" disabled={!loaded}>
    <Row label="Completed tasks" hint="A “Completed” block under each list." as="label">
      {#snippet children({ hintId })}
        <Switch
          checked={showCompleted}
          describedby={hintId}
          onchange={(v) => v !== showCompleted && commands.run("sidebar.toggleCompleted")}
        />
      {/snippet}
    </Row>
    <Row label="Completed subtasks" hint="Under their parent, so its progress shows." as="label">
      {#snippet children({ hintId })}
        <Switch
          checked={showDoneSubtasks}
          describedby={hintId}
          onchange={(v) => v !== showDoneSubtasks && commands.run("sidebar.toggleCompletedSubtasks")}
        />
      {/snippet}
    </Row>
    <Row label="Notes" hint="Each with its subtree. Search still finds them." as="label">
      {#snippet children({ hintId })}
        <Switch checked={showNotes} describedby={hintId} onchange={(v) => v !== showNotes && commands.run("sidebar.toggleNotes")} />
      {/snippet}
    </Row>
    <Row label="Scheduled tasks" hint="Tasks with a date. On this device." as="label">
      {#snippet children({ hintId })}
        <Switch
          checked={!view.hideScheduled}
          describedby={hintId}
          onchange={(v) => v === view.hideScheduled && commands.run("sidebar.toggleScheduled")}
        />
      {/snippet}
    </Row>
  </Group>
</div>

<style>
  .groups {
    display: flex;
    flex-direction: column;
    gap: var(--space-5);
  }
</style>
