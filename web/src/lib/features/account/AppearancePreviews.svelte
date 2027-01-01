<script lang="ts">
  // The live preview of Settings → Appearance (the cursor), kept in a preloaded lazy chunk so the main `settings`
  // chunk stays under its size budget.
  import { t } from "../../core/i18n";
  import type { CursorSizeChoice } from "../../model/settings";
  import type { ThemeChoice } from "../../ui";

  let {
    size = "medium",
    choice,
    systemDark = false,
  }: {
    size?: CursorSizeChoice;
    choice?: ThemeChoice;
    systemDark?: boolean;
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

<div class="tray cursor-tray" class:off={size === "off"} data-cursor-preview={size} aria-hidden="true">
  {#if size === "off"}
    <div class="sys-row">
      <svg class="sys-glyph" width="15" height="15" viewBox="0 0 16 16" fill="none">
        <path d="M3 2l9.5 6.4-4.2.7-2.2 4.1L3 2z" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" />
      </svg>
      <span>{t("System cursor")}</span>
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
      <span class="pad-label">{t("Pointer")}</span>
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
      <span class="pad-label">{t("Hover")}</span>
    </div>
  {/if}
</div>

<style>
  .tray {
    margin: 0 0 var(--space-3);
  }

  /* Cursor preview: two places to try it in, straight on the card; the one under the pointer fills. */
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
    border-radius: min(var(--radius-control), 0.625rem);
    user-select: none;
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
</style>
