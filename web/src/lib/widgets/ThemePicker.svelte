<script lang="ts">
  import type { Commands } from "../commands";
  import { Button, Icon, resolveTheme, Segmented, THEMES, type ThemeChoice, type ThemeInfo, type ThemeScheme } from "../ui";
  import { TILES } from "../ui/themes/tiles";

  // Feather's sun and moon: Match system's badge says which scheme a marked tile is picked for.
  const SUN =
    '<circle cx="12" cy="12" r="5"></circle><line x1="12" y1="1" x2="12" y2="3"></line><line x1="12" y1="21" x2="12" y2="23"></line><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"></line><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"></line><line x1="1" y1="12" x2="3" y2="12"></line><line x1="21" y1="12" x2="23" y2="12"></line><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"></line><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"></line>';
  const MOON = '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path>';

  // The theme picker (themes spec, The theme window): the top bar's popover and Settings → Appearance. A compact
  // mode switch (Match system | Single theme) over two side-by-side columns, Light and Dark. Hovering or arrowing
  // onto a row tries the theme on the whole app (`onpreview`, nothing saved); leaving the list ends the try-on.
  // Each row carries a dual-tone circular swatch (the theme's page and accent tokens from `ui/themes/tiles.ts`,
  // whose order each column follows), the theme's title, and on the right a mark when chosen (check in Single theme,
  // sun or moon in Match system). A click, `Enter` or `Space` chooses it through its command (a preference: no undo
  // step). In Match system each column marks its pick and the system's scheme says "on now"; a pick for the other
  // scheme changes nothing on screen, so a note below offers "Turn on now" (Single theme with it).
  let {
    commands,
    choice,
    systemDark,
    onpreview,
  }: {
    commands: Commands;
    choice: ThemeChoice;
    /** The OS's scheme: switching to Single theme keeps what is on screen. */
    systemDark: boolean;
    onpreview: (id: string | null) => void;
  } = $props();

  type Mode = "system" | "single";
  const mode = $derived<Mode>(choice.theme === "" ? "system" : "single");
  const groups: { scheme: ThemeScheme; label: string; themes: ThemeInfo[] }[] = [
    { scheme: "light", label: "Light", themes: inOrder("light") },
    { scheme: "dark", label: "Dark", themes: inOrder("dark") },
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
    if (next === "single") commands.run("settings.theme", { id: resolveTheme(choice, systemDark).id });
    else commands.run("settings.themeMatchSystem");
  }

  function choose(t: ThemeInfo) {
    if (mode === "single") commands.run("settings.theme", { id: t.id });
    else commands.run(t.scheme === "light" ? "settings.themeLight" : "settings.themeDark", { id: t.id });
    waiting = mode === "system" && t.scheme !== active ? t : null;
  }

  function turnOnNow(t: ThemeInfo) {
    waiting = null;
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

<div class="picker">
  <div class="mode">
    <Segmented
      label="Theme mode"
      value={mode}
      options={[
        { value: "system", label: "Match system", title: "One theme for light mode, one for dark: your system picks" },
        { value: "single", label: "Single theme", title: "One theme, always" },
      ]}
      onselect={setMode}
    />
  </div>
  <div class="grid" role="group" aria-label="Themes" onpointerleave={() => onpreview(null)} {onfocusout}>
    {#each groups as g (g.scheme)}
      <div class="group" role="group" aria-label={g.label}>
        <span class="group-label" aria-hidden="true">
          <Icon paths={g.scheme === "light" ? SUN : MOON} size={12} />
          {g.label}
          {#if mode === "system" && g.scheme === active}<span class="now">· on now</span>{/if}
        </span>
        <div class="tiles">
          {#each g.themes as t (t.id)}
            {@const tile = TILES[t.id]!}
            <button
              type="button"
              class="tile"
              bind:this={tiles[t.id]}
              aria-pressed={marked.has(t.id)}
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
              ></span>
              <span class="name">{t.title}</span>
              {#if marked.has(t.id)}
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
      <span class="note-text">{waiting.title} turns on when your system switches to {waiting.scheme} mode.</span>
      <Button variant="primary" onclick={() => turnOnNow(waiting!)}>Turn on now</Button>
    </div>
  {/if}
</div>

<style>
  .picker {
    display: flex;
    flex-direction: column;
    gap: 0.625rem;
  }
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
  .grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.5rem;
  }
  .group {
    display: flex;
    flex-direction: column;
    gap: 0.125rem;
    min-width: 0;
  }
  .group + .group {
    padding-left: 0.5rem;
    border-left: 1px solid color-mix(in oklch, var(--border) 45%, transparent);
  }
  .group-label {
    display: flex;
    align-items: center;
    gap: 0.3125rem;
    padding: 0.125rem 0.5rem 0.3125rem;
    font-size: var(--text-11);
    font-weight: 500;
    color: var(--muted-foreground);
  }
  .now {
    opacity: 0.7;
  }
  .tiles {
    display: flex;
    flex-direction: column;
    gap: 1px;
  }
  .tile {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    width: 100%;
    height: 2rem;
    min-width: 0;
    padding: 0 0.5rem;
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
  /* Dual-tone circular swatch: theme canvas (top-left) + theme accent (bottom-right) with a crisp hairline edge. */
  .swatch {
    flex: none;
    width: 1.0625rem;
    height: 1.0625rem;
    border-radius: 50%;
    background: linear-gradient(135deg, var(--tile-page) 56%, var(--tile-accent) 56%);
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
  @media (max-width: 420px) {
    .grid {
      grid-template-columns: 1fr;
      gap: var(--space-3);
    }
    .group + .group {
      padding-left: 0;
      border-left: 0;
    }
  }
</style>
