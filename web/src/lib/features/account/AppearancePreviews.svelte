<script lang="ts">
  // Integrated live previews for Settings → Appearance (Cursor & Covers), kept in a preloaded lazy chunk
  // so the main `settings` chunk stays under its size budget.
  import type { CursorSizeChoice, SidebarCoversChoice } from "../../model/settings";
  import type { ThemeChoice } from "../../ui";

  let {
    kind,
    size = "medium",
    choice,
    systemDark = false,
    covers = "photo",
  }: {
    kind: "cursor" | "covers";
    size?: CursorSizeChoice;
    choice?: ThemeChoice;
    systemDark?: boolean;
    covers?: SidebarCoversChoice;
  } = $props();

  const CURSOR_PX: Record<Exclude<CursorSizeChoice, "off">, number> = { small: 20, medium: 26, big: 32 };
  const cursorImageSrc = (value: string) => /^url\(\s*["']?(data:image\/svg\+xml,[^"')]+)["']?\s*\)/.exec(value.trim())?.[1];

  let arrowSrc = $state<string | undefined>(undefined);
  let handSrc = $state<string | undefined>(undefined);
  const cursorPx = $derived(size === "off" ? 20 : CURSOR_PX[size]);

  function syncCursors() {
    const cs = getComputedStyle(document.documentElement);
    arrowSrc = cursorImageSrc(cs.getPropertyValue("--cursor-arrow"));
    handSrc = cursorImageSrc(cs.getPropertyValue("--cursor-hand"));
  }

  $effect(() => {
    if (kind !== "cursor") return;
    void size;
    void choice;
    void systemDark;
    syncCursors();
    const raf = requestAnimationFrame(syncCursors);
    const obs = new MutationObserver(syncCursors);
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "style"] });
    return () => {
      cancelAnimationFrame(raf);
      obs.disconnect();
    };
  });
</script>

