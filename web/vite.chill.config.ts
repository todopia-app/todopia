import { resolve } from "node:path";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { defineConfig } from "vite";
import { fileOf } from "./scripts/chill/render.mjs";
import { LANGUAGES } from "./scripts/chill/words.mjs";

// The page of chillplanner.com (`src/landing-chill/AGENTS.md`), built apart from todopia.app's: its live pieces are parts of the
// app, and in one build with it they would pull the app's shared chunks into the page and the page's needs into the app's. All of
// it lies in `dist/chill/`; its host answers `/` with `chill/index.html` and `/de` with `chill/de/index.html`, and what the page
// asks for is at `/chill/page/`. `pnpm dev` needs none of this: the page is at `/chill/` there.
const web = import.meta.dirname;

export default defineConfig({
  publicDir: false,
  plugins: [svelte()],
  build: {
    // `chill/index.html` becomes `dist/chill/index.html`; the app's build, which empties `dist/`, goes first (`package.json`).
    outDir: "dist",
    emptyOutDir: false,
    // Not `assets`: that is the app's folder on the same host.
    assetsDir: "chill/page",
    assetsInlineLimit: 0,
    rollupOptions: {
      // The page in each language, and the frame of its first screen: Today playing by itself (`src/app/demo/day`).
      input: { ...Object.fromEntries(LANGUAGES.map((language) => [language, resolve(web, fileOf(language))])), day: resolve(web, "chill/day/index.html"), ...Object.fromEntries(["privacy", "terms", "refund"].map((page) => [page, resolve(web, `chill/${page}/index.html`)])) },
    },
  },
});
