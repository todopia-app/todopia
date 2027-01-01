<script lang="ts">
  import type { Snippet } from "svelte";
  import { t as tr } from "../core/i18n";
  import type { Commands } from "../commands";
  import { Button, Icon, resolveTheme, Segmented, THEMES, type ThemeChoice, type ThemeInfo, type ThemeScheme } from "../ui";
  import { TILES } from "../ui/themes/tiles";

  // Feather's sun and moon: Match system's badge says which scheme a marked tile is picked for.
  const SUN =
    '<circle cx="12" cy="12" r="5"></circle><path d="M12 1v2M12 21v2M4.22 4.22l1.42 1.42M18.36 18.36l1.42 1.42M1 12h2M21 12h2M4.22 19.78l1.42-1.42M18.36 5.64l1.42-1.42"></path>';
  const MOON = '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path>';

  // The theme picker (themes spec, The theme window): used in the top bar's compact popover (`layout="list"`)
  // and in Settings → Appearance (`layout="swatches"`, landing-style concentric circular swatches).
  // Defaults visually to Single theme when no custom light/dark pair has been set yet (so clicking any theme
  // applies it immediately instead of silently editing the off-screen OS slot); switching to Match system
  // lets the user pick a Light + Dark pair that follows the OS.
  let {
    commands,
    choice,
    systemDark,
    onpreview,
    layout = "list",
    figure,
  }: {
    commands: Commands;
    choice: ThemeChoice;
    /** The OS's scheme: switching to Single theme keeps what is on screen. */
    systemDark: boolean;
    onpreview: (id: string | null) => void;
    /** `"swatches"` renders the Settings header + landing-style circular swatch grid; `"list"` is the compact popover. */
    layout?: "list" | "swatches";
    /** A theme's picture in place of its swatch's dot; hidden, it gives the dot back. */
    figure?: Snippet<[id: string]>;
  } = $props();

  type Mode = "single" | "system";
  const MODE_OPTIONS: readonly { value: Mode; label: string; title: string }[] = [
    { value: "single", label: tr("Single theme"), title: tr("One theme, always") },
    { value: "system", label: tr("Match system"), title: tr("One theme for light mode, one for dark: your system picks") },
  ];
  // When the stored choice is an explicit Single theme, mode is "single".
  // When a Match system pair has been customised (light or dark pick set), mode is "system".
  // For the untouched default (`{ theme: "", light: "", dark: "" }`), default to "single" unless the user
  // explicitly toggles to Match system in this session — avoids the confusing double-selection on first open.
  let systemChosen = $state(false);
  const mode = $derived<Mode>(
    choice.theme !== ""
      ? "single"
      : choice.light !== "" || choice.dark !== "" || systemChosen
        ? "system"
        : "single",
  );

  const groups: { scheme: ThemeScheme; label: string; themes: ThemeInfo[] }[] = [
    { scheme: "dark", label: tr("Dark"), themes: inOrder("dark") },
    { scheme: "light", label: tr("Light"), themes: inOrder("light") },
  ];
  function inOrder(scheme: ThemeScheme): ThemeInfo[] {
    const rank = Object.keys(TILES);
    return THEMES.filter((t) => t.scheme === scheme).sort((a, b) => rank.indexOf(a.id) - rank.indexOf(b.id));
  }
  const order = groups.flatMap((g) => g.themes);

  /** The marked tiles: the Single theme, or Match system's pick of each scheme. */
  const marked = $derived.by(() => {
    if (mode === "single") return new Set([resolveTheme(choice, systemDark).id]);
    return new Set([resolveTheme(choice, false).id, resolveTheme(choice, true).id]);
  });

  // Roving tab stop: the theme on screen, so focusing it on open (the window) tries on nothing new.
  let focused = $state<string | undefined>();
  const tabStop = $derived(focused ?? resolveTheme(choice, systemDark).id);
  const tiles: Record<string, HTMLButtonElement> = $state({});

  /** Match system's scheme on screen now. */
  const active = $derived<ThemeScheme>(systemDark ? "dark" : "light");
  /** The theme just chosen for the scheme not on screen: its note, until the mode or the system's scheme changes. */
  let waiting = $state<ThemeInfo | null>(null);
  $effect(() => {
    if (mode !== "system" || waiting?.scheme === active) waiting = null;
  });

  function setMode(next: Mode) {
    if (next === "single") {
      systemChosen = false;
      commands.run("settings.theme", { id: resolveTheme(choice, systemDark).id });
    } else {
      systemChosen = true;
      commands.run("settings.themeMatchSystem");
    }
  }

  function choose(t: ThemeInfo) {
    if (mode === "single") {
      systemChosen = false;
      commands.run("settings.theme", { id: t.id });
    } else {
      commands.run(t.scheme === "light" ? "settings.themeLight" : "settings.themeDark", { id: t.id });
    }
    waiting = mode === "system" && t.scheme !== active ? t : null;
  }

  function turnOnNow(t: ThemeInfo) {
    waiting = null;
    systemChosen = false;
    commands.run("settings.theme", { id: t.id });
  }

  function onkeydown(e: KeyboardEvent, index: number) {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (step === 0) return;
    e.preventDefault();
    const next = order[(index + step + order.length) % order.length]!;
    focused = next.id;
    tiles[next.id]?.focus();
  }

  function onfocusout(e: FocusEvent) {
    const to = e.relatedTarget;
    if (!(to instanceof Node) || !(e.currentTarget as HTMLElement).contains(to)) onpreview(null);
  }

  /** The grid's tab stop, for the window to focus on open. */
  export function focusChosen() {
    if (tabStop) tiles[tabStop]?.focus();
  }

  $effect(() => () => onpreview(null));
