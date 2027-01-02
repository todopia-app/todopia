import { coveredElsewhere } from "./scripts/imports-covered.mjs";
import { VitestTimes } from "./scripts/test-times.mjs";
import { defineConfig } from "vitest/config";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { playwright } from "@vitest/browser-playwright";

// The Svelte plugin compiles `.svelte.ts` (runes). Under `src/` tests run in an environment that
// transforms for the Vite client environment, and the browser condition selects the client build
// of `svelte/reactivity`, so $state proxies and SvelteMap are real instead of SSR no-ops.
// `scripts/` tests are plain Node. idb refers to the IDB* classes as globals; fake-indexeddb
// provides them. What a hot path of the model, the store or the search costs is counted, not timed (`*.work.test.ts`,
// `test/js-work.ts`, ADR 0091). `pnpm test` runs the Node projects. DOM component tests (`*.browser.test.ts`, spec M2c §9.3) are the `browser`
// project: real headless Chromium through Playwright. The calendar's browser tests and the schedule panel's
// date and time fields (`ui/MonthGrid`, `ui/TimeField`) and the panel itself (`widgets/SchedulePanel`) also run in
// WebKit (`browser-webkit`, spec M3a §9.1, §10.1); `pnpm test:browser` runs both.
// Pre-bundled up front for every browser project: a dependency Vite discovers mid-run makes it
// re-optimise and reload, so the first run after a dependency change would see click timeouts.
// `browser-webkit` runs on a Mac only (`pnpm test:browser:webkit`: GitHub's in CI, or `make check-webkit`): Linux's WebKit
// (WebKitGTK) is not the Safari users run (ADR 0066, ADR 0091).
// The Chromium browser files that turn touch emulation on (CDP `Emulation.setTouchEmulationEnabled`): turned off again,
// it leaves Chromium on Linux (a CI runner, ADR 0066) at `hover: none` and `pointer: none` for the rest of the page, so
// every later file of the page loses its hover rules. They are their own project, `browser-touch`: their own page.
const TOUCH_EMULATION_FILES = ["src/lib/features/sidebar/Sidebar.browser.test.ts"];
// The mascot's real engine draws with WebGL, in software on a machine without a GPU (a CI runner), and a browser draws
// every page through one process: each of its frames held up those of the other files' pages, for seconds at times (a
// calendar at rest had not settled in 3 s, 2026-12-22). They are their own project, `browser-webgl`: their own browser.
const WEBGL_FILES = ["src/lib/mascot/engine.browser.test.ts"];
// Browser tests run with an English browser whatever the host's language (`navigator.languages` picks the UI language,
// ADR 0098), so the English baseline never depends on the machine.
const englishBrowser = () => playwright({ contextOptions: { locale: "en-US" } });

const browserOptimizeDeps = {
  include: [
    "three",
    "@tiptap/core",
    "@tiptap/extension-blockquote",
    "@tiptap/extension-bold",
    "@tiptap/extension-code",
    "@tiptap/extension-code-block",
    "@tiptap/extension-document",
    "@tiptap/extension-hard-break",
    "@tiptap/extension-heading",
    "@tiptap/extension-horizontal-rule",
    "@tiptap/extension-italic",
    "@tiptap/extension-link",
    "@tiptap/extension-list",
    "@tiptap/extension-paragraph",
    "@tiptap/extension-strike",
    "@tiptap/extension-table",
    "@tiptap/extension-text",
    "@tiptap/extensions",
    "@tiptap/markdown",
    "@tiptap/pm/history",
    "@tiptap/pm/state",
    "@tiptap/pm/tables",
    "@tiptap/suggestion",
    "marked",
    "minisearch",
    "pdfjs-dist/legacy/build/pdf.mjs",
  ],
};

// Coverage (TickTick import spec §12: 100 % of the feature): only the import's files are gated, each at 100 % in the
// project that tests them. The gate is a pair of runs (`pnpm test:coverage`), each naming its files with
// `--coverage.include`: the TypeScript in the `src` project, the Settings section in the `browser` project (a component
// is covered by its browser test). A threshold glob that no file of a run matches is not checked in that run.
const everything = { lines: 100, statements: 100, functions: 100, branches: 100 };

