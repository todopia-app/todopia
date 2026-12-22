<script lang="ts">
  import type { Commands, UiPorts } from "../lib/commands";
  import type { Search } from "../lib/search";
  import type { SyncEngine } from "../lib/sync";
  import { loadedPalette, loadPalette } from "./palette-chunk";

  // Renders the open overlay (M4a R8): the `⌘K` palette or the `?` shortcut sheet, by
  // `ui.overlay()`, nothing while it is `null`. Closing sets it back to `null`; the links between
  // the two run their commands (`app.shortcuts` / `app.palette`), which replace one with the other.
  // Also the `pickDate` port (M4c R15, "Go to date"): its dialog, `DatePicker`, is in the same chunk.
  // All live in a lazy chunk (M4c R14), preloaded when the shell is idle: an open before it has
  // loaded renders nothing until it arrives (a failed load is retried at the next open); once
  // loaded (also by the idle preload after this mount), an open renders in the same flush. A failed
  // load closes the overlay, so the next `⌘K` (`app.palette` is unavailable while it reads "palette")
  // asks again instead of leaving a dead state, and answers a pending date request `undefined`.
  // What is typed between `⌘K` and the chunk's arrival is kept (`early`) and becomes the palette's query: the keys
  // must not reach the shell, where `c`, `t`, … are shortcuts.
  let {
    ui,
    commands,
    engine,
    search,
    userId,
    storage,
  }: { ui: Pick<UiPorts, "overlay" | "showOverlay">; commands: Commands; engine: SyncEngine; search: Search; userId: string | undefined; storage?: Storage | null } = $props();

  // The theme window (`themes`) is `Shell`'s, anchored to its top bar button, the Calendars window (`calendars`)
  // the calendar toolbar's and the welcome tour (`onboarding`) `Shell`'s from its own chunk: none of this host's.
  const SHELLS: readonly string[] = ["themes", "calendars", "onboarding"];
  const overlay = $derived(SHELLS.includes(ui.overlay() ?? "") ? null : ui.overlay());
  const close = () => ui.showOverlay(null);

  // The pending date request: one at a time.
  let asked = $state.raw<{ title: string; resolve: (day: number | undefined) => void }>();

  /** The go-to-date picker: the picked day's epoch day, `undefined` on `Esc` / ×, a newer request, an engine change, unmount or a failed load. */
  export function pickDate(o: { title: string }): Promise<number | undefined> {
    asked?.resolve(undefined);
    return new Promise((resolve) => (asked = { title: o.title, resolve }));
  }

  function answer(day: number | undefined) {
    const a = asked;
    asked = undefined;
    a?.resolve(day);
  }

  $effect(() => {
    void engine;
    return () => answer(undefined);
  });

  let fetched = $state<ReturnType<typeof loadedPalette>>();
  // The module is not reactive state (`loadedPalette()` is a plain read), so it is read when the
  // overlay or the date request changes: `$derived` re-reads it then, which covers the preload
  // finishing between two opens.
  const wanted = $derived(overlay !== null || asked !== undefined);
  const palette = $derived(wanted ? (fetched ?? loadedPalette()) : undefined);
  $effect(() => {
    if (!wanted || palette) return;
    loadPalette().then(
      (m) => (fetched = m),
      () => {
        if (overlay !== null) close();
        answer(undefined);
      },
    );
  });

  /** Typed while the palette was still loading. */
  let early = $state("");
  const waiting = $derived(overlay === "palette" && !palette);
  $effect(() => {
    if (overlay !== "palette") early = ""; // it was for that opening alone
  });
  $effect(() => {
    if (!waiting) return;
    const type = (e: KeyboardEvent) => {
      e.stopImmediatePropagation(); // the shell's shortcuts, on the window too
      if (e.metaKey || e.ctrlKey) return; // the browser's own (reload, a new tab)
      e.preventDefault();
      if (e.key === "Escape") close();
      else if (e.key === "Backspace") early = early.slice(0, -1);
      else if (e.key.length === 1) early += e.key;
    };
    window.addEventListener("keydown", type, true);
    return () => window.removeEventListener("keydown", type, true);
  });
</script>

{#if palette}
  {#if overlay === "palette"}
    <palette.Palette {commands} {engine} {search} {storage} initial={early} onclose={close} onshortcuts={() => commands.run("app.shortcuts")} />
  {:else if overlay === "shortcuts"}
    <palette.ShortcutSheet {commands} onclose={close} onpalette={() => commands.run("app.palette")} />
  {/if}
  {#if asked}
    {#key asked}
      <palette.DatePicker {engine} {userId} title={asked.title} onanswer={answer} />
    {/key}
  {/if}
{/if}
