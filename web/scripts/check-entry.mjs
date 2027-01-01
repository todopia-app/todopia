// Fails when the built app entry chunk contains the editor (spec M2c §6.5, §8), the Temporal
// polyfill (spec M3a §7), Floating UI (lazy since owner polish round 2: `ui/position.ts`), MiniSearch (spec M4a §7, R12), the command palette (M4c R14), the settings
// screen, the sign-in screens or the trash panel (M5a R1, A30), the task editor or the list picker
// (M5b R1), the cover picker (task cover A29): TipTap and
// ProseMirror reach the app only through the lazy `editor` chunk, the polyfill only through the
// `temporal` chunk that `main.ts` imports where the browser has no Temporal, MiniSearch only through
// the `search` worker chunk (`lib/search/worker.ts`), and the palette, the cheat sheet and the fuzzy
// matcher only through the lazy `palette` chunk (`app/palette-chunk.ts`), the settings screen only through
// the lazy `settings` chunk (`app/settings-chunk.ts`), the sign-in screens only through the lazy `auth`
// chunk (`app/auth-chunk.ts`), the trash panel only through the lazy `trash` chunk (`app/trash-chunk.ts`), the goal page only through the lazy `goals` chunk (`app/goal-chunk.ts`, goals spec §8), the welcome tour only through the lazy `onboarding` chunk (`app/onboarding-chunk.ts`), the task editor only through the lazy `task-editor` (its date panel through its own chunk under it)
// chunk (`app/task-editor-chunk.ts`), the list picker only through the lazy `list-picker` chunk
// (`app/list-picker-chunk.ts`), the cover picker, its strip controls and the photos client only through
// the lazy `cover-picker` chunk (`app/cover-picker-chunk.ts`), the push client (M5c R15) and the notifications
// controller's effects only through the lazy `push` chunk (`model/notifications.svelte.ts` imports
// `model/notifications-effects.ts` dynamically, the only importer of `lib/push`), the attachments
// controller's effects with `lib/blob` (M5d R-S1) only through the lazy `attachments-effects` chunk
// (`model/attachments.svelte.ts` imports `model/attachments-effects.ts` dynamically; the shell keeps
// only `blob/name.ts`, the device store's name), the attachment helpers of `model/attachment.ts`
// and the CREATE builder `model/attachment-create.ts` never (`attachment.create` builds through `ctx.attachments`), the sidebar's tree keys,
// `TagGroupRow`, the calendar draft (M5c R1), the calendar's rubber band (multi-selection §6.2), its month dropdown (UX polish 4) and its night strip (hide the night) only through
// their own lazy chunks, the selection bar (multi-selection §8, `app/SelectionBar.svelte`) only through its lazy
// `selection-bar` chunk (`app/selection-bar-chunk.ts`), the motto line (`app/Motto.svelte`, Motto 2026-11-20) only through
// its lazy `motto` chunk (`app/motto-chunk.ts`), the full error messages
// (`commands/messages.ts`; the shell keeps `notice-messages.ts`, M5d R-S3) only through the lazy `messages` chunk, the copy step of
// duplicate tasks (`commands/duplicate-step.ts` with `model/duplicate.ts`, O1 = B) only through the lazy `duplicate` chunk
// (`commands/duplicate-chunk.ts`), convert's step (`commands/convert-step.ts` with `model/note.ts`, notes) only through the
// lazy `convert` chunk (`commands/convert-chunk.ts`), the list set forms' step (`commands/list-set-step.ts` with
// `model/list-set.ts`, list multi-selection) only through the lazy `list-set` chunk (`commands/list-set-chunk.ts`), the
// goal commands' step (`commands/goal-step.ts` with `model/goal-edit.ts`) only through the lazy `goal-step` chunk
// (`commands/goal-chunk.ts`) and the goal numbers (`model/goal-math.ts`) only through it or the `goals` chunk, the
// trash commands' steps (`commands/trash-step.ts` with `model/trash.ts`) and `task.deleteRepeat`'s step
// (`commands/repeat-delete-step.ts`) only through the lazy `rare-steps` chunk (`commands/rare-steps-chunk.ts`), the
// UUIDv5 with its SHA-1 (`core/uuid5.ts`) only through the lazy `uuid5` chunk (`core/uuid5-chunk.ts`), a language's
// catalogue (`core/i18n/catalogs/`) only through its lazy `i18n-<code>` chunk (`core/i18n/index.ts`), the pages beside the
// calendar (`features/life/`, `lib/life/`, ADR 0097) only through the lazy `life` chunk (`app/life-chunk.ts`), the
// questions of the commands that always ask first
// (`commands/questions.ts`) only through the lazy `questions` chunk (`commands/questions-chunk.ts`), the TickTick import's client, wording and undo step (`lib/imports/`, `commands/import-step.ts`) only through the lazy `import` and `ImportSection` chunks (`commands/import-chunk.ts`, `SettingsScreen`), the AI assistants' client, catalogue, Settings section and steps (`lib/assistants/`, `features/assistants/`, `commands/assistants-step.ts`) only through the lazy `assistants`, `assistants-client`, `assistants-words` and `assistants-step` chunks (`app/assistants-chunk.ts`, `commands/assistants-chunk.ts`), the consent route's host and page (`app/ConnectHost.svelte`, `features/assistants/ConsentPage.svelte`) only through the lazy `consent` chunk (`Shell`); the service worker's modules
// (`src/sw/`, M5c R17) never reach the app at all. Reads the hidden sourcemaps
// of the entry and of the `ui` chunk it loads statically (`build.sourcemap: "hidden"` in
// vite.config.ts). It also checks the built service worker, `dist/app/sw.js`: present, and a classic
// script (no `import` / `export` statement: a service worker registered without `type: "module"`
// cannot run one). Run by `pnpm size`, after `pnpm build`.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseAst } from "rolldown/parseAst";