{#if kind === "cursor"}
  <div class="tray cursor-tray" class:off={size === "off"} data-cursor-preview={size} aria-hidden="true">
    {#if size === "off"}
      <div class="sys-row">
        <svg class="sys-glyph" width="15" height="15" viewBox="0 0 16 16" fill="none">
          <path d="M3 2l9.5 6.4-4.2.7-2.2 4.1L3 2z" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" />
        </svg>
        <span>System cursor</span>
      </div>
    {:else}
      <div class="cursor-half arrow-pad">
        <span class="glyph-slot">
          {#if arrowSrc}
            <img src={arrowSrc} alt="" width={cursorPx} height={cursorPx} />
          {:else}
            <svg class="sys-glyph" width="16" height="16" viewBox="0 0 16 16" fill="none">
              <path d="M3 2l9.5 6.4-4.2.7-2.2 4.1L3 2z" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" />
            </svg>
          {/if}
        </span>
        <span class="pad-label">Pointer</span>
      </div>
      <div class="cursor-half hand-pad">
        <span class="glyph-slot">
          {#if handSrc}
            <img src={handSrc} alt="" width={cursorPx} height={cursorPx} />
          {:else}
            <svg class="sys-glyph" width="16" height="16" viewBox="0 0 16 16" fill="none">
              <circle cx="8" cy="8" r="4" stroke="currentColor" stroke-width="1.3" />
            </svg>
          {/if}
        </span>
        <span class="pad-label">Hover</span>
      </div>
    {/if}
  </div>
{:else}
  <div class="tray covers-tray" data-covers-preview={covers} aria-hidden="true">
    <div class="cover-col">
      <span class="col-label">Sidebar</span>
      <div class="mini-row" class:as-photo={covers === "photo"} class:as-thumb={covers === "thumbnail"}>
        {#if covers === "photo"}<span class="row-bg cover-art"></span>{/if}
        <span class="mini-check"></span>
        <span class="mini-title">Book flights to Lisbon</span>
        {#if covers === "thumbnail"}<span class="row-thumb cover-art"></span>{/if}
      </div>
    </div>
    <div class="cover-col">
      <span class="col-label">Calendar</span>
      <div class="mini-card" class:as-photo={covers === "photo"} class:as-thumb={covers === "thumbnail"}>
        {#if covers === "photo"}<span class="card-bg cover-art"></span>{/if}
        <span class="mini-card-head">
          <span class="mini-check"></span>
          <span class="mini-card-text">
            <span class="mini-title">Client meeting</span>
            <span class="mini-time">10:30–12:00</span>
          </span>
        </span>
        {#if covers === "thumbnail"}<span class="card-thumb cover-art"></span>{/if}
      </div>
    </div>
  </div>
{/if}

<style>
  .tray {
    margin: 0 0 var(--space-3);
    border-radius: var(--radius-md);
    background: var(--background);
    overflow: hidden;
  }

  /* Cursor preview: one recessed interactive strip, divided softly in two. */
  .cursor-tray {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .cursor-tray.off {
    display: flex;
    align-items: center;
    justify-content: center;
    min-height: 54px;
  }
  .sys-row {
    display: inline-flex;
    align-items: center;
    gap: var(--space-2);
    font-size: var(--text-12);
    color: var(--muted-foreground);
    user-select: none;
  }
  .cursor-half {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 4px;
    height: 76px;
    padding: var(--space-2);
    box-sizing: border-box;
    user-select: none;
  }
  .cursor-half + .cursor-half {
    border-left: 1px solid var(--card);
  }
  .cursor-half:hover {
    background: color-mix(in oklch, var(--foreground) 3.5%, transparent);
  }
  .arrow-pad {
    cursor: var(--cursor-arrow);
  }
  .hand-pad {
    cursor: var(--cursor-hand);
  }
  .glyph-slot {
    width: 34px;
    height: 34px;
    display: grid;
    place-items: center;
  }
  .glyph-slot img {
    display: block;
    object-fit: contain;
  }
  .sys-glyph {
    color: var(--muted-foreground);
  }
  .pad-label {
    font-size: var(--text-11);
    color: color-mix(in oklch, var(--muted-foreground) 80%, transparent);
  }

  /* Covers preview: clean Sidebar row + Calendar card on the app's ground. */
  .covers-tray {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--space-3);
    padding: var(--space-3);
  }
  .cover-col {
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 0;
  }
  .col-label {
    padding-left: 2px;
    font-size: var(--text-11);
    color: color-mix(in oklch, var(--muted-foreground) 80%, transparent);
  }
  /* Crisp alpine dusk landscape illustration (CSP-safe data SVG, zero network requests). */
  .cover-art {
    background-image: url("data:image/svg+xml,%3Csvg xmlns='http%3A//www.w3.org/2000/svg' viewBox='0 0 240 120' preserveAspectRatio='xMidYMid slice'%3E%3Cdefs%3E%3ClinearGradient id='s' x1='0' y1='0' x2='0.2' y2='1'%3E%3Cstop offset='0%25' stop-color='%23283d66'/%3E%3Cstop offset='54%25' stop-color='%236c5b7b'/%3E%3Cstop offset='100%25' stop-color='%23e8a87c'/%3E%3C/linearGradient%3E%3ClinearGradient id='g' x1='0.5' y1='0' x2='0.5' y2='1'%3E%3Cstop offset='0%25' stop-color='%23ffd8a8' stop-opacity='0.65'/%3E%3Cstop offset='100%25' stop-color='%23ffd8a8' stop-opacity='0'/%3E%3C/linearGradient%3E%3C/defs%3E%3Crect width='240' height='120' fill='url(%23s)'/%3E%3Ccircle cx='178' cy='46' r='26' fill='url(%23g)'/%3E%3Cpath d='M0 86 L48 54 L96 76 L154 42 L204 68 L240 52 L240 120 L0 120 Z' fill='%2325334a' opacity='0.78'/%3E%3Cpath d='M0 98 L66 72 L124 90 L182 64 L240 84 L240 120 L0 120 Z' fill='%23162030'/%3E%3C/svg%3E");
    background-size: cover;
    background-position: center;
  }
  .mini-check {
    position: relative;
    z-index: 1;
    flex: none;
    width: 14px;
    height: 14px;
    box-sizing: border-box;
    border-radius: var(--radius-check);
    border: 1.5px solid color-mix(in oklch, var(--muted-foreground) 68%, transparent);
  }
  .mini-title {
    position: relative;
    z-index: 1;
    font-size: var(--text-12);
    line-height: 1.3;
    color: var(--foreground);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .mini-row {
    position: relative;
    display: flex;
    align-items: center;
    gap: var(--space-2);
    height: 36px;
    padding: 0 10px;
    border-radius: min(var(--radius-control), 0.625rem);
    background: var(--card);
    overflow: hidden;
  }
  .mini-row .mini-title {
    flex: 1;
    min-width: 0;
  }
  .row-bg {
    position: absolute;
    inset: 0;
    left: 36%;
    opacity: 0.72;
    -webkit-mask-image: linear-gradient(to right, transparent 0%, #000 58%);
    mask-image: linear-gradient(to right, transparent 0%, #000 58%);
  }
  .row-thumb {
    flex: none;
    width: 36px;
    height: 20px;
    border-radius: var(--radius-sm);
    box-shadow: inset 0 0 0 1px rgb(255 255 255 / 0.12);
  }
  .mini-card {
    position: relative;
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--space-2);
    min-height: 52px;
    padding: 8px 10px;
    box-sizing: border-box;
    border-radius: min(var(--radius-sm), 0.625rem);
    background: var(--pop-blue-card);
    overflow: hidden;
  }
  .mini-card.as-photo {
    background: transparent;
  }
  .card-bg {
    position: absolute;
    inset: 0;
  }
  .card-bg::after {
    content: "";
    position: absolute;
    inset: 0;
    background: linear-gradient(180deg, rgb(0 0 0 / 0.32), rgb(0 0 0 / 0.56));
  }
  .mini-card-head {
    position: relative;
    z-index: 1;
    display: flex;
    align-items: flex-start;
    gap: 7px;
    min-width: 0;
  }
  .mini-card-head .mini-check {
    margin-top: 1px;
  }
  .mini-card-text {
    display: flex;
    flex-direction: column;
    gap: 1px;
    min-width: 0;
  }
  .mini-card .mini-title {
    font-weight: var(--weight-title);
    color: var(--card-text);
  }
  .mini-time {
    font-size: var(--text-11);
    line-height: 1.3;
    color: color-mix(in oklch, var(--card-text) 62%, transparent);
    font-variant-numeric: tabular-nums;
  }
  .mini-card.as-photo .mini-title {
    color: rgb(255 255 255 / 0.96);
    text-shadow: 0 1px 2px rgb(0 0 0 / 0.45);
  }
  .mini-card.as-photo .mini-time {
    color: rgb(255 255 255 / 0.78);
  }
  .mini-card.as-photo .mini-check {
    border-color: rgb(255 255 255 / 0.56);
    background: rgb(0 0 0 / 0.14);
  }
  .card-thumb {
    position: relative;
    z-index: 1;
    flex: none;
    width: 28px;
    height: 18px;
    border-radius: 5px;
    box-shadow: inset 0 0 0 1px rgb(255 255 255 / 0.12);
  }

  @media (max-width: 560px) {
    .covers-tray {
      grid-template-columns: 1fr;
    }
  }
</style>
