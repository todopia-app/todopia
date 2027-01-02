import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { rolldown } from "rolldown";
import type { Connect, Plugin } from "vite";
import { defineConfig } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import tailwindcss from "@tailwindcss/vite";
import { packDescriptors } from "./scripts/pack-descriptors.mjs";
import { siteOf } from "./src/lib/core/site";

// Deep links under /app/ (no file extension, HTML navigation) must serve the SPA shell, not the
// landing page; Caddy does the same in production (deploy/Caddyfile).
const appFallback: Connect.NextHandleFunction = (req, _res, next) => {
  const path = (req.url ?? "").split("?")[0] ?? "";
  if (
    req.method === "GET" &&
    path.startsWith("/app/") &&
    !/\.[^/]+$/.test(path) &&
    (req.headers.accept ?? "").includes("text/html")
  ) {
    req.url = "/app/index.html";
  }
  next();
};

// A static page outside /app/ (`/vs/ticktick`, `/alternatives`, `/privacy`) is its folder's index.html, answered without
// a redirect to the slash, as Caddy's `try_files {path} {path}/index.html` does; otherwise Vite would serve the landing.
const pageIndex =
  (root: string): Connect.NextHandleFunction =>
  (req, _res, next) => {
    const path = (req.url ?? "").split("?")[0] ?? "";
    if (req.method === "GET" && /^\/[a-z0-9/-]+[a-z0-9]$/.test(path) && !path.startsWith("/app")) {
      if (existsSync(resolve(root, `.${path}/index.html`))) req.url = `${path}/index.html${(req.url ?? "").slice(path.length)}`;
    }
    next();
  };

// Each site's own pages (ADR 0111): at Chill Planner's host (`http://chill.localhost:<port>` on a stand) `/` is
// `chill/index.html`, and a page it has under `chill/` comes before todopia's of the same name, as in deploy/Caddyfile.
const siteIndex =
  (root: string): Connect.NextHandleFunction =>
  (req, _res, next) => {
    const path = (req.url ?? "").split("?")[0] ?? "";
    const host = (req.headers.host ?? "").replace(/:\d+$/, "");
    if (req.method === "GET" && /^\/([a-z0-9/-]*[a-z0-9])?$/.test(path) && !path.startsWith("/app") && siteOf(host).key === "chill") {
      const page = `/chill${path === "/" ? "" : path}/index.html`;
      if (existsSync(resolve(root, `.${page}`))) req.url = page + (req.url ?? "").slice(path.length);
    }
    next();
  };

const appSpaFallback = (): Plugin => ({
  name: "app-spa-fallback",
  configureServer(server) {
    server.middlewares.use(appFallback);
    server.middlewares.use(siteIndex(import.meta.dirname));
    server.middlewares.use(pageIndex(import.meta.dirname));
  },
  configurePreviewServer(server) {
    server.middlewares.use(appFallback);
    server.middlewares.use(siteIndex(resolve(import.meta.dirname, "dist")));
    server.middlewares.use(pageIndex(resolve(import.meta.dirname, "dist")));
  },
});

// The service worker (M5c A22, R17): `src/sw/sw.ts` bundled alone by Rolldown into one minified
// classic script (IIFE: a worker registered without `type: "module"` cannot run `import`), served at
// `/app/sw.js` by the dev server and emitted as `dist/app/sw.js` on build, where `vite preview` and
// Caddy serve the file. Its scope is `/app/`; the path is stable, unhashed (the registration's URL).
const SW_ENTRY = resolve(import.meta.dirname, "src/sw/sw.ts");

async function bundleServiceWorker(): Promise<string> {
  const bundle = await rolldown({ input: SW_ENTRY, platform: "browser" });
  try {
    const { output } = await bundle.generate({ format: "iife", minify: true });
    return output[0].code;
  } finally {
    await bundle.close();
  }
}

const serviceWorker = (): Plugin => ({
  name: "service-worker",
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      if ((req.url ?? "").split("?")[0] !== "/app/sw.js") return next();
      bundleServiceWorker().then((code) => {
        res.setHeader("Content-Type", "text/javascript");
        res.setHeader("Cache-Control", "no-cache");
        res.end(code);
      }, next);
    });
  },
  async generateBundle() {
    this.emitFile({ type: "asset", fileName: "app/sw.js", source: await bundleServiceWorker() });
  },
});