</script>

<div class="picker" class:swatches={layout === "swatches"}>
  <div class={layout === "swatches" ? "head" : "mode"}>
    {#if layout === "swatches"}
      <span class="head-text">
        <span class="head-title">{tr("Theme")}</span>
        {#if mode === "system"}<span class="head-hint">{tr("Picks one light and one dark theme to follow your system.")}</span>{/if}
      </span>
    {/if}
    <Segmented label={tr("Theme mode")} value={mode} options={MODE_OPTIONS} onselect={setMode} />
  </div>

  <div class="grid" role="group" aria-label={tr("Themes")} onpointerleave={() => onpreview(null)} {onfocusout}>
    {#each groups as g (g.scheme)}
      <div class="group" role="group" aria-label={g.label}>
        <span class="group-label" aria-hidden="true">
          <Icon paths={g.scheme === "light" ? SUN : MOON} size={12} />
          {g.label}
          {#if mode === "system" && g.scheme === active}<span class="now">· {tr("on now")}</span>{/if}
        </span>
        <div class="tiles">
          {#each g.themes as t (t.id)}
            {@const tile = TILES[t.id]!}
            {@const isMarked = marked.has(t.id)}
            <button
              type="button"
              class="tile"
              bind:this={tiles[t.id]}
              aria-pressed={isMarked}
              tabindex={tabStop === t.id ? 0 : -1}
              data-theme-tile={t.id}
              onclick={() => choose(t)}
              onpointerenter={() => onpreview(t.id)}
              onfocus={() => {
                focused = t.id;
                onpreview(t.id);
              }}
              onkeydown={(e) => onkeydown(e, order.indexOf(t))}
            >
              <span
                class="swatch"
                style:--tile-page={tile.page}
                style:--tile-accent={tile.accent}
                aria-hidden="true"
              >
                {@render figure?.(t.id)}
                {#if layout === "swatches" && isMarked && mode === "system"}
                  <span class="badge"><Icon paths={g.scheme === "light" ? SUN : MOON} size={9} /></span>
                {/if}
              </span>
              <span class="name">{t.title}</span>
              {#if layout === "list" && isMarked}
                <span class="mark" aria-hidden="true">
                  {#if mode === "single"}<Icon name="check" size={13} />{:else}<Icon paths={g.scheme === "light" ? SUN : MOON} size={12} />{/if}
                </span>
              {/if}
            </button>
          {/each}
        </div>
      </div>
    {/each}
  </div>

  {#if waiting}
    <div class="note" role="status">
      <span class="note-icon"><Icon paths={waiting.scheme === "light" ? SUN : MOON} size={14} /></span>
      <span class="note-text">{waiting.scheme === "light" ? tr("{title} turns on when your system switches to light mode.", { title: waiting.title }) : tr("{title} turns on when your system switches to dark mode.", { title: waiting.title })}</span>
      <Button variant="primary" onclick={() => turnOnNow(waiting!)}>{tr("Turn on now")}</Button>
    </div>
  {/if}
</div>

<style>
  .picker {
    display: flex;
    flex-direction: column;
    gap: 0.625rem;
  }

  /* Compact popover mode bar (`layout="list"`). */
  .mode {
    display: flex;
  }
  .mode :global(.segmented) {
    flex: 1;
    padding: 0.125rem;
    border-radius: var(--radius-control);
    background: color-mix(in oklch, var(--foreground) 5%, transparent);
    box-shadow: inset 0 0 0 1px color-mix(in oklch, var(--border) 65%, transparent);
  }
  .mode :global(.option) {
    flex: 1;
    justify-content: center;
    height: 1.75rem;
    font-size: var(--text-12);
    font-weight: 500;
    color: var(--muted-foreground);
  }
  .mode :global(.option[aria-checked="true"]) {
    background: color-mix(in oklch, var(--foreground) 12%, var(--popover));
    color: var(--foreground);
    box-shadow: inset 0 0 0 1px color-mix(in oklch, var(--foreground) 10%, transparent);
  }
  @media (hover: hover) and (pointer: fine) {
    .mode :global(.option:not([aria-checked="true"]):hover) {
      color: var(--foreground);
      background: color-mix(in oklch, var(--foreground) 5%, transparent);
    }
  }

  /* Settings header (`layout="swatches"`): matches `Row`'s rhythm with a compact Segmented right. */
  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2) var(--space-4);
    min-height: 2.75rem;
    padding: var(--space-3) 0 0;
    box-sizing: border-box;
  }
  .head-text {
    display: flex;
    flex: 1 1 8rem;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }
  .head-title {
    font-size: var(--text-13);
    font-weight: 500;
    color: var(--foreground);
  }
  .head-hint {
    font-size: var(--text-12);
    color: var(--muted-foreground);
  }

  /* List layout (top-bar popover): two clean borderless columns with generous breathing room. */
  .grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--space-3);
  }
  .group {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }
  .group-label {
    display: flex;
    align-items: center;
    gap: 5px;
    padding: 2px var(--space-2) 5px;
    font-size: var(--text-11);
    font-weight: 500;
    color: var(--muted-foreground);
  }
  .now {
    opacity: 0.72;
  }
  .tiles {
    display: flex;
    flex-direction: column;
    gap: 1px;
  }
  .tile {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    width: 100%;
    height: 2rem;
    min-width: 0;
    padding: 0 var(--space-2);
    border: 0;
    border-radius: var(--radius-control);
    background: none;
    color: color-mix(in oklch, var(--foreground) 82%, transparent);
    font: inherit;
    font-size: var(--text-13);
    text-align: left;
    cursor: var(--cursor-hand);
  }
  .tile[aria-pressed="true"] {
    background: color-mix(in oklch, var(--foreground) 8%, transparent);
    color: var(--foreground);
    font-weight: 500;
  }
  @media (hover: hover) and (pointer: fine) {
    .tile:hover {
      background: var(--accent);
      color: var(--foreground);
    }
  }
  .tile:focus-visible {
    outline: none;
  }
  :global(:where(html:not([data-input="pointer"]))) .tile:focus-visible {
    outline: 2px solid var(--ring);
    outline-offset: -2px;
  }
  /* Concentric landing-style swatch: canvas circle with the theme's accent dot inside. */
  .swatch {
    position: relative;
    flex: none;
    width: 1.125rem;
    height: 1.125rem;
    border-radius: 50%;
    background: radial-gradient(circle, var(--tile-accent) 0 34%, var(--tile-page) 37%);
    box-shadow: inset 0 0 0 1px color-mix(in oklch, var(--foreground) 18%, transparent);
  }
  .name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .mark {
    display: inline-flex;
    flex: none;
    color: var(--foreground);
    opacity: 0.85;
  }

  /* Swatches layout (Settings → Appearance): two bands straight on the card, told apart by space (owner 2026-12-22: no tray,
     no line). */
  .swatches {
    gap: var(--space-2);
    padding-bottom: var(--space-3);
  }
  .swatches .grid {
    display: flex;
    flex-direction: column;
    gap: var(--space-5);
    padding-top: var(--space-3);
  }
  .swatches .group {
    gap: var(--space-2);
  }
  .swatches .group-label {
    padding: 0;
  }
  .swatches .tiles {
    display: grid;
    grid-template-columns: repeat(5, minmax(0, 1fr));
    gap: var(--space-1);
  }
  .swatches .tile {
    flex-direction: column;
    justify-content: center;
    gap: 6px;
    height: auto;
    padding: var(--space-2) var(--space-1);
    border-radius: min(var(--radius-control), 0.75rem);
    text-align: center;
    color: var(--muted-foreground);
    font-size: var(--text-12);
  }
  .swatches .tile:hover {
    background: color-mix(in oklch, var(--foreground) 4.5%, transparent);
    color: var(--foreground);
  }
  .swatches .tile[aria-pressed="true"] {
    background: color-mix(in oklch, var(--foreground) 7%, transparent);
    color: var(--foreground);
    font-weight: 500;
  }
  .swatches .swatch {
    width: 32px;
    height: 32px;
    transition: box-shadow var(--transition-duration-fast) var(--ease-out);
  }
  .swatches .tile:hover .swatch {
    box-shadow:
      inset 0 0 0 1px color-mix(in oklch, var(--foreground) 22%, transparent),
      0 0 0 2px var(--card),
      0 0 0 3px color-mix(in oklch, var(--foreground) 32%, transparent);
  }
  .swatches .tile[aria-pressed="true"] .swatch {
    box-shadow:
      inset 0 0 0 1px color-mix(in oklch, var(--foreground) 22%, transparent),
      0 0 0 2px var(--card),
      0 0 0 3.5px var(--foreground);
  }
  .swatch :global(.theme-actor) {
    position: absolute;
    inset: -0.375rem;
    opacity: 0;
  }
  .swatch :global(.theme-actor.is-ready) {
    opacity: 1;
  }
  .swatch :global(.theme-actor canvas) {
    position: absolute;
    inset: -0.75rem;
    width: calc(100% + 1.5rem);
    height: calc(100% + 1.5rem);
    max-width: none;
    pointer-events: none;
  }
  .swatches .name {
    flex: none;
    max-width: 100%;
    line-height: 1.25;
  }
  .badge {
    position: absolute;
    right: -3px;
    bottom: -3px;
    display: grid;
    place-items: center;
    width: 15px;
    height: 15px;
    border-radius: 50%;
    background: var(--foreground);
    color: var(--card);
    box-shadow: 0 0 0 1.5px var(--card);
  }

  .note {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    padding: var(--space-2) var(--space-2) var(--space-2) var(--space-3);
    border-radius: var(--radius-control);
    background: color-mix(in oklch, var(--foreground) 6%, var(--popover));
    box-shadow: inset 0 0 0 1px color-mix(in oklch, var(--foreground) 12%, transparent);
    color: var(--foreground);
    font-size: var(--text-12);
    animation: note-in 180ms var(--ease-out);
  }
  .note-icon {
    display: grid;
    flex: none;
    place-items: center;
    width: 1.5rem;
    height: 1.5rem;
    border-radius: 50%;
    background: var(--brand);
    color: var(--brand-foreground);
  }
  .note-text {
    flex: 1;
  }
  @keyframes note-in {
    from {
      opacity: 0;
      transform: translateY(-4px);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .note {
      animation: none;
    }
  }
  @media (max-width: 520px) {
    .swatches .tiles {
      grid-template-columns: repeat(4, minmax(0, 1fr));
    }
  }
  @media (max-width: 420px) {
    .grid {
      grid-template-columns: 1fr;
      gap: var(--space-3);
    }
  }
</style>
