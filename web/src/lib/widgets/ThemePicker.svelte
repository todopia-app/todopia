<script lang="ts">
  import type { Commands } from "../commands";
  import { Button, Icon, resolveTheme, Segmented, THEMES, type ThemeChoice, type ThemeInfo, type ThemeScheme } from "../ui";
  import { TILES } from "../ui/themes/tiles";

  // Feather's sun and moon: Match system's badge says which scheme a marked tile is picked for.
  const SUN =
    '<circle cx="12" cy="12" r="5"></circle><line x1="12" y1="1" x2="12" y2="3"></line><line x1="12" y1="21" x2="12" y2="23"></line><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"></line><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"></line><line x1="1" y1="12" x2="3" y2="12"></line><line x1="21" y1="12" x2="23" y2="12"></line><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"></line><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"></line>';
  const MOON = '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path>';

  // The theme picker (themes spec, The theme window): the top bar's popover and Settings → Appearance. A mode
  // control (Match system | Single theme) over the catalog's tiles in two groups, Light and Dark, each drawn in
  // its theme's own colours. Hovering or arrowing onto a tile tries the theme on the whole app (`onpreview`,
  // nothing saved); leaving the grid ends the try-on. A tile is a sample of the theme in its own colours, font and
  // corners: "Aa", today's mark and one card (`ui/themes/tiles.ts`, whose order the groups follow); the marked one
  // carries a ring and a badge: a check in Single theme, a sun or a moon in Match system. A click, `Enter` or `Space`
  // chooses it through its command (a preference: no undo step). In Match system each group marks its pick and the
  // system's scheme says "on now"; a pick for the other scheme changes nothing on screen, so a note says when it turns
  // on and offers "Turn on now" (Single theme with it). In Single theme the one theme is marked.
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
  /** Today's day of the month, on every tile's today mark. */
  const today = new Date().getDate();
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
          <Icon paths={g.scheme === "light" ? SUN : MOON} size={14} />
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
                style:--tile-card={tile.card}
                style:--tile-accent={tile.accent}
                style:--tile-on-accent={tile.onAccent}
                style:--tile-ink={tile.ink}
                style:--tile-font={tile.font}
                style:--tile-control={tile.control}
                style:--radius-card={tile.radius}
                style:--radius-check={tile.check}
                style:--card-edge={tile.edge}
                style:--list={tile.list}
                aria-hidden="true"
              >
                <span class="top">
                  <span class="aa">Aa</span>
                  <span class="today">{today}</span>
                </span>
                <span class="mini"><span class="check"></span><span class="line"></span></span>
                {#if marked.has(t.id)}
                  <span class="badge">
                    {#if mode === "single"}<Icon name="check" size={10} />{:else}<Icon paths={g.scheme === "light" ? SUN : MOON} size={10} />{/if}
                  </span>
                {/if}
              </span>
              <span class="name">{t.title}</span>
            </button>
          {/each}
        </div>
        {#if waiting?.scheme === g.scheme}
          <div class="note" role="status">
            <span class="note-icon"><Icon paths={g.scheme === "light" ? SUN : MOON} size={16} /></span>
            <span class="note-text">{waiting.title} turns on when your system switches to {g.scheme} mode.</span>
            <Button variant="primary" onclick={() => turnOnNow(waiting!)}>Turn on now</Button>
          </div>
        {/if}
      </div>
    {/each}
  </div>
</div>

<style>
  .picker {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }
  /* The mode control: the whole width, two equal halves, a track with an edge and a raised thumb, so it reads as a
     switch on every theme (the shared Segmented's muted track all but vanishes on a dark popover). */
  .mode {
    display: flex;
  }
  .mode :global(.segmented) {
    flex: 1;
    padding: 0.1875rem;
    background: color-mix(in oklch, var(--foreground) 7%, var(--popover));
    box-shadow: inset 0 0 0 1px var(--border);
  }
  .mode :global(.option) {
    flex: 1;
    justify-content: center;
    height: 2rem;
    color: var(--muted-foreground);
  }
  .mode :global(.option[aria-checked="true"]) {
    background: color-mix(in oklch, var(--foreground) 16%, var(--popover));
    color: var(--foreground);
    font-weight: 600;
    box-shadow:
      inset 0 0 0 1px color-mix(in oklch, var(--foreground) 12%, transparent),
      var(--shadow-xs);
  }
  @media (hover: hover) and (pointer: fine) {
    .mode :global(.option:not([aria-checked="true"]):hover) {
      color: var(--foreground);
      background: color-mix(in oklch, var(--foreground) 6%, transparent);
    }
  }
  .grid {
    display: flex;
    flex-direction: column;
    gap: var(--space-6);
  }
  .group {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }
  /* In Match system the group on screen adds a quiet "· on now". */
  .group-label {
    display: flex;
    align-items: center;
    gap: var(--space-1);
    color: var(--muted-foreground);
  }
  .now {
    opacity: 0.7;
  }
  /* The note after a pick for the scheme not on screen: raised off the popover by its own ground and edge, the
     scheme's icon in the highlight, a primary "Turn on now"; it slides in so the eye finds it. */
  .note {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    padding: var(--space-2) var(--space-2) var(--space-2) var(--space-3);
    border-radius: var(--radius-sm);
    background: color-mix(in oklch, var(--foreground) 9%, var(--popover));
    box-shadow:
      inset 0 0 0 1px color-mix(in oklch, var(--foreground) 18%, transparent),
      var(--shadow-xs);
    color: var(--foreground);
    animation: note-in 220ms var(--ease-out);
  }
  .note-icon {
    display: grid;
    flex: none;
    place-items: center;
    width: 1.75rem;
    height: 1.75rem;
    border-radius: var(--radius-control);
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
  .tiles {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(6.5rem, 1fr));
    gap: var(--space-3);
  }
  .tile {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    min-width: 0;
    padding: 0;
    border: 0;
    background: none;
    color: var(--foreground);
    font: inherit;
    text-align: left;
    cursor: var(--cursor-hand);
  }
  .tile[aria-pressed="true"] {
    font-weight: 600;
  }
  /* A sample of the theme in its own tokens, set on the swatch: "Aa" in its font and ink, today's mark in its
     highlight and control corner, one card in a list colour with its edge and checkbox. The tile's own corner is the
     theme's too, whatever theme is on. */
  .swatch {
    position: relative;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    height: 4rem;
    padding: 0.5rem;
    border-radius: calc(var(--radius-card) / 2);
    background: var(--tile-page);
    box-shadow: inset 0 0 0 1px color-mix(in oklch, var(--tile-ink) 14%, transparent);
    transition:
      box-shadow var(--transition-duration-fast) var(--ease-out),
      transform var(--transition-duration-fast) var(--ease-out);
  }
  .top {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .aa {
    color: var(--tile-ink);
    font-family: var(--tile-font), var(--font-sans);
    font-size: 1.25rem;
    font-weight: 500;
    line-height: 1;
  }
  .today {
    display: grid;
    place-items: center;
    min-width: 1.125rem;
    height: 1.125rem;
    padding: 0 0.1875rem;
    border-radius: min(var(--tile-control), 50%);
    background: var(--tile-accent);
    color: var(--tile-on-accent);
    font-family: var(--tile-font), var(--font-sans);
    font-size: 0.625rem;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    line-height: 1;
  }
  .mini {
    display: flex;
    align-items: center;
    gap: 0.25rem;
    height: 1rem;
    padding: 0 0.3125rem;
    border-left: min(var(--card-edge), 2px) solid var(--list);
    border-radius: calc(var(--radius-card) / 5);
    background: color-mix(in oklch, var(--list) 20%, var(--tile-card));
  }
  .check {
    flex: none;
    width: 0.4375rem;
    height: 0.4375rem;
    border: 1px solid color-mix(in oklch, var(--tile-ink) 70%, transparent);
    border-radius: min(calc(var(--radius-check) / 3), 50%);
  }
  .line {
    flex: 1;
    max-width: 2.75rem;
    height: 0.1875rem;
    border-radius: var(--radius-full);
    background: color-mix(in oklch, var(--tile-ink) 55%, transparent);
  }
  .badge {
    position: absolute;
    top: -0.3125rem;
    right: -0.3125rem;
    display: grid;
    place-items: center;
    width: 1rem;
    height: 1rem;
    border-radius: var(--radius-control);
    background: var(--brand);
    color: var(--brand-foreground);
    box-shadow: 0 0 0 2px var(--popover);
  }
  .name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  @media (hover: hover) and (pointer: fine) {
    .tile:hover .swatch {
      transform: translateY(-1px);
      box-shadow:
        inset 0 0 0 1px color-mix(in oklch, var(--tile-ink) 30%, transparent),
        0 2px 6px oklch(0 0 0 / 0.12);
    }
  }
  /* The mark: a ring outside the tile with a gap, so no edge of the little calendar shows through it. */
  .tile[aria-pressed="true"] .swatch {
    box-shadow:
      0 0 0 2px var(--popover),
      0 0 0 4px var(--brand);
  }
  .tile:focus-visible {
    outline: none;
  }
  /* The ring only while the keyboard drives (`data-input`, `ui/input-modality.ts`). */
  :global(:where(html:not([data-input="pointer"]))) .tile:focus-visible .swatch {
    outline: 2px solid var(--ring);
    outline-offset: 6px;
  }
</style>