const DIST = join(dirname(dirname(fileURLToPath(import.meta.url))), "dist");
const ASSETS = join(DIST, "assets");
const SW = join(DIST, "app", "sw.js");

/** Editor modules (TipTap, ProseMirror) among a sourcemap's `sources`. */
export function editorSources(/** @type {string[]} */ sources) {
  return sources.filter((s) => /(^|\/)(@tiptap\/|prosemirror-)/.test(s));
}

/** Temporal polyfill modules among a sourcemap's `sources`. */
export function temporalSources(/** @type {string[]} */ sources) {
  return sources.filter((s) => /(^|\/)temporal-polyfill\//.test(s));
}

/** Floating UI modules among a sourcemap's `sources` (a lazy chunk of its own, `ui/position.ts`). */
export function floatingSources(/** @type {string[]} */ sources) {
  return sources.filter((s) => /(^|\/)@floating-ui\//.test(s));
}

/** MiniSearch modules among a sourcemap's `sources`. */
export function minisearchSources(/** @type {string[]} */ sources) {
  return sources.filter((s) => /(^|\/)minisearch\//.test(s));
}

/**
 * The palette's modules (`features/palette/`) and the fuzzy matcher only it uses (`search/fuzzy.ts`,
 * reached by deep import: the `search/index.ts` barrel does not re-export it) among a sourcemap's
 * `sources`.
 */
export function paletteSources(/** @type {string[]} */ sources) {
  return sources.filter((s) => /src\/lib\/features\/palette\//.test(s) || s.endsWith("src/lib/search/fuzzy.ts"));
}

/**
 * The settings screen's modules (`features/account/`, except the account menu the top bar shows and
 * the barrel that exports only it) among a sourcemap's `sources`.
 */
export function settingsSources(/** @type {string[]} */ sources) {
  return sources.filter(
    (s) => /src\/lib\/features\/account\//.test(s) && !s.endsWith("/AccountMenu.svelte") && !s.endsWith("/account/index.ts"),
  );
}

/** The sign-in screens' modules (`features/auth/`) among a sourcemap's `sources`. */
export function authSources(/** @type {string[]} */ sources) {
  return sources.filter((s) => /src\/lib\/features\/auth\//.test(s));
}

/** The welcome tour's modules (`features/onboarding/`, onboarding spec) among a sourcemap's `sources`. */
export function onboardingSources(/** @type {string[]} */ sources) {
  return sources.filter((s) => /src\/lib\/features\/onboarding\//.test(s));
}

/** The goal page's modules (`features/goals/`, goals spec §8) among a sourcemap's `sources`. */
export function goalsSources(/** @type {string[]} */ sources) {
  return sources.filter((s) => /src\/lib\/features\/goals\//.test(s));
}

/** The trash panel's modules (`features/trash/`) among a sourcemap's `sources`. */
export function trashSources(/** @type {string[]} */ sources) {
  return sources.filter((s) => /src\/lib\/features\/trash\//.test(s));
}

/**
 * The task editor's modules among a sourcemap's `sources`: the editor, its date panel (`SchedulePanel`,
 * `schedule/`), the subtask list, the tag field, and the date and time fields only they use
 * (`ui/MonthGrid`, `ui/TimeField`; the palette's date picker imports `MonthGrid` by path).
 */
export function taskEditorSources(/** @type {string[]} */ sources) {
  return sources.filter((s) =>
    /src\/lib\/(widgets\/(TaskEditor\.svelte|SchedulePanel\.svelte|SubtaskList\.svelte|TagField\.svelte|schedule\/)|ui\/(TimeField|MonthGrid)\.svelte)/.test(s),
  );
}

/** The list picker among a sourcemap's `sources`. */
export function listPickerSources(/** @type {string[]} */ sources) {
  return sources.filter((s) => s.endsWith("src/lib/widgets/ListPicker.svelte"));
}

/** The push chunk's modules (`lib/push/`, `model/notifications-effects.ts`) among a sourcemap's `sources`. */
export function pushSources(/** @type {string[]} */ sources) {
  return sources.filter((s) => /src\/lib\/(push\/|model\/notifications-effects\.ts$)/.test(s));
}

/**
 * The attachments chunk's modules (M5d R-S1) among a sourcemap's `sources`: `lib/blob/` but `name.ts`
 * (the device store's name, which the account controller's wipe needs), the controller's effects
 * (`model/attachments-effects.ts`) and the attachment helpers (`model/attachment.ts`: `classify`,
 * `markdownFor`, `fits`, the reference scan) and the CREATE builder (`model/attachment-create.ts`, which
 * `attachment.create` reaches through `ctx.attachments.mutation`).
 */
export function blobSources(/** @type {string[]} */ sources) {
  return sources.filter((s) => /src\/lib\/(blob\/(?!name\.ts$)|model\/attachments-effects\.ts$|model\/attachment(-create)?\.ts$)/.test(s));
}

/**
 * The lazy parts of the sidebar and the calendar (M5c R1) among a sourcemap's `sources`: the tree keys
 * (`features/sidebar/tree-keys.ts`), the sidebar's outside drop zone (`features/sidebar/outside-zone.ts`, notes 2026-11-21), `widgets/TagGroupRow.svelte`, `features/calendar/Draft.svelte` and the
 * calendar's rubber band (`features/calendar/band.ts`, multi-selection §6.2) with its group drag ghosts
 * (`features/calendar/GroupGhost.svelte`, §6.1), the sidebar's inline drafts (`features/sidebar/TaskDraft.svelte`,
 * `ListDraft.svelte`, Motto 2026-11-20), the sidebar's goal rows (`features/sidebar/GoalRows.svelte`, ADR 0070), the month label's dropdown (`features/calendar/MonthMenu.svelte`, UX polish 4), the
 * task menu of a calendar card or bar (`features/calendar/TaskMenu.svelte`, owner 2026-11-22), the night strip's UI
 * (`features/calendar/night/`: `night.ts`, `NightStrip`, `NightChips`, `NightGutter`, `night-counts.ts`; hide the night,
 * spec 2026-11-30 §10), a popover's place in the Tab order (`ui/tab-order.ts`, owner 2026-11-22), the tooltip
 * (`ui/tooltip.ts`, spec 2026-11-30-tooltips) and the menu with its icons (`ui/Menu.svelte`, `widgets/CommandMenuView.svelte`,
 * `widgets/menu-icons.ts`, context menus 2026-12-20).
 */
export function lazyPartSources(/** @type {string[]} */ sources) {
  return sources.filter((s) =>
    /src\/lib\/(features\/sidebar\/(tree-keys\.ts|outside-zone\.ts|TaskDraft\.svelte|ListDraft\.svelte|GoalRows\.svelte)|widgets\/TagGroupRow\.svelte|features\/calendar\/(Draft\.svelte|band\.ts|GroupGhost\.svelte|MonthMenu\.svelte|TaskMenu\.svelte|night\/(night\.ts|Night(Strip|Chips|Gutter)\.svelte|night-counts\.ts))|ui\/(tab-order|tooltip)\.ts|ui\/Menu\.svelte|widgets\/(CommandMenuView\.svelte|menu-icons\.ts))$/.test(s),
  );
}

/** The selection bar (`app/SelectionBar.svelte`, multi-selection §8) among a sourcemap's `sources`. */
export function selectionBarSources(/** @type {string[]} */ sources) {
  return sources.filter((s) => s.endsWith("src/app/SelectionBar.svelte"));
}

/** The motto line (`app/Motto.svelte`, Motto 2026-11-20) among a sourcemap's `sources`. */
export function mottoSources(/** @type {string[]} */ sources) {
  return sources.filter((s) => s.endsWith("src/app/Motto.svelte"));
}

/** The top bar's theme window and its picker (`app/ThemeWindow.svelte`, `widgets/ThemePicker.svelte`, themes spec). */
export function themeWindowSources(/** @type {string[]} */ sources) {
  return sources.filter((s) => s.endsWith("src/app/ThemeWindow.svelte") || s.endsWith("src/lib/widgets/ThemePicker.svelte"));
}

/**
 * The editor's attachments chunk (M5d A28) among a sourcemap's `sources`: `widgets/editor/attachments/`
 * (the nodes, their views, paste and drop, the image sizes), which reaches the app only through the
 * lazy `attachments` chunk the editor chunk loads (its port's types are imported type-only).
 */
export function attachmentsUiSources(/** @type {string[]} */ sources) {
  return sources.filter((s) => /src\/lib\/widgets\/editor\/attachments\//.test(s));
}

/**
 * The full table of error messages (`commands/messages.ts`, M5d R-S3) among a sourcemap's `sources`: the
 * shell keeps only `commands/notice-messages.ts`; the full one is a lazy chunk (the settings screen, the
 * sign-in screens, `CodeStep`, and `account.unlink`'s dynamic import).
 */
export function authMessagesSources(/** @type {string[]} */ sources) {
  return sources.filter((s) => s.endsWith("src/lib/commands/messages.ts"));
}

/**
 * The copy step of duplicate tasks (O1 = B, pre-flight F1, F5) among a sourcemap's `sources`: the step
 * (`commands/duplicate-step.ts`) and the copy builder it alone imports (`model/duplicate.ts`), which reach
 * the app only through the lazy `duplicate` chunk (`commands/duplicate-chunk.ts`); `defs/task.ts` imports
 * their types only.
 */
export function duplicateSources(/** @type {string[]} */ sources) {
  return sources.filter((s) => /src\/lib\/(commands\/duplicate-step|model\/duplicate)\.ts$/.test(s));
}

/**
 * Convert's step (notes) among a sourcemap's `sources`: the step (`commands/convert-step.ts`) and the notes
 * invariant's builder it alone imports (`model/note.ts`), which reach the app only through the lazy `convert`
 * chunk (`commands/convert-chunk.ts`).
 */
export function convertSources(/** @type {string[]} */ sources) {
  return sources.filter((s) => /src\/lib\/(commands\/convert-step|model\/note)\.ts$/.test(s));
}

/**
 * The list set forms' step (list multi-selection, ADR 0039) among a sourcemap's `sources`: the step
 * (`commands/list-set-step.ts`) and the builders it alone imports (`model/list-set.ts`), which reach the app only
 * through the lazy `list-set` chunk (`commands/list-set-chunk.ts`).
 */
export function listSetSources(/** @type {string[]} */ sources) {
  return sources.filter((s) => /src\/lib\/(commands\/list-set-step|model\/list-set)\.ts$/.test(s));
}

/**
 * The goal commands' step (goals spec §8) among a sourcemap's `sources`: the step (`commands/goal-step.ts`), the
 * builders and read rule it imports (`model/goal-edit.ts`), which reach the app only through the lazy `goal-step` chunk
 * (`commands/goal-chunk.ts`), and the goal numbers (`model/goal-math.ts`), the `goals` chunk's.
 */
export function goalStepSources(/** @type {string[]} */ sources) {
  return sources.filter((s) => /src\/lib\/(commands\/goal-step|model\/goal-edit|model\/goal-math)\.ts$/.test(s));
}

/**
 * The rare command steps (shell cuts 2026-11-23) among a sourcemap's `sources`: the trash commands' steps
 * (`commands/trash-step.ts`) with the batch model they alone use in the shell (`model/trash.ts`) and
 * `task.deleteRepeat`'s step (`commands/repeat-delete-step.ts`), which reach the app only through the lazy
 * `rare-steps` chunk (`commands/rare-steps-chunk.ts`).
 */
export function rareStepsSources(/** @type {string[]} */ sources) {
  return sources.filter((s) => /src\/lib\/(commands\/(trash-step|repeat-delete-step|rare-steps)|model\/trash)\.ts$/.test(s));
}

/**
 * UUIDv5 and its SHA-1 (`core/uuid5.ts`, shell budget) among a sourcemap's `sources`: they reach the app only through
 * the lazy `uuid5` chunk (`core/uuid5-chunk.ts`).
 */
export function uuid5Sources(/** @type {string[]} */ sources) {
  return sources.filter((s) => s.endsWith("src/lib/core/uuid5.ts"));
}

/** The languages' catalogues (`core/i18n/catalogs/`, ADR 0098) among a sourcemap's `sources`: an English start loads none. */
export function catalogSources(/** @type {string[]} */ sources) {
  return sources.filter((s) => /src\/lib\/core\/i18n\/catalogs\//.test(s));
}

/** What the shell keeps of the pages beside the calendar (ADR 0097): their names, the settings' values and a record's mutation. */
const LIFE_IN_SHELL = /src\/lib\/life\/(?:pages|latest|mutations|preferences|domain\/currencies|records\/entries)\.ts$/;

/** Modules of the pages beside the calendar (`features/life/`, `lib/life/`) among a sourcemap's `sources`: a start on the calendar loads none. */
export function lifeSources(/** @type {string[]} */ sources) {
  return sources.filter((s) => /src\/lib\/(?:features\/)?life\/|node_modules\/@lucide\//.test(s) && !LIFE_IN_SHELL.test(s));
}

/**
 * The questions of the commands that always ask first (`commands/questions.ts`) among a sourcemap's `sources`:
 * they reach the app only through the lazy `questions` chunk (`commands/questions-chunk.ts`).
 */
export function questionsSources(/** @type {string[]} */ sources) {
  return sources.filter((s) => s.endsWith("src/lib/commands/questions.ts"));
}

/**
 * The TickTick import's modules (spec 2026-11-22 §10) among a sourcemap's `sources`: `lib/imports/` (the HTTP client and
 * the wording) and the undo's step (`commands/import-step.ts`), which reach the app only through the lazy `import`
 * chunk (`commands/import-chunk.ts`) and the lazy `ImportSection` chunk (the section itself is a `features/account`
 * module, so `settingsSources` fails it too). `defs/import.ts` and `import-chunk.ts` stay in the shell.
 */
export function importSources(/** @type {string[]} */ sources) {
  return sources.filter((s) => /src\/lib\/(imports\/|commands\/import-step\.ts$)/.test(s) && !s.endsWith(".test.ts"));
}

/**
 * Billing's UI modules (billing spec §5.4, ADR 0065) among a sourcemap's `sources`: `lib/billing/` (the client, Paddle.js's
 * loader, the export), `features/billing/` (the chip, the banner, the paywall, Settings → Plan) and the commands' step
 * (`commands/billing-step.ts`), which reach the app only through the lazy `billing-bar`, `billing` and `billing-step`
 * chunks. The access signal, the runner's refusal, `defs/billing.ts` and the loaders stay in the shell.
 */
export function billingSources(/** @type {string[]} */ sources) {
  return sources.filter((s) => /src\/lib\/(billing\/|features\/billing\/|commands\/billing-step\.ts$)/.test(s) && !s.endsWith(".test.ts"));
}

/**
 * The AI assistants' modules (AI assistants spec §6) among a sourcemap's `sources`: `lib/assistants/` (the client, the
 * catalogue, the marks), `features/assistants/` (Settings → AI assistants, the consent page) and the commands' step
 * (`commands/assistants-step.ts`), which reach the app only through the lazy `assistants`, `assistants-client`,
 * `assistants-words`, `assistants-step` and `consent` chunks. `defs/assistants.ts` and the loaders
 * (`commands/assistants-chunk.ts`, `app/assistants-chunk.ts`) stay in the shell.
 */
export function assistantsSources(/** @type {string[]} */ sources) {
  return sources.filter((s) => /src\/lib\/(assistants\/|features\/assistants\/|commands\/assistants-step\.ts$)/.test(s) && !s.endsWith(".test.ts"));
}

/**
 * The consent route's host (`app/ConnectHost.svelte`, AI assistants spec §1.2) among a sourcemap's `sources`: it and the
 * consent page reach the app only through the lazy `consent` chunk, which `Shell` imports when the route opens (the page,
 * `features/assistants/`, is `assistantsSources`'). The route's parse (`router.svelte.ts`) and the remembered request
 * (`connect-intent.ts`) stay in the shell.
 */
export function connectSources(/** @type {string[]} */ sources) {
  return sources.filter((s) => s.endsWith("src/app/ConnectHost.svelte"));
}

/** The service worker's modules (`src/sw/`) among a sourcemap's `sources`. */
export function swSources(/** @type {string[]} */ sources) {
  return sources.filter((s) => /(^|\/)src\/sw\//.test(s));
}

/** Three.js and landing-only mascot modules among a sourcemap's `sources`. */
export function landingMascotSources(/** @type {string[]} */ sources) {
  return sources.filter((s) => /(^|\/)(three\/|src\/landing\/)/.test(s));
}

const MODULE_SYNTAX = new Set(["ImportDeclaration", "ExportNamedDeclaration", "ExportDefaultDeclaration", "ExportAllDeclaration"]);

/**
 * Problems with the built service worker's code (undefined: the file is missing): empty, not
 * parseable, or holding an `import` / `export` statement (it must be a classic script).
 * @param {string | undefined} code
 * @returns {string[]}
 */
export function swBuildProblems(code) {
  if (code === undefined) return ["no dist/app/sw.js: run `pnpm build` first (the serviceWorker() plugin emits it)"];
  if (code.trim() === "") return ["dist/app/sw.js is empty"];
  let body;
  try {
    // Parsed as a module so that `import` / `export` statements parse and can be reported.
    body = /** @type {{ body: { type: string }[] }} */ (parseAst(code)).body;
  } catch (e) {
    return [`dist/app/sw.js does not parse: ${e instanceof Error ? e.message.split("\n")[0] : String(e)}`];
  }
  const found = body.filter((n) => MODULE_SYNTAX.has(n.type)).map((n) => n.type);
  return found.length === 0 ? [] : [`dist/app/sw.js is not a classic script: ${[...new Set(found)].join(", ")}`];
}

/**
 * The cover picker's modules (its facade `widgets/cover-picker.ts`, `widgets/cover/`) and the photos
 * client only it uses (`sync/photos.ts`) among a sourcemap's `sources`.
 */
export function coverPickerSources(/** @type {string[]} */ sources) {
  return sources.filter((s) => /src\/lib\/(widgets\/(cover\/|cover-picker\.ts$)|sync\/photos\.ts$)/.test(s));
}

/**
 * Problems with the entry chunk's sourcemaps: none found, an empty one (the check would be a
 * no-op), or editor, Temporal polyfill, MiniSearch, palette, settings, auth, trash, goal page, task editor, list
 * picker, cover picker, push, attachments effects, selection bar or service worker modules in it.
 * @param {{ name: string, sources: string[] }[]} maps
 * @returns {string[]}
 */
export function entryProblems(maps) {
  if (maps.length === 0) return ["no dist/assets/app-*.js.map or ui-*.js.map: run `pnpm build` first (sourcemaps must be on)"];
  return maps.flatMap(({ name, sources }) => {
    if (sources.length === 0) return [`${name}: the sourcemap lists no sources`];
    return [
      ...editorSources(sources).map((s) => `${name}: editor module in the entry chunk: ${s}`),
      ...temporalSources(sources).map((s) => `${name}: Temporal polyfill module in the entry chunk: ${s}`),
      ...minisearchSources(sources).map((s) => `${name}: MiniSearch module in the entry chunk: ${s}`),
      ...floatingSources(sources).map((s) => `${name}: Floating UI module in the entry chunk: ${s}`),
      ...paletteSources(sources).map((s) => `${name}: palette module in the entry chunk: ${s}`),
      ...settingsSources(sources).map((s) => `${name}: settings module in the entry chunk: ${s}`),
      ...authSources(sources).map((s) => `${name}: auth module in the entry chunk: ${s}`),
      ...trashSources(sources).map((s) => `${name}: trash module in the entry chunk: ${s}`),
      ...goalsSources(sources).map((s) => `${name}: goal page module in the entry chunk: ${s}`),
      ...onboardingSources(sources).map((s) => `${name}: welcome tour module in the entry chunk: ${s}`),
      ...taskEditorSources(sources).map((s) => `${name}: task editor module in the entry chunk: ${s}`),
      ...listPickerSources(sources).map((s) => `${name}: list picker module in the entry chunk: ${s}`),
      ...coverPickerSources(sources).map((s) => `${name}: cover picker module in the entry chunk: ${s}`),
      ...pushSources(sources).map((s) => `${name}: push module in the entry chunk: ${s}`),
      ...blobSources(sources).map((s) => `${name}: attachments effects module in the entry chunk: ${s}`),
      ...attachmentsUiSources(sources).map((s) => `${name}: editor attachments module in the entry chunk: ${s}`),
      ...lazyPartSources(sources).map((s) => `${name}: lazy sidebar or calendar part in the entry chunk: ${s}`),
      ...selectionBarSources(sources).map((s) => `${name}: selection bar module in the entry chunk: ${s}`),
      ...mottoSources(sources).map((s) => `${name}: motto module in the entry chunk: ${s}`),
      ...themeWindowSources(sources).map((s) => `${name}: theme window module in the entry chunk: ${s}`),
      ...authMessagesSources(sources).map((s) => `${name}: full error messages module in the entry chunk: ${s}`),
      ...duplicateSources(sources).map((s) => `${name}: duplicate tasks' copy step in the entry chunk: ${s}`),
      ...convertSources(sources).map((s) => `${name}: convert's step in the entry chunk: ${s}`),
      ...listSetSources(sources).map((s) => `${name}: the list set step in the entry chunk: ${s}`),
      ...goalStepSources(sources).map((s) => `${name}: the goal step or the goal numbers in the entry chunk: ${s}`),
      ...rareStepsSources(sources).map((s) => `${name}: the rare command steps in the entry chunk: ${s}`),
      ...uuid5Sources(sources).map((s) => `${name}: UUIDv5 and its SHA-1 in the entry chunk: ${s}`),
      ...catalogSources(sources).map((s) => `${name}: a language's catalogue in the entry chunk: ${s}`),
      ...lifeSources(sources).map((s) => `${name}: a module of the pages in the entry chunk: ${s}`),
      ...questionsSources(sources).map((s) => `${name}: ask-first questions in the entry chunk: ${s}`),
      ...importSources(sources).map((s) => `${name}: TickTick import module in the entry chunk: ${s}`),
      ...billingSources(sources).map((s) => `${name}: billing UI module in the entry chunk: ${s}`),
      ...assistantsSources(sources).map((s) => `${name}: AI assistants module in the entry chunk: ${s}`),
      ...connectSources(sources).map((s) => `${name}: consent route module in the entry chunk: ${s}`),
      ...swSources(sources).map((s) => `${name}: service worker module in the entry chunk: ${s}`),
      ...landingMascotSources(sources).map((s) => `${name}: landing 3D mascot / three module in the entry chunk: ${s}`),
    ];
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const names = (existsSync(ASSETS) ? readdirSync(ASSETS) : []).filter((f) => /^(app|ui)-.*\.js\.map$/.test(f));
  const maps = names.map((name) => ({
    name,
    sources: /** @type {{ sources: string[] }} */ (JSON.parse(readFileSync(join(ASSETS, name), "utf8"))).sources,
  }));
  const sw = existsSync(SW) ? readFileSync(SW, "utf8") : undefined;
  const problems = [...entryProblems(maps), ...swBuildProblems(sw)];
  for (const p of problems) console.error(`error ${p}`);
  if (problems.length) process.exit(1);
  console.log(`entry chunk has no editor, life page, Temporal polyfill, Floating UI, MiniSearch, palette, settings, auth, trash, goal page, task editor, list picker, cover picker, push, attachments effects, editor attachments, tree keys, tag group row, calendar draft, calendar band, calendar month menu, calendar task menu, calendar night strip, popover tab order, selection bar, full error messages, duplicate copy step, convert step, list set step, goal step, goal numbers, rare command steps, UUIDv5, ask-first questions, TickTick import, billing UI, AI assistants, consent route or service worker modules (${maps.map((m) => m.sources.length).join(", ")} sources); dist/app/sw.js is a classic script`);
}