export default defineConfig({
  plugins: [svelte()],
  resolve: { conditions: ["browser"] },
  test: {
    // `scripts/check.sh`: half the cores of a laptop (ADR 0091); unset, Vitest's own default.
    ...(process.env.TP_TEST_WORKERS ? { maxWorkers: Number(process.env.TP_TEST_WORKERS) } : {}),
    // `scripts/check.sh` asks for each run's test times (scripts/test-times.mjs).
    reporters: process.env.TP_TIMES ? ["default", new VitestTimes()] : ["default"],
    coverage: {
      provider: "v8",
      reporter: ["text"],
      thresholds: {
        "src/lib/imports/**": everything,
        "src/lib/commands/import-*.ts": everything,
        "src/lib/features/account/ImportSection.svelte": everything,
      },
    },
    projects: [
      {
        extends: true,
        test: {
          name: "scripts",
          include: ["scripts/**/*.test.ts", "perf/**/*.test.ts", "test/exec-with-payload.test.ts"],
          // 5 s, the default, is too short for the slow tests (dependency-cruiser over the whole tree, a lazy chunk's
          // first import through Vite) while make check runs other jobs alongside. A timeout times nothing: the
          // tests that bound a duration say so with performance.now.
          testTimeout: 20_000,
          exclude: ["e2e/**", "test/fixtures/**", "node_modules/**"],
        },
      },
      {
        extends: true,
        test: {
          name: "src",
          environment: "./test/vitest-client-env.ts",
          testTimeout: 20_000,
          setupFiles: ["./test/setup-temporal.ts", "./test/setup-indexeddb.ts", "./test/setup-uuid5.ts"],
          include: ["src/**/*.test.ts", "test/*.test.ts"],
          exclude: [
            "e2e/**",
            "test/fixtures/**",
            "node_modules/**",
            "**/*.browser.test.ts",
            ...coveredElsewhere,
          ],
        },
      },
      {
        extends: true,
        optimizeDeps: browserOptimizeDeps,
        test: {
          name: "browser",
          setupFiles: ["./test/setup-temporal.ts", "./test/setup-uuid5.ts", "./test/setup-menu.ts"],
          // `expect.poll` waits for a condition (a lazy chunk, a decode), it times nothing: 1 s, the default, is too
          // short while make check runs the other browser files alongside.
          expect: { poll: { timeout: 5_000 } },
          include: ["src/**/*.browser.test.ts"],
          exclude: [...TOUCH_EMULATION_FILES, ...WEBGL_FILES, ...coveredElsewhere, "node_modules/**"],
          browser: {
            enabled: true,
            provider: englishBrowser(),
            headless: true,
            instances: [{ browser: "chromium" }],
          },
        },
      },
      {
        extends: true,
        optimizeDeps: browserOptimizeDeps,
        test: {
          name: "browser-touch",
          setupFiles: ["./test/setup-temporal.ts", "./test/setup-uuid5.ts", "./test/setup-menu.ts"],
          expect: { poll: { timeout: 5_000 } },
          include: TOUCH_EMULATION_FILES,
          browser: {
            enabled: true,
            provider: englishBrowser(),
            headless: true,
            instances: [{ browser: "chromium" }],
          },
        },
      },
      {
        extends: true,
        optimizeDeps: browserOptimizeDeps,
        test: {
          name: "browser-webgl",
          setupFiles: ["./test/setup-temporal.ts", "./test/setup-uuid5.ts", "./test/setup-menu.ts"],
          expect: { poll: { timeout: 5_000 } },
          include: WEBGL_FILES,
          browser: {
            enabled: true,
            provider: englishBrowser(),
            headless: true,
            instances: [{ browser: "chromium" }],
          },
        },
      },
      {
        extends: true,
        optimizeDeps: browserOptimizeDeps,
        test: {
          name: "browser-webkit",
          setupFiles: ["./test/setup-temporal.ts", "./test/setup-uuid5.ts", "./test/setup-menu.ts"],
          expect: { poll: { timeout: 5_000 } },
          include: [
            "src/lib/features/calendar/**/*.browser.test.ts",
            // The sidebar resize handle: pointer capture, the release and the double-click (2026-12-16) in both engines.
            "src/app/SidebarResizer.browser.test.ts",
            // The completion moment (2026-11-18): the rays' individual `rotate` and the flash on WebKit too.
            "src/lib/ui/Checkbox.browser.test.ts",
            "src/lib/ui/MonthGrid.browser.test.ts",
            // Themes (Paper round 2): the ring is a rect with the CSS `rx` and `pathLength`, both Safari risks.
            "src/lib/ui/ProgressRing.browser.test.ts",
            "src/lib/ui/TimeField.browser.test.ts",
            "src/lib/widgets/SchedulePanel.browser.test.ts",
            // Duplicate: the drag layer's ⌥ (copy mode, switchable mid-drag) in both engines.
            "src/lib/widgets/drag/drag.browser.test.ts",
            // M5b: the repeat section (spec §11.2: Chromium and WebKit).
            "src/lib/widgets/schedule/RepeatSection.browser.test.ts",
            // M5c: the reminders editor, the date panel's section and the settings section (spec §11.2: Chromium and WebKit).
            "src/lib/widgets/schedule/ReminderEditor.browser.test.ts",
            "src/lib/widgets/schedule/RemindersSection.browser.test.ts",
            "src/lib/features/account/RemindersSettings.browser.test.ts",
            "src/lib/features/account/SettingsScreen.browser.test.ts",
            // Task cover: the covered sidebar row's photo box and its states (spec task cover §4).
            "src/lib/widgets/TaskRow.cover.browser.test.ts",
            // Task cover: the picker (focus and Esc in WebKit's focus model, review I1).
            "src/lib/widgets/cover/CoverPicker.browser.test.ts",
            // M4b: the sidebar's tree scroll across a search (WebKit reports the hidden scroller's 0 as a scroll), plus split suites.
            "src/lib/features/sidebar/Sidebar*.browser.test.ts",
            // M5a: the trash panel's keys and focus survival (spec §11.1: Chromium and WebKit).
            "src/lib/features/trash/Trash.browser.test.ts",
            // Multi-selection §8: the selection bar's menus, focus and fixed layout (Chromium and WebKit).
            "src/app/SelectionBar.browser.test.ts",
            // M5d: the preview maker (WebKit may encode no WebP; EXIF orientation; OffscreenCanvas in a worker).
            "src/lib/blob/preview.browser.test.ts",
            // M5d (R-E1): the length of a dropped audio file, read by a real audio element.
            "src/lib/model/attachments-effects.browser.test.ts",
            // M5d: the voice player (WebKit decodes what it records: WebM / Opus from Safari 17, AAC in MP4).
            "src/lib/widgets/editor/attachments/Player.browser.test.ts",
          ],
          exclude: ["node_modules/**"],
          browser: {
            enabled: true,
            provider: englishBrowser(),
            headless: true,
            instances: [{ browser: "webkit" as const }],
          },
        },
      },
    ],
  },
});