// What pdf.js asks for by address, from its worker, only when a PDF leaves it out (own books, ADR 0114): character maps of the
// Asian scripts, the shapes of the standard fonts, the decoders of rare pictures. Under `/assets/`, for that directory's
// cache header; the version is in the path, since the names carry no hash.
const PDFJS = resolve(import.meta.dirname, "node_modules/pdfjs-dist");
const PDFJS_DATA = ["cmaps", "standard_fonts", "iccs", "wasm"];
const pdfjsFiles = () =>
  PDFJS_DATA.flatMap((directory) => readdirSync(resolve(PDFJS, directory)).map((name) => `${directory}/${name}`))
    // No WebAssembly runs under our Content-Security-Policy; its plain twins do. No script of a PDF is ever run.
    .filter((name) => !/\.wasm$|quickjs|LICENSE/.test(name));
const pdfjsBase = `assets/pdfjs-${(JSON.parse(readFileSync(resolve(PDFJS, "package.json"), "utf8")) as { version: string }).version}/`;
const pdfjsData = (): Plugin => ({
  name: "pdfjs-data",
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      const path = (req.url ?? "").split("?")[0] ?? "";
      const name = path.startsWith(`/${pdfjsBase}`) ? path.slice(pdfjsBase.length + 1) : "";
      if (!pdfjsFiles().includes(name)) return next();
      res.setHeader("Content-Type", name.endsWith(".js") ? "text/javascript" : "application/octet-stream");
      res.end(readFileSync(resolve(PDFJS, name)));
    });
  },
  generateBundle() {
    for (const name of pdfjsFiles()) this.emitFile({ type: "asset", fileName: pdfjsBase + name, source: readFileSync(resolve(PDFJS, name)) });
  },
});

// The editor chunk's modules: `widgets/editor/` and TipTap, ProseMirror, marked and linkify, except
// the GFM table chunk's own (`tables.ts`, `table-markdown.ts`, `table-controls.ts`, `@tiptap/extension-table`,
// `prosemirror-tables`) and the attachments chunk's (`attachments/`, M5d A28). A group, because the table chunk (imported by the editor chunk) shares
// TipTap and ProseMirror with it and the bundler would otherwise move them into a third, common
// chunk: its merging of common chunks into the importer is off for the whole build while the app
// entry has a top-level await (the Temporal polyfill). The group's chunk is named `editor-[hash].js`
// too, next to the tiny facade of `editor/index.ts` that re-exports it; size-limit's `editor-*.js`
// counts both, and the dynamic import preloads both in parallel.
const EDITOR_MODULES =
  /\/src\/lib\/widgets\/editor\/(?!tables\.ts|table-(?:markdown|controls)\.ts|attachments\/)|\/node_modules\/(?:@tiptap\/(?!extension-table|pm\/dist\/tables)|prosemirror-(?!tables)|orderedmap\/|rope-sequence\/|w3c-keyname\/|marked\/|linkifyjs\/)/;

// Injects `<link rel="preload" as="font">` for the bundled Inter Variable latin woff2 into built HTML
// entries so the browser starts fetching the primary UI font alongside CSS/JS instead of waiting
// for CSS parse (same-origin, CSP `default-src 'self'`, `crossorigin` required by font preloads).
const preloadSansFont = (): Plugin => ({
  name: "preload-sans-font",
  transformIndexHtml: {
    order: "post",
    handler(_html, ctx) {
      if (!ctx.bundle) return;
      const font = Object.keys(ctx.bundle).find((k) => /inter-latin-wght-normal-.*\.woff2$/.test(k));
      if (!font) return;
      return [{ tag: "link", attrs: { rel: "preload", as: "font", type: "font/woff2", crossorigin: "", href: `/${font}` }, injectTo: "head" }];
    },
  },
});

