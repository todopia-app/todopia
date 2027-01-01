import { describe, expect, it } from "vitest";
import {
  assistantsSources,
  connectSources,
  authSources,
  billingSources,
  convertSources,
  listSetSources,
  rareStepsSources,
  coverPickerSources,
  duplicateSources,
  editorSources,
  importSources,
  entryProblems,
  goalsSources,
  goalStepSources,
  lazyPartSources,
  floatingSources,
  listPickerSources,
  minisearchSources,
  paletteSources,
  pushSources,
  attachmentsUiSources,
  authMessagesSources,
  blobSources,
  selectionBarSources,
  mottoSources,
  themeWindowSources,
  questionsSources,
  uuid5Sources,
  catalogSources,
  lifeSources,
  settingsSources,
  swBuildProblems,
  swSources,
  taskEditorSources,
  temporalSources,
  trashSources,
  onboardingSources,
} from "./check-entry.mjs";

const pnpm = (pkg: string) => `../../node_modules/.pnpm/x@1/node_modules/${pkg}/dist/index.js`;

describe("check-entry", () => {
  it("finds Floating UI modules among the sources", () => {
    const sources = ["../../src/lib/ui/position.ts", pnpm("@floating-ui/dom"), pnpm("@floating-ui/core"), pnpm("@floating-ui/utils"), pnpm("svelte")];
    expect(floatingSources(sources)).toEqual([pnpm("@floating-ui/dom"), pnpm("@floating-ui/core"), pnpm("@floating-ui/utils")]);
  });

  it("fails an entry with Floating UI", () => {
    const p = entryProblems([{ name: "ui-1.js.map", sources: ["../../src/lib/ui/position.ts", pnpm("@floating-ui/dom")] }]);
    expect(p).toEqual([`ui-1.js.map: Floating UI module in the entry chunk: ${pnpm("@floating-ui/dom")}`]);
  });

  it("finds TipTap and ProseMirror modules among the sources", () => {
    const sources = ["../../src/app/main.ts", pnpm("@tiptap/core"), pnpm("prosemirror-view"), pnpm("svelte")];
    expect(editorSources(sources)).toEqual([pnpm("@tiptap/core"), pnpm("prosemirror-view")]);
  });

  it("passes an entry without editor modules", () => {
    expect(entryProblems([{ name: "app-1.js.map", sources: ["../../src/app/main.ts", pnpm("svelte")] }])).toEqual([]);
  });

  it("fails an entry with an editor module", () => {
    const p = entryProblems([{ name: "app-1.js.map", sources: ["../../src/app/main.ts", pnpm("@tiptap/pm")] }]);
    expect(p).toEqual([`app-1.js.map: editor module in the entry chunk: ${pnpm("@tiptap/pm")}`]);
  });

  it("finds Temporal polyfill modules among the sources", () => {
    const sources = ["../../src/app/main.ts", pnpm("temporal-polyfill"), pnpm("temporal-spec"), pnpm("svelte")];
    expect(temporalSources(sources)).toEqual([pnpm("temporal-polyfill")]);
  });

  it("fails an entry with the Temporal polyfill", () => {
    const p = entryProblems([{ name: "app-1.js.map", sources: ["../../src/app/main.ts", pnpm("temporal-polyfill")] }]);
    expect(p).toEqual([`app-1.js.map: Temporal polyfill module in the entry chunk: ${pnpm("temporal-polyfill")}`]);
  });

  it("finds MiniSearch modules among the sources", () => {
    const sources = ["../../src/lib/search/client.ts", pnpm("minisearch"), pnpm("svelte")];
    expect(minisearchSources(sources)).toEqual([pnpm("minisearch")]);
  });

  it("fails an entry with MiniSearch", () => {
    const p = entryProblems([{ name: "app-1.js.map", sources: ["../../src/app/main.ts", pnpm("minisearch")] }]);
    expect(p).toEqual([`app-1.js.map: MiniSearch module in the entry chunk: ${pnpm("minisearch")}`]);
  });

  it("finds the palette's modules and the fuzzy matcher among the sources", () => {
    const sources = [
      "../../src/app/main.ts",
      "../../src/lib/features/palette/Palette.svelte",
      "../../src/lib/features/palette/palette-rows.ts",
      "../../src/lib/search/fuzzy.ts",
      "../../src/lib/search/client.ts",
      "../../src/lib/features/sidebar/Sidebar.svelte",
    ];
    expect(paletteSources(sources)).toEqual([
      "../../src/lib/features/palette/Palette.svelte",
      "../../src/lib/features/palette/palette-rows.ts",
      "../../src/lib/search/fuzzy.ts",
    ]);
  });

  it("fails an entry with the fuzzy matcher", () => {
    const p = entryProblems([{ name: "ui-1.js.map", sources: ["../../src/app/main.ts", "../../src/lib/search/fuzzy.ts"] }]);
    expect(p).toEqual(["ui-1.js.map: palette module in the entry chunk: ../../src/lib/search/fuzzy.ts"]);
  });

  it("fails an entry with a palette module", () => {
    const p = entryProblems([{ name: "ui-1.js.map", sources: ["../../src/app/main.ts", "../../src/lib/features/palette/Palette.svelte"] }]);
    expect(p).toEqual(["ui-1.js.map: palette module in the entry chunk: ../../src/lib/features/palette/Palette.svelte"]);
  });

  it("finds the settings screen's modules but not the account menu", () => {
    const sources = [
      "../../src/lib/features/account/AccountMenu.svelte",
      "../../src/lib/features/account/index.ts",
      "../../src/lib/features/account/SettingsScreen.svelte",
      "../../src/lib/features/account/settings.ts",
      "../../src/lib/features/account/settings-screen.ts",
      "../../src/lib/features/sidebar/Sidebar.svelte",
    ];
    expect(settingsSources(sources)).toEqual([
      "../../src/lib/features/account/SettingsScreen.svelte",
      "../../src/lib/features/account/settings.ts",
      "../../src/lib/features/account/settings-screen.ts",
    ]);
  });

  it("fails an entry with a settings module", () => {
    const p = entryProblems([{ name: "app-1.js.map", sources: ["../../src/app/main.ts", "../../src/lib/features/account/CalendarSection.svelte"] }]);
    expect(p).toEqual(["app-1.js.map: settings module in the entry chunk: ../../src/lib/features/account/CalendarSection.svelte"]);
  });

  it("passes an entry with the account menu only", () => {
    const sources = ["../../src/lib/features/account/AccountMenu.svelte", "../../src/lib/features/account/index.ts"];
    expect(entryProblems([{ name: "app-1.js.map", sources }])).toEqual([]);
  });

  it("finds the sign-in screens' modules among the sources", () => {
    const sources = ["../../src/lib/features/auth/SignIn.svelte", "../../src/lib/features/auth/routes.ts", "../../src/lib/auth/client.ts"];
    expect(authSources(sources)).toEqual(["../../src/lib/features/auth/SignIn.svelte", "../../src/lib/features/auth/routes.ts"]);
  });

  it("fails an entry with an auth module", () => {
    const p = entryProblems([{ name: "ui-1.js.map", sources: ["../../src/app/main.ts", "../../src/lib/features/auth/AuthScreens.svelte"] }]);
    expect(p).toEqual(["ui-1.js.map: auth module in the entry chunk: ../../src/lib/features/auth/AuthScreens.svelte"]);
  });

  it("finds the trash panel's modules among the sources, not the model it reads", () => {
    const sources = ["../../src/lib/features/trash/Trash.svelte", "../../src/lib/features/trash/entries.ts", "../../src/lib/model/trash.ts", "../../src/app/trash-chunk.ts"];
    expect(trashSources(sources)).toEqual(["../../src/lib/features/trash/Trash.svelte", "../../src/lib/features/trash/entries.ts"]);
  });

  it("finds the welcome tour's modules among the sources, not the shell's loader or rule", () => {
    const sources = ["../../src/lib/features/onboarding/WelcomeTour.svelte", "../../src/lib/features/onboarding/scenes.ts", "../../src/app/onboarding-chunk.ts", "../../src/app/tour-rule.ts"];
    expect(onboardingSources(sources)).toEqual(["../../src/lib/features/onboarding/WelcomeTour.svelte", "../../src/lib/features/onboarding/scenes.ts"]);
  });

  it("finds the goal page's modules (with its host) among the sources, not the model, the commands or the shell's loader", () => {
    const sources = [
      "../../src/lib/features/goals/GoalHost.svelte",
      "../../src/lib/features/goals/GoalPage.svelte",
      "../../src/lib/features/goals/index.ts",
      "../../src/lib/model/goal.ts",
      "../../src/lib/model/goal-math.ts",
      "../../src/lib/commands/defs/goal.ts",
      "../../src/app/goal-chunk.ts",
    ];
    expect(goalsSources(sources)).toEqual([
      "../../src/lib/features/goals/GoalHost.svelte",
      "../../src/lib/features/goals/GoalPage.svelte",
      "../../src/lib/features/goals/index.ts",
    ]);
  });

  it("fails an entry with a goal page module", () => {
    const p = entryProblems([{ name: "app-1.js.map", sources: ["../../src/app/main.ts", "../../src/lib/features/goals/GoalPage.svelte"] }]);
    expect(p).toEqual(["app-1.js.map: goal page module in the entry chunk: ../../src/lib/features/goals/GoalPage.svelte"]);
  });

  it("fails an entry with a trash module", () => {
    const p = entryProblems([{ name: "app-1.js.map", sources: ["../../src/app/main.ts", "../../src/lib/features/trash/Trash.svelte"] }]);
    expect(p).toEqual(["app-1.js.map: trash module in the entry chunk: ../../src/lib/features/trash/Trash.svelte"]);
  });

  it("finds the task editor's modules among the sources, not the row or the rest of the widgets", () => {
    const sources = [
      "../../src/lib/widgets/TaskEditor.svelte",
      "../../src/lib/widgets/SchedulePanel.svelte",
      "../../src/lib/widgets/schedule/RepeatSection.svelte",
      "../../src/lib/widgets/SubtaskList.svelte",
      "../../src/lib/widgets/TagField.svelte",
      "../../src/lib/ui/TimeField.svelte",
      "../../src/lib/ui/MonthGrid.svelte",
      "../../src/lib/widgets/TaskRow.svelte",
      "../../src/lib/widgets/ListPicker.svelte",
      "../../src/lib/ui/Popover.svelte",
      "../../src/lib/widgets/task-editor.ts",
    ];
    expect(taskEditorSources(sources)).toEqual(sources.slice(0, 7));
  });

  it("fails an entry with a task editor module", () => {
    const p = entryProblems([{ name: "ui-1.js.map", sources: ["../../src/app/main.ts", "../../src/lib/ui/MonthGrid.svelte"] }]);
    expect(p).toEqual(["ui-1.js.map: task editor module in the entry chunk: ../../src/lib/ui/MonthGrid.svelte"]);
  });

  it("finds the list picker among the sources", () => {
    const sources = ["../../src/lib/widgets/ListPicker.svelte", "../../src/lib/widgets/list-filter.ts", "../../src/lib/widgets/TaskRow.svelte"];
    expect(listPickerSources(sources)).toEqual(["../../src/lib/widgets/ListPicker.svelte"]);
  });

  it("fails an entry with the list picker", () => {
    const p = entryProblems([{ name: "app-1.js.map", sources: ["../../src/app/main.ts", "../../src/lib/widgets/ListPicker.svelte"] }]);
    expect(p).toEqual(["app-1.js.map: list picker module in the entry chunk: ../../src/lib/widgets/ListPicker.svelte"]);
  });

  it("finds the selection bar among the sources, not the other app files", () => {
    const sources = ["../../src/app/SelectionBar.svelte", "../../src/app/Shell.svelte", "../../src/app/selection.svelte.ts", "../../src/app/selection-bar-chunk.ts"];
    expect(selectionBarSources(sources)).toEqual(["../../src/app/SelectionBar.svelte"]);
  });

  it("fails an entry with the selection bar", () => {
    const p = entryProblems([{ name: "app-1.js.map", sources: ["../../src/app/main.ts", "../../src/app/SelectionBar.svelte"] }]);
    expect(p).toEqual(["app-1.js.map: selection bar module in the entry chunk: ../../src/app/SelectionBar.svelte"]);
  });

  it("finds the theme window and its picker among the sources, not the chunk loader", () => {
    const sources = ["../../src/app/ThemeWindow.svelte", "../../src/lib/widgets/ThemePicker.svelte", "../../src/app/theme-window-chunk.ts"];
    expect(themeWindowSources(sources)).toEqual(["../../src/app/ThemeWindow.svelte", "../../src/lib/widgets/ThemePicker.svelte"]);
  });

  it("fails an entry with the theme window", () => {
    const p = entryProblems([{ name: "app-1.js.map", sources: ["../../src/app/main.ts", "../../src/lib/widgets/ThemePicker.svelte"] }]);
    expect(p).toEqual(["app-1.js.map: theme window module in the entry chunk: ../../src/lib/widgets/ThemePicker.svelte"]);
  });

  it("finds the motto line among the sources, not its chunk loader", () => {
    const sources = ["../../src/app/Motto.svelte", "../../src/app/Shell.svelte", "../../src/app/motto-chunk.ts"];
    expect(mottoSources(sources)).toEqual(["../../src/app/Motto.svelte"]);
  });

  it("fails an entry with the motto line", () => {
    const p = entryProblems([{ name: "app-1.js.map", sources: ["../../src/app/main.ts", "../../src/app/Motto.svelte"] }]);
    expect(p).toEqual(["app-1.js.map: motto module in the entry chunk: ../../src/app/Motto.svelte"]);
  });

  it("finds the cover picker's modules and the photos client among the sources, not the cover model", () => {
    const sources = [
      "../../src/lib/widgets/cover/CoverPicker.svelte",
      "../../src/lib/widgets/cover/CoverControls.svelte",
      "../../src/lib/sync/photos.ts",
      "../../src/lib/widgets/cover-picker.ts",
      "../../src/lib/model/cover.ts",
      "../../src/lib/sync/index.ts",
      "../../src/app/cover-picker-chunk.ts",
    ];
    expect(coverPickerSources(sources)).toEqual(sources.slice(0, 4));
  });

  it("fails an entry with the cover picker", () => {
    const p = entryProblems([{ name: "ui-1.js.map", sources: ["../../src/app/main.ts", "../../src/lib/widgets/cover/CoverPicker.svelte"] }]);
    expect(p).toEqual(["ui-1.js.map: cover picker module in the entry chunk: ../../src/lib/widgets/cover/CoverPicker.svelte"]);
  });

  it("the task editor's sources already cover the reminders section and its editor (M5c)", () => {
    const sources = ["../../src/lib/widgets/schedule/RemindersSection.svelte", "../../src/lib/widgets/schedule/ReminderEditor.svelte"];
    expect(taskEditorSources(sources)).toEqual(sources);
    expect(entryProblems([{ name: "ui-1.js.map", sources: ["../../src/app/main.ts", ...sources] }])).toEqual(
      sources.map((s) => `ui-1.js.map: task editor module in the entry chunk: ${s}`),
    );
  });

  it("finds the push client and the controller's effects among the sources, not the controller's shell part", () => {
    const sources = [
      "../../src/lib/push/index.ts",
      "../../src/lib/push/client.ts",
      "../../src/lib/push/worker.ts",
      "../../src/lib/model/notifications-effects.ts",
      "../../src/lib/model/notifications.svelte.ts",
      "../../src/lib/pushy/x.ts",
    ];
    expect(pushSources(sources)).toEqual(sources.slice(0, 4));
  });

  it("fails an entry with a push module", () => {
    const p = entryProblems([{ name: "app-1.js.map", sources: ["../../src/app/main.ts", "../../src/lib/push/client.ts"] }]);
    expect(p).toEqual(["app-1.js.map: push module in the entry chunk: ../../src/lib/push/client.ts"]);
  });

  it("finds lib/blob (but name.ts), the attachments effects and the attachment helpers, and the CREATE builder, not the shell part or the name (M5d)", () => {
    const sources = [
      "../../src/lib/blob/index.ts",
      "../../src/lib/blob/db.ts",
      "../../src/lib/blob/preview.ts",
      "../../src/lib/blob/preview-worker.ts",
      "../../src/lib/model/attachments-effects.ts",
      "../../src/lib/model/attachment.ts",
      "../../src/lib/model/attachment-create.ts",
      "../../src/lib/blob/name.ts",
      "../../src/lib/model/attachments.svelte.ts",
      "../../src/lib/blobs/x.ts",
    ];
    expect(blobSources(sources)).toEqual(sources.slice(0, 7));
    expect(entryProblems([{ name: "ui-1.js.map", sources: ["../../src/app/main.ts", "../../src/lib/blob/client.ts"] }])).toEqual([
      "ui-1.js.map: attachments effects module in the entry chunk: ../../src/lib/blob/client.ts",
    ]);
  });

  it("finds the editor's attachments chunk among the sources, not its loader (M5d A28)", () => {
    const sources = [
      "../../src/lib/widgets/editor/attachments/index.ts",
      "../../src/lib/widgets/editor/attachments/nodes.ts",
      "../../src/lib/widgets/editor/attachments-chunk.ts",
      "../../src/lib/widgets/TaskEditor.svelte",
    ];
    expect(attachmentsUiSources(sources)).toEqual(sources.slice(0, 2));
    expect(entryProblems([{ name: "app-1.js.map", sources: ["../../src/app/main.ts", sources[1]!] }])).toEqual([
      "app-1.js.map: editor attachments module in the entry chunk: ../../src/lib/widgets/editor/attachments/nodes.ts",
    ]);
  });

  it("finds the tree keys, TagGroupRow, the calendar draft, the band and the group ghosts among the sources, not their loaders (M5c R1, multi-selection §6.1, §6.2)", () => {
    const sources = [
      "../../src/lib/features/sidebar/tree-keys.ts",
      "../../src/lib/widgets/TagGroupRow.svelte",
      "../../src/lib/features/calendar/Draft.svelte",
      "../../src/lib/features/calendar/band.ts",
      "../../src/lib/features/calendar/GroupGhost.svelte",
      "../../src/lib/features/sidebar/tree-keys-chunk.ts",
      "../../src/lib/features/sidebar/tag-group-chunk.ts",
      "../../src/lib/features/calendar/draft-chunk.ts",
      "../../src/lib/features/calendar/band-chunk.ts",
      "../../src/lib/features/calendar/band.test.ts",
      "../../src/lib/features/calendar/DraftX.svelte",
    ];
    expect(lazyPartSources(sources)).toEqual(sources.slice(0, 5));
  });

  it("finds the calendar's month dropdown among the sources, not its loader or the shared month grid (UX polish 4)", () => {
    const sources = [
      "../../src/lib/features/calendar/MonthMenu.svelte",
      "../../src/lib/features/calendar/month-menu-chunk.ts",
      "../../src/lib/ui/MonthGrid.svelte",
      "../../src/lib/features/calendar/Calendar.svelte",
    ];
    expect(lazyPartSources(sources)).toEqual(sources.slice(0, 1));
  });

  it("finds the calendar's task menu among the sources, not its loader (owner 2026-11-22)", () => {
    const sources = [
      "../../src/lib/features/calendar/TaskMenu.svelte",
      "../../src/lib/features/calendar/task-menu-chunk.ts",
      "../../src/lib/widgets/CommandMenu.svelte",
      "../../src/lib/features/calendar/Calendar.svelte",
    ];
    expect(lazyPartSources(sources)).toEqual(sources.slice(0, 1));
  });

  it("finds the calendar's night strip among the sources, not its loader or the shell's hour lines (hide the night, spec 2026-11-30 §10)", () => {
    const sources = [
      "../../src/lib/features/calendar/night/night.ts",
      "../../src/lib/features/calendar/night/NightStrip.svelte",
      "../../src/lib/features/calendar/night/NightChips.svelte",
      "../../src/lib/features/calendar/night/NightGutter.svelte",
      "../../src/lib/features/calendar/night/night-counts.ts",
      "../../src/lib/features/calendar/night-chunk.ts",
      "../../src/lib/features/calendar/HourLines.svelte",
      "../../src/lib/model/time-axis.ts",
    ];
    expect(lazyPartSources(sources)).toEqual(sources.slice(0, 5));
  });

  it("finds a popover's Tab order among the sources, not its loader or the shared tab stops (owner 2026-11-22)", () => {
    const sources = ["../../src/lib/ui/tab-order.ts", "../../src/lib/ui/tab-order-chunk.ts", "../../src/lib/ui/focus-trap.ts", "../../src/lib/ui/Popover.svelte"];
    expect(lazyPartSources(sources)).toEqual(sources.slice(0, 1));
  });

  it("finds the menu and its icons among the sources, not its loader or the component that shows it (context menus 2026-12-20)", () => {
    const sources = [
      "../../src/lib/ui/Menu.svelte",
      "../../src/lib/widgets/CommandMenuView.svelte",
      "../../src/lib/widgets/menu-icons.ts",
      "../../src/lib/widgets/CommandMenu.svelte",
      "../../src/lib/widgets/command-menu-chunk.ts",
      "../../src/lib/ui/menu-nav.ts",
    ];
    expect(lazyPartSources(sources)).toEqual(sources.slice(0, 3));
  });

  it("finds the sidebar's inline drafts among the sources, not their loader or barrel (Motto 2026-11-20)", () => {
    const sources = [
      "../../src/lib/features/sidebar/TaskDraft.svelte",
      "../../src/lib/features/sidebar/ListDraft.svelte",
      "../../src/lib/features/sidebar/drafts-chunk.ts",
      "../../src/lib/features/sidebar/Sidebar.svelte",
    ];
    expect(lazyPartSources(sources)).toEqual(sources.slice(0, 2));
  });

  it("fails an entry with a lazy sidebar or calendar part", () => {
    const p = entryProblems([{ name: "ui-1.js.map", sources: ["../../src/app/main.ts", "../../src/lib/widgets/TagGroupRow.svelte"] }]);
    expect(p).toEqual(["ui-1.js.map: lazy sidebar or calendar part in the entry chunk: ../../src/lib/widgets/TagGroupRow.svelte"]);
  });

  it("finds the full error messages (`commands/messages.ts`, not `notice-messages.ts`) among the sources", () => {
    const sources = ["../../src/lib/commands/messages.ts", "../../src/lib/commands/notice-messages.ts", "../../src/lib/commands/messages.test.ts"];
    expect(authMessagesSources(sources)).toEqual(sources.slice(0, 1));
  });

  it("fails an entry with the full error messages", () => {
    const p = entryProblems([{ name: "ui-1.js.map", sources: ["../../src/app/main.ts", "../../src/lib/commands/messages.ts"] }]);
    expect(p).toEqual(["ui-1.js.map: full error messages module in the entry chunk: ../../src/lib/commands/messages.ts"]);
  });

  it("finds the copy step of duplicate tasks (`commands/duplicate-step.ts`, `model/duplicate.ts`) among the sources, not its loader (O1 = B)", () => {
    const sources = [
      "../../src/lib/commands/duplicate-step.ts",
      "../../src/lib/model/duplicate.ts",
      "../../src/lib/commands/duplicate-chunk.ts",
      "../../src/lib/model/duplicate.test.ts",
      "../../src/lib/commands/defs/task.ts",
    ];
    expect(duplicateSources(sources)).toEqual(sources.slice(0, 2));
  });

  it("fails an entry with model/duplicate (a static import un-lazies the copy step)", () => {
    const p = entryProblems([{ name: "app-1.js.map", sources: ["../../src/app/main.ts", "../../src/lib/model/duplicate.ts"] }]);
    expect(p).toEqual(["app-1.js.map: duplicate tasks' copy step in the entry chunk: ../../src/lib/model/duplicate.ts"]);
  });

  it("finds convert's step (`commands/convert-step.ts`, `model/note.ts`) among the sources, not its loader (notes)", () => {
    const sources = [
      "../../src/lib/commands/convert-step.ts",
      "../../src/lib/model/note.ts",
      "../../src/lib/commands/convert-chunk.ts",
      "../../src/lib/model/note.test.ts",
      "../../src/lib/model/notes.ts",
      "../../src/lib/commands/defs/task.ts",
    ];
    expect(convertSources(sources)).toEqual(sources.slice(0, 2));
  });

  it("fails an entry with model/note (a static import un-lazies convert's step)", () => {
    const p = entryProblems([{ name: "app-1.js.map", sources: ["../../src/app/main.ts", "../../src/lib/model/note.ts"] }]);
    expect(p).toEqual(["app-1.js.map: convert's step in the entry chunk: ../../src/lib/model/note.ts"]);
  });

  it("finds the list set step (`commands/list-set-step.ts`, `model/list-set.ts`) among the sources, not its loader (list multi-selection)", () => {
    const sources = [
      "../../src/lib/commands/list-set-step.ts",
      "../../src/lib/model/list-set.ts",
      "../../src/lib/commands/list-set-chunk.ts",
      "../../src/lib/model/list.ts",
      "../../src/lib/commands/defs/list.ts",
    ];
    expect(listSetSources(sources)).toEqual(sources.slice(0, 2));
    const p = entryProblems([{ name: "app-1.js.map", sources: ["../../src/app/main.ts", sources[1]!] }]);
    expect(p).toEqual(["app-1.js.map: the list set step in the entry chunk: ../../src/lib/model/list-set.ts"]);
  });

  it("finds the goal commands' step (`commands/goal-step.ts`, `model/goal-edit.ts`) and the goal numbers (`model/goal-math.ts`) among the sources, not the loader, the reads or the defs (goals spec §8)", () => {
    const sources = [
      "../../src/lib/commands/goal-step.ts",
      "../../src/lib/model/goal-edit.ts",
      "../../src/lib/model/goal-math.ts",
      "../../src/lib/commands/goal-chunk.ts",
      "../../src/lib/model/goal.ts",
      "../../src/lib/commands/defs/goal.ts",
    ];
    expect(goalStepSources(sources)).toEqual(sources.slice(0, 3));
    const p = entryProblems([{ name: "app-1.js.map", sources: ["../../src/app/main.ts", sources[1]!] }]);
    expect(p).toEqual(["app-1.js.map: the goal step or the goal numbers in the entry chunk: ../../src/lib/model/goal-edit.ts"]);
  });

  it("finds the rare steps (`commands/trash-step.ts`, `repeat-delete-step.ts`, `model/trash.ts`) among the sources, not their loader or the panel", () => {
    const sources = [
      "../../src/lib/commands/trash-step.ts",
      "../../src/lib/commands/repeat-delete-step.ts",
      "../../src/lib/model/trash.ts",
      "../../src/lib/commands/rare-steps-chunk.ts",
      "../../src/lib/commands/defs/trash.ts",
      "../../src/lib/model/task.ts",
    ];
    expect(rareStepsSources(sources)).toEqual(sources.slice(0, 3));
    for (const bad of sources.slice(0, 3)) {
      const p = entryProblems([{ name: "app-1.js.map", sources: ["../../src/app/main.ts", bad] }]);
      expect(p).toEqual([`app-1.js.map: the rare command steps in the entry chunk: ${bad}`]);
    }
  });

  it("finds UUIDv5 and its SHA-1 (`core/uuid5.ts`) among the sources, not its loader or the ids", () => {
    const sources = ["../../src/lib/core/uuid5.ts", "../../src/lib/core/uuid5-chunk.ts", "../../src/lib/core/id.ts"];
    expect(uuid5Sources(sources)).toEqual(sources.slice(0, 1));
    const p = entryProblems([{ name: "ui-1.js.map", sources: ["../../src/app/main.ts", sources[0]!] }]);
    expect(p).toEqual(["ui-1.js.map: UUIDv5 and its SHA-1 in the entry chunk: ../../src/lib/core/uuid5.ts"]);
  });

  it("finds a language's catalogue among the sources, not the i18n module or its keys", () => {
    const sources = ["../../src/lib/core/i18n/catalogs/ru.ts", "../../src/lib/core/i18n/index.ts", "../../src/lib/core/i18n/languages.ts"];
    expect(catalogSources(sources)).toEqual(sources.slice(0, 1));
    const p = entryProblems([{ name: "ui-1.js.map", sources: ["../../src/app/main.ts", sources[0]!] }]);
    expect(p).toEqual(["ui-1.js.map: a language's catalogue in the entry chunk: ../../src/lib/core/i18n/catalogs/ru.ts"]);
  });

  it("finds the ask-first questions (`commands/questions.ts`) among the sources, not their loader", () => {
    const sources = ["../../src/lib/commands/questions.ts", "../../src/lib/commands/questions-chunk.ts", "../../src/lib/commands/defs/trash.ts"];
    expect(questionsSources(sources)).toEqual(sources.slice(0, 1));
    const p = entryProblems([{ name: "ui-1.js.map", sources: ["../../src/app/main.ts", sources[0]!] }]);
    expect(p).toEqual(["ui-1.js.map: ask-first questions in the entry chunk: ../../src/lib/commands/questions.ts"]);
  });

  it("finds the TickTick import's client and wording and the undo step among the sources, not the loader or the command", () => {
    const sources = [
      "../../src/lib/imports/client.ts",
      "../../src/lib/imports/summary.ts",
      "../../src/lib/commands/import-step.ts",
      "../../src/lib/commands/import-chunk.ts",
      "../../src/lib/commands/defs/import.ts",
      "../../src/lib/imports/client.test.ts",
    ];
    expect(importSources(sources)).toEqual(sources.slice(0, 3));
    const p = entryProblems([{ name: "app-1.js.map", sources: ["../../src/app/main.ts", sources[0]!] }]);
    expect(p).toEqual(["app-1.js.map: TickTick import module in the entry chunk: ../../src/lib/imports/client.ts"]);
  });

  it("finds billing's UI modules among the sources, not the access signal, the runner's definitions or the loaders", () => {
    const sources = [
      "../../src/lib/billing/api.ts",
      "../../src/lib/features/billing/Paywall.svelte",
      "../../src/lib/commands/billing-step.ts",
      "../../src/lib/commands/billing-chunk.ts",
      "../../src/lib/commands/defs/billing.ts",
      "../../src/lib/sync/access.ts",
      "../../src/app/billing-chunk.ts",
      "../../src/lib/billing/export.test.ts",
    ];
    expect(billingSources(sources)).toEqual(sources.slice(0, 3));
    const p = entryProblems([{ name: "ui-1.js.map", sources: ["../../src/app/main.ts", sources[1]!] }]);
    expect(p).toEqual(["ui-1.js.map: billing UI module in the entry chunk: ../../src/lib/features/billing/Paywall.svelte"]);
  });

  it("finds the pages beside the calendar among the sources, not their names, settings or the menu", () => {
    const sources = [
      "../../src/lib/features/life/session.svelte.ts",
      "../../src/lib/life/planner.svelte.ts",
      "../../src/lib/life/domain/books.ts",
      "../../node_modules/@lucide/svelte/dist/icons/book.svelte",
      "../../src/lib/life/pages.ts",
      "../../src/lib/life/preferences.ts",
      "../../src/lib/life/domain/currencies.ts",
      "../../src/lib/life/records/entries.ts",
      "../../src/app/life-chunk.ts",
      "../../src/app/nav/NavRail.svelte",
    ];
    expect(lifeSources(sources)).toEqual(sources.slice(0, 4));
  });

  it("finds the AI assistants' client, catalogue, section and commands' step among the sources, not the loaders or the definitions", () => {
    const sources = [
      "../../src/lib/assistants/client.ts",
      "../../src/lib/assistants/catalog.ts",
      "../../src/lib/features/assistants/AssistantsSection.svelte",
      "../../src/lib/commands/assistants-step.ts",
      "../../src/lib/commands/assistants-chunk.ts",
      "../../src/lib/commands/defs/assistants.ts",
      "../../src/app/assistants-chunk.ts",
      "../../src/lib/assistants/client.test.ts",
    ];
    expect(assistantsSources(sources)).toEqual(sources.slice(0, 4));
    const p = entryProblems([{ name: "app-1.js.map", sources: ["../../src/app/main.ts", sources[2]!] }]);
    expect(p).toEqual(["app-1.js.map: AI assistants module in the entry chunk: ../../src/lib/features/assistants/AssistantsSection.svelte"]);
  });

  it("finds the consent route's host among the sources, not the route's parse or the remembered request", () => {
    const sources = ["../../src/app/ConnectHost.svelte", "../../src/app/Shell.svelte", "../../src/app/router.svelte.ts", "../../src/app/connect-intent.ts"];
    expect(connectSources(sources)).toEqual(["../../src/app/ConnectHost.svelte"]);
    const p = entryProblems([{ name: "ui-1.js.map", sources: ["../../src/app/main.ts", sources[0]!, "../../src/lib/features/assistants/ConsentPage.svelte"] }]);
    expect(p).toEqual([
      "ui-1.js.map: AI assistants module in the entry chunk: ../../src/lib/features/assistants/ConsentPage.svelte",
      "ui-1.js.map: consent route module in the entry chunk: ../../src/app/ConnectHost.svelte",
    ]);
  });

  it("finds the service worker's modules among the sources", () => {
    const sources = ["../../src/sw/sw.ts", "../../src/sw/notification.ts", "../../src/app/main.ts", "../../src/swx/a.ts"];
    expect(swSources(sources)).toEqual(sources.slice(0, 2));
  });

  it("fails an entry with a service worker module", () => {
    const p = entryProblems([{ name: "ui-1.js.map", sources: ["../../src/app/main.ts", "../../src/sw/click.ts"] }]);
    expect(p).toEqual(["ui-1.js.map: service worker module in the entry chunk: ../../src/sw/click.ts"]);
  });

  it("the built service worker must exist and be a classic script", () => {
    expect(swBuildProblems(undefined)).toHaveLength(1);
    expect(swBuildProblems("")).toHaveLength(1);
    expect(swBuildProblems("import x from 'y'")).toHaveLength(1);
    expect(swBuildProblems("(function(){self.a=1})();export{};")).toHaveLength(1);
    expect(swBuildProblems("(function(){self.a=1})();export default 1;")).toHaveLength(1);
    expect(swBuildProblems("(function(){")).toHaveLength(1);
    expect(swBuildProblems('(function(){"use strict";self.addEventListener("install",()=>self.skipWaiting());var importer="export";})();')).toEqual([]);
  });

  it("fails when there is no sourcemap or it lists nothing, so the check is never a no-op", () => {
    expect(entryProblems([])).toHaveLength(1);
    expect(entryProblems([{ name: "app-1.js.map", sources: [] }])).toHaveLength(1);
  });
});