// The wire schema as text that compresses, not base64 (`scripts/pack-descriptors.mjs`).
const wireDescriptors = (): Plugin => ({
  name: "wire-descriptors",
  apply: "build",
  transform: {
    filter: { id: /\/core\/pb\/.*_pb\.ts$/ },
    handler: (code) => ({ code: packDescriptors(code), map: null }),
  },
});

// The Go server the dev and preview servers proxy to; the auth e2e suite points it at its own instance.
const apiTarget = process.env.TP_API_TARGET ?? "http://127.0.0.1:8180";
// The browser's Host goes on to the server as it came, as Caddy passes it: the server tells its sites apart by it
// (ADR 0111). Vite's short form of a proxy would put the target's host in its place.
const api = { target: apiTarget, changeOrigin: false };

/** The chunk prefix of each directory of the life pages. */
const LIFE_CHUNK: Record<string, string> = { today: "page", pages: "page", scenes: "scene", art: "scene", look: "look", reader: "reader" };

export default defineConfig({
  base: "/",
  plugins: [tailwindcss(), svelte(), appSpaFallback(), serviceWorker(), wireDescriptors(), preloadSansFont(), pdfjsData()],
  // Where `life/reading/pdf.ts` finds them.
  define: { __PDFJS_DATA__: JSON.stringify(`/${pdfjsBase}`) },
  server: {
    port: 5173,
    proxy: {
      "/api": api,
      "/sync": { ...api, ws: true },
      // The AI assistants' tools, their authorization server and its discovery documents (spec
      // 2026-12-13-ai-assistants-design.md §3.1); the consent page `/app/connect/<request>` is the app's.
      "/mcp": api,
      "/oauth": api,
      "/.well-known/oauth-authorization-server": api,
      "/.well-known/oauth-protected-resource": api,
    },
  },
  // The workers, ES module format, one file each for size-limit: the search index worker
  // (`src/lib/search/worker.ts`, MiniSearch) `assets/search-[hash].js`, the preview worker
  // (`src/lib/blob/preview-worker.ts`, M5d A13) `assets/preview-worker-[hash].js`; the app entry never
  // contains either (`scripts/check-entry.mjs`).
  worker: {
    format: "es",
    rollupOptions: {
      output: {
        entryFileNames: (chunk) =>
          (chunk.facadeModuleId ?? "").endsWith("/src/lib/blob/preview-worker.ts") ? "assets/preview-worker-[hash].js" : "assets/search-[hash].js",
      },
    },
  },
  build: {
    outDir: "dist",
    // Maps without a `sourceMappingURL` comment, read by `scripts/check-entry.mjs` (`pnpm size`);
    // deploy/release.sh leaves them out of a release.
    sourcemap: "hidden",
    rollupOptions: {
      input: {
        landing: resolve(import.meta.dirname, "index.html"),
        app: resolve(import.meta.dirname, "app/index.html"),
        privacy: resolve(import.meta.dirname, "privacy/index.html"),
        terms: resolve(import.meta.dirname, "terms/index.html"),
        refund: resolve(import.meta.dirname, "refund/index.html"),
        // The help pages (`/help/<topic>`): what the Calendars window links to (WORK_ACCOUNT_HELP, CALENDARS_HELP).
        "help-google-workspace": resolve(import.meta.dirname, "help/google-workspace/index.html"),
        "help-calendars": resolve(import.meta.dirname, "help/calendars/index.html"),
        // The compare pages (`/vs/<slug>`, `/alternatives`), written by `scripts/compare/generate.mjs`.
        alternatives: resolve(import.meta.dirname, "alternatives/index.html"),
        // The public assistants page (`/ai`), written by the same generator.
        ai: resolve(import.meta.dirname, "ai/index.html"),
        ...Object.fromEntries(
          readdirSync(resolve(import.meta.dirname, "vs")).map((slug) => [`vs-${slug}`, resolve(import.meta.dirname, `vs/${slug}/index.html`)]),
        ),
        // The guides (`/guides/<slug>`), written by the same generator.
        ...Object.fromEntries(
          readdirSync(resolve(import.meta.dirname, "guides")).map((slug) => [`guide-${slug}`, resolve(import.meta.dirname, `guides/${slug}/index.html`)]),
        ),
      },
      output: {
        entryFileNames: "assets/[name]-[hash].js",
        // Fourteen lazy chunks get fixed names that size-limit and `scripts/check-entry.mjs` rely on: the
        // editor (`widgets/editor/index.ts`, TipTap) is `assets/editor-[hash].js`, its GFM table chunk
        // (`widgets/editor/tables.ts`, loaded by the editor chunk) is `assets/tables-[hash].js`, its attachments
        // chunk (`widgets/editor/attachments/index.ts`, M5d A28) is `assets/attachments-[hash].js`, the sidebar's
        // search results (`features/sidebar/SearchResults.svelte`, M4b A22) are
        // `assets/sidebar-search-[hash].js`, the command palette with the cheat sheet
        // (`features/palette/index.ts`, M4c R14) is `assets/palette-[hash].js`, the settings screen,
        // the sign-in screens and the trash panel (M5a R1) are `assets/settings-[hash].js`,
        // `assets/auth-[hash].js` and `assets/trash-[hash].js`, the task editor with its date panel
        // (`widgets/task-editor.ts`, M5b R1) and the list picker (`widgets/list-picker.ts`) are
        // `assets/task-editor-[hash].js` and `assets/list-picker-[hash].js`, the push client
        // (`lib/push`, M5c R15) with the notifications controller's effects
        // (`model/notifications-effects.ts`, its only importer, loaded dynamically by
        // `model/notifications.svelte.ts`) is `assets/push-[hash].js`, the selection bar
        // (`app/SelectionBar.svelte`, multi-selection R13) is `assets/selection-bar-[hash].js`, the motto line
        // (`features/calendar/weather-chunk.ts`, the weather chip with the forecast store, loaded by `Calendar` only while the weather
        // is on) is `assets/weather-[hash].js`, the motto line (`app/Motto.svelte`, Motto 2026-11-20) is `assets/motto-[hash].js`, the attachments controller's effects
        // with `lib/blob` (`model/attachments-effects.ts`, loaded dynamically by `model/attachments.svelte.ts`,
        // M5d R-S1) is `assets/attachments-effects-[hash].js`, the copy step of duplicate tasks
        // (`commands/duplicate-step.ts`, loaded by `commands/duplicate-chunk.ts`, O1 = B) is
        // `assets/duplicate-[hash].js`, convert's step (`commands/convert-step.ts` with `model/note.ts`, loaded by
        // `commands/convert-chunk.ts`, notes) is `assets/convert-[hash].js`, the list set forms' step
        // (`commands/list-set-step.ts` with `model/list-set.ts`, loaded by `commands/list-set-chunk.ts`, list
        // multi-selection) is `assets/list-set-[hash].js`, the goal commands' step (`commands/goal-step.ts` with
        // `model/goal-edit.ts`, loaded by `commands/goal-chunk.ts`, goals spec §8) is `assets/goal-step-[hash].js` (the builders,
        // shared with the goal page's chunk, stay `assets/goal-edit-[hash].js`, the module's own name), the rare command steps (`commands/rare-steps.ts`: the trash commands' steps with
        // `model/trash.ts`, and `task.deleteRepeat`'s; loaded by `commands/rare-steps-chunk.ts`) is `assets/rare-steps-[hash].js`, UUIDv5 with its SHA-1 (`core/uuid5.ts`, loaded by `core/uuid5-chunk.ts`, the task-tag link id) is `assets/uuid5-[hash].js`, the questions of the commands that always
        // ask first (`commands/questions.ts`, loaded by `commands/questions-chunk.ts`) is `assets/questions-[hash].js`,
        // and the Temporal
        // polyfill (`src/app/main.ts` imports `temporal-polyfill/global` where the browser has no
        // Temporal) is `assets/temporal-[hash].js`, one file: named by its facade, not by
        // `manualChunks`, which leaves a tiny facade chunk and a second request. Other chunks keep
        // their own name.
        // Every module the app loads at start that a lazy chunk (the editor, the sidebar search) also
        // imports goes into one shared chunk, `assets/ui-[hash].js`, part of the shell: the bundler
        // never lets a lazy chunk import the app entry (which awaits the Temporal polyfill), and would
        // otherwise emit one common chunk per lazy chunk that the shell then loads as well.
        codeSplitting: {
          groups: [
            // Floating UI is lazy (`ui/position.ts` imports it on the first menu or popover, the app
            // preloads it when idle) and the editor's `@tiptap/suggestion` imports it statically: its
            // own group, claimed first, so the editor group does not absorb it (the dynamic import
            // would then load the whole editor chunk).
            // Keep Vite's tiny preload helpers (`preload-helper`, `modulepreload-polyfill`) out of the
            // app's `ui` chunk so the landing entry (`index.html`) never pulls in `ui-*.js` or `ui-*.css`.
            { name: "preload", test: /preload/, priority: 2 },
            // The legal pages' sheet (`landing/legal.css`) is shared by three script-free entries: its own chunk, so
            // those pages never load the app's `ui-*.js` / `ui-*.css`.
            { name: "legal", test: /\/src\/landing\/legal\.css/, priority: 2 },
            // The compare pages' sheet (`landing/compare.css`), shared by seven entries: its own chunk, for the same reason.
            { name: "compare", test: /\/src\/landing\/compare\.css/, priority: 2 },
            // The /ai page's sheet (`landing/ai.css`, which inlines compare.css): its own chunk, so the compare pages never load its rules.
            // The /ai page's script (`landing/ai.ts`) is no group: a single page's entry is its own chunk (`ai-[hash].js`, `.size-limit.json`
            // "ai page"), and a group would claim `stats` and drag it into that chunk. Its `stats` import stays in page-scripts.
            { name: "ai-sheet", test: /\/src\/landing\/ai\.css/, priority: 2 },
            // The landing's page scripts that the compare pages run too (the visit's touch, the loops, Lifetime's live price) and the compare
            // pages' entry: shared by eight entries, so their own chunk, or the `ui` group would claim them and those
            // pages would load the app's `ui-*.js` / `ui-*.css`. Priority 1, below `tracker`: a group takes its modules'
            // dependencies, and `lib/stats` must stay in the tracker chunk the app also loads. `.size-limit.json` "page scripts".
            { name: "page-scripts", test: /\/src\/landing\/(?:stats|loops|compare|founding-live|founding-ladder)\.ts$/, priority: 1 },
            // The live demo's window (`landing/features.ts`), on the landing and on the comparisons that have it: its own chunk, or
            // those would load the landing's whole script with its mascot. `.size-limit.json` "landing demo".
            { name: "landing-demo", test: /\/src\/landing\/(?:features|demo-frame|reveal|season|settle|still)\.ts$/, priority: 1 },
            // The first-party tracker (`lib/stats`, funnel analytics spec §5.3): shared by the landing, the app's lazy stats
            // chunk and the auth screens; its own chunk so the landing never loads `ui-*.js`. `.size-limit.json` "tracker".
            { name: "tracker", test: /\/src\/lib\/stats\//, priority: 2 },
            { name: "floating", test: /\/node_modules\/@floating-ui\//, priority: 1 },
            { name: "ui", tags: ["$initial"], minShareCount: 2 },
            // The life pages (ADR 0097): what two of them share (the kit of small pieces, the domain, the icons) is one chunk,
            // not one per icon: a start on Today asked for 90 files of a few hundred bytes. A page, a scene, a look and a
            // language stay chunks of their own.
            // The forms of Money, also opened from ⌘K (`LifeOverlays`), stay out of it: Today has no use for them. Without what they import, or the planner would go along.
            { name: "life-money", test: /\/src\/lib\/features\/life\/pages\/money\//, minShareCount: 2, priority: 1, includeDependenciesRecursively: false },
            // The life areas' signs are on a goal too (`features/goals/GoalIcon.svelte`), whose chunk every start of the calendar
            // preloads: with lucide's own base a chunk of their own, or the whole kit would come with them.
            { name: "area-signs", test: /\/@lucide\/svelte\/dist\/(?!icons\/|aliases\/)|\/@lucide\/svelte\/dist\/icons\/(?:flag|footprints|heart|house|leaf|eighth-notes|piggy-bank|rocket)\.svelte/, priority: 1, includeDependenciesRecursively: false },
            { name: "life-kit", test: /\/node_modules\/@lucide\/svelte\/|\/src\/lib\/(?:features\/)?life\/(?!words\/|scenes\/|look\/|reader\/|reading\/(?!types)|art\/(?:[Ll]ake|photos))/, minShareCount: 2 },
            // What reads a book's file (own books, ADR 0114): shared by the reader and by the shelf when a file is added, in no page's start.
            { name: "life-reading", test: /\/src\/lib\/life\/reading\/(?!types|pdf)/, minShareCount: 2 },
            // The menu (`widgets/command-menu-chunk.ts`): `ui/Menu`, its filling from commands and the actions' icons, shared with the
            // task editor (the flag), its repeat and reminder menus and the goal's history: one chunk, not one per module.
            // `.size-limit.json` "menu".
            { name: "menu", test: /\/src\/lib\/(?:ui\/Menu\.svelte|widgets\/(?:CommandMenuView\.svelte|menu-icons\.ts))/ },
            // The settings rows (settings polish 2026-11-21): shared by the settings chunk and its lazy Reminders and
            // Storage sections, one chunk instead of one per component (each would also add a preload-map entry to the shell).
            { name: "settings-rows", test: /\/src\/lib\/features\/account\/(Row|Group|Switch)\.svelte/ },
            // The theme picker (themes spec): shared by the top bar's theme window and Settings → Appearance, one chunk.
            { name: "theme-picker", test: /\/src\/lib\/widgets\/ThemePicker\.svelte/ },
            // The TickTick import's client and wording (`lib/imports/`): shared by the Import section's chunk and the undo's
            // step (`commands/import-step.ts`), one chunk with a name of ours, `.size-limit.json` "import".
            { name: "import-shared", test: /\/src\/lib\/imports\// },
            // The weather client (`lib/weather/client.ts`): shared by the weather chunk and Settings → Weather. Its own name, so it
            // stays out of the `client-*.js` glob of "attachments effects" (the blob client); `.size-limit.json` "weather client".
            { name: "forecast-client", test: /\/src\/lib\/weather\/client\.ts$/ },
            // Billing (billing spec §5.4): the client (`lib/billing/api.ts`, with `features/billing/purchase.ts`), shared by the paywall's chunk and the commands' step
            // (`commands/billing-step.ts`, which holds the export), one small chunk; the bar (the trial chip, the expired banner,
            // the hosts of the paywall and the Lifetime offer and the words both they and the paywall use, `plan-text.ts`), loaded whenever billing is on,
            // its own. `.size-limit.json` "billing" counts the paywall with the client, "billing export" the step, "billing bar"
            // the bar.
            { name: "billing-api", test: /\/src\/lib\/(?:billing\/(?:api|session)|features\/billing\/purchase)\.ts$/ },
            { name: "billing-bar", test: /\/src\/lib\/features\/billing\/(?:bar\.ts|TrialChip\.svelte|ExpiredBanner\.svelte|PaywallHost\.svelte|OfferHost\.svelte|plan-text\.ts)/ },
            // AI assistants (AI assistants spec §6): the client (`lib/assistants/client.ts`), shared by Settings → AI assistants'
            // chunk and the commands' step (`commands/assistants-step.ts`), one chunk with a name of ours (a default name,
            // `client-*.js`, would join the glob of "attachments effects"); `.size-limit.json` "settings assistants" counts the
            // section, the client and the step.
            { name: "assistants-client", test: /\/src\/lib\/assistants\/client\.ts$/ },
            // The assistants' marks and words (`lib/assistants/marks.ts`, `features/assistants/words.ts`): shared by Settings →
            // AI assistants' chunk and the consent route's (`consent-[hash].js`), one chunk with a name of ours (a default name,
            // `words-*.js`, would be in neither glob); `.size-limit.json` "settings assistants" and "connect" count it.
            { name: "assistants-words", test: /\/src\/lib\/assistants\/marks\.ts$|\/src\/lib\/features\/assistants\/words\.ts$/ },
            { name: "editor", test: EDITOR_MODULES },
            // The 3D theme mascot's core (`src/lib/mascot/` excl. lazy themes + `three`), shared by the landing's hero and the
            // app's top bar, loads lazily on both. Non-default themes stay in per-theme lazy chunks so the default mascot
            // mounts first with minimal JS. `.size-limit.json` "mascot".
            {
              name: "mascot-core",
              test: /\/(src\/lib\/mascot\/(?!themes\/(?!default\.ts$|index\.ts$))|node_modules\/three\/)/,
            },
          ],
        },
        // A sheet of the life pages wears its directory's prefix as its chunk does: `Halloween-*.css` and the theme's own
        // `halloween-*.css` are one name on a Mac's disk.
        assetFileNames: (asset) => {
          // pdf.js' worker: `.js`, so that it is packed and typed as every other script.
          if (asset.names[0] === "pdf.worker.min.mjs") return "assets/pdf-worker-[hash].js";
          const life = asset.originalFileNames.map((file) => /src\/lib\/features\/life\/(today|pages|scenes|art|look|reader)\//.exec(file)?.[1]).find(Boolean);
          return life !== undefined && asset.names[0]?.endsWith(".css") ? `assets/life-${LIFE_CHUNK[life]}-[name]-[hash][extname]` : "assets/[name]-[hash][extname]";
        },
        chunkFileNames: (chunk) => {
          const facade = chunk.facadeModuleId ?? "";
          // A language's catalogue (`core/i18n/catalogs/<code>.ts`, ADR 0098), loaded at start for that language only.
          const language = /\/src\/lib\/core\/i18n\/catalogs\/([a-z]+)\.ts$/.exec(facade)?.[1];
          if (language !== undefined) return `assets/i18n-${language}-[hash].js`;
          // The pages beside the calendar (`features/life/`, ADR 0097): a page, a theme's picture and its dress each have a
          // prefix of their own, so that no glob of `.size-limit.json` takes `goals-*`, `paper-*` or `moments-*` for another's.
          const life = /\/src\/lib\/features\/life\/(today|pages|scenes|art|look|reader)\//.exec(facade)?.[1];
          if (life !== undefined) return `assets/life-${LIFE_CHUNK[life]}-[name]-[hash].js`;
          if (facade.endsWith("/src/lib/life/reading/pdf.ts")) return "assets/life-pdf-[hash].js";
          const words = /\/src\/lib\/life\/words\/([a-z]{2})\//.exec(facade)?.[1];
          if (words !== undefined) return `assets/life-words-${words}-[name]-[hash].js`;
          const mascotThemeMatch = /\/src\/lib\/mascot\/themes\/([a-z0-9-]+)\.ts$/.exec(facade);
          if (mascotThemeMatch && mascotThemeMatch[1] !== "default" && mascotThemeMatch[1] !== "index") {
            return `assets/mascot-theme-${mascotThemeMatch[1]}-[hash].js`;
          }
          if (facade.endsWith("/src/lib/widgets/editor/index.ts")) return "assets/editor-[hash].js";
          if (facade.endsWith("/src/lib/widgets/editor/tables.ts")) return "assets/tables-[hash].js";
          if (facade.endsWith("/src/lib/widgets/editor/attachments/index.ts")) return "assets/attachments-[hash].js";
          if (facade.endsWith("/src/lib/features/sidebar/SearchResults.svelte")) return "assets/sidebar-search-[hash].js";
          if (facade.endsWith("/src/lib/features/palette/index.ts")) return "assets/palette-[hash].js";
          if (facade.endsWith("/src/lib/features/account/settings-screen.ts")) return "assets/settings-[hash].js";
          if (facade.endsWith("/src/lib/features/auth/index.ts")) return "assets/auth-[hash].js";
          if (facade.endsWith("/src/lib/features/trash/index.ts")) return "assets/trash-[hash].js";
          // The goal page (goals spec §8, `app/goal-chunk.ts`).
          if (facade.endsWith("/src/lib/features/goals/index.ts")) return "assets/goals-[hash].js";
          if (facade.endsWith("/src/lib/widgets/task-editor.ts")) return "assets/task-editor-[hash].js";
          if (facade.endsWith("/src/lib/widgets/list-picker.ts")) return "assets/list-picker-[hash].js";
          if (facade.endsWith("/src/lib/widgets/cover-picker.ts")) return "assets/cover-picker-[hash].js";
          // The calendar's night strip (hide the night, spec 2026-11-30 §10; `features/calendar/night-chunk.ts`).
          if (facade.endsWith("/src/lib/features/calendar/night/night.ts")) return "assets/night-[hash].js";
          if (facade.endsWith("/src/lib/features/calendar/weather-chunk.ts")) return "assets/weather-[hash].js";
          if (facade.endsWith("/src/app/SelectionBar.svelte")) return "assets/selection-bar-[hash].js";
          if (facade.endsWith("/src/app/Motto.svelte")) return "assets/motto-[hash].js";
          // The top bar's goals (`app/PinnedGoals.svelte`, ADR 0090).
          if (facade.endsWith("/src/app/PinnedGoals.svelte")) return "assets/pinned-goals-[hash].js";
          if (facade.endsWith("/src/app/demo/index.ts")) return "assets/demo-[hash].js";
          if (facade.endsWith("/src/app/demo/scenes/index.ts")) return "assets/scenes-[hash].js";
          if (facade.endsWith("/src/app/ThemeWindow.svelte")) return "assets/theme-window-[hash].js";
          if (facade.endsWith("/src/lib/features/onboarding/index.ts")) return "assets/onboarding-[hash].js";
          if (facade.endsWith("/src/lib/model/notifications-effects.ts")) return "assets/push-[hash].js";
          if (facade.endsWith("/src/lib/model/attachments-effects.ts")) return "assets/attachments-effects-[hash].js";
          if (facade.endsWith("/src/lib/commands/duplicate-step.ts")) return "assets/duplicate-[hash].js";
          if (facade.endsWith("/src/lib/commands/convert-step.ts")) return "assets/convert-[hash].js";
          if (facade.endsWith("/src/lib/commands/list-set-step.ts")) return "assets/list-set-[hash].js";
          if (facade.endsWith("/src/lib/commands/goal-step.ts")) return "assets/goal-step-[hash].js";
          if (facade.endsWith("/src/lib/commands/rare-steps.ts")) return "assets/rare-steps-[hash].js";
          if (facade.endsWith("/src/lib/core/uuid5.ts")) return "assets/uuid5-[hash].js";
          if (facade.endsWith("/src/lib/commands/questions.ts")) return "assets/questions-[hash].js";
          if (facade.endsWith("/src/lib/features/billing/index.ts")) return "assets/billing-[hash].js";
          if (facade.endsWith("/src/lib/features/billing/billing-checkout.ts")) return "assets/billing-checkout-[hash].js";
          if (facade.endsWith("/src/lib/features/billing/LifetimeOffer.svelte")) return "assets/billing-offer-[hash].js";
          if (facade.endsWith("/src/lib/commands/billing-step.ts")) return "assets/billing-step-[hash].js";
          if (facade.endsWith("/src/lib/features/assistants/index.ts")) return "assets/assistants-[hash].js";
          if (facade.endsWith("/src/lib/commands/assistants-step.ts")) return "assets/assistants-step-[hash].js";
          // The consent route (`app/ConnectHost.svelte` with `features/assistants/ConsentPage.svelte`, AI assistants spec §1.2):
          // not `connect-*`, the glob would also take `model/connect-result`'s own chunk.
          if (facade.endsWith("/src/app/ConnectHost.svelte")) return "assets/consent-[hash].js";
          // The preview renderer on the page (no worker): not `preview-worker-*`, the worker's own file.
          if (facade.endsWith("/src/lib/blob/preview-worker.ts")) return "assets/preview-render-[hash].js";
          if (facade.includes("/node_modules/temporal-polyfill/")) return "assets/temporal-[hash].js";
          if (facade.includes("/node_modules/@floating-ui/dom/")) return "assets/floating-[hash].js";
          return "assets/[name]-[hash].js";
        },
      },
    },
  },
});
