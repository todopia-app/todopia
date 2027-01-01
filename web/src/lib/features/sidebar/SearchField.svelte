<script lang="ts">
  import { isApplePlatform } from "../../commands";
  import { t } from "../../core/i18n";
  import { Icon, IconButton, TextInput } from "../../ui";
  import { formatShortcut } from "../../widgets";

  // The sidebar's search field (M4b spec §7.1, §7.5): the Feather `search` icon, the `⌘F` hint
  // while unfocused and empty, "Clear search" while not empty. Its keys are local UI, not commands
  // (A20): `↓` → `ondown` (the first result), `Enter` → `onenter` (open it), `Esc` clears a value
  // (focus stays) or blurs an empty field. Typing never runs a shortcut (a `search` input is a text
  // field for the keymap).
  let { value = $bindable(""), ondown, onenter }: { value?: string; ondown: () => void; onenter: () => void } = $props();

  let wrap = $state<HTMLDivElement>();
  let focused = $state(false);
  const keys = formatShortcut("mod+f", isApplePlatform());
  const input = () => wrap?.querySelector("input");

  /** Focuses the field and selects its text (`app.search`, `⌘F`). */
  export function focus(): void {
    input()?.focus();
    input()?.select();
  }

  function onkeydown(e: KeyboardEvent) {
    if (e.isComposing) return;
    if (e.key === "ArrowDown" && value.trim() !== "") {
      e.preventDefault();
      ondown();
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (value.trim() !== "") onenter();
    } else if (e.key === "Escape") {
      e.preventDefault();
      if (value !== "") value = "";
      else input()?.blur();
    }
  }

  function clear() {
    value = "";
    input()?.focus();
  }
</script>

<div class="search" bind:this={wrap}>
  <span class="icon" aria-hidden="true"><Icon name="search" size={14} /></span>
  <TextInput
    bind:value
    type="search"
    placeholder={t("Search tasks")}
    attrs={{
      "aria-label": t("Search tasks"),
      "aria-keyshortcuts": isApplePlatform() ? "Meta+F" : "Control+F",
      autocomplete: "off",
      spellcheck: false,
      onkeydown,
      onfocus: () => (focused = true),
      onblur: () => (focused = false),
    }}
  />
  {#if value !== ""}
    <span class="end"><IconButton label={t("Clear search")} onclick={clear}><Icon name="x" size={16} /></IconButton></span>
  {:else if !focused}
    <kbd class="end hint" aria-hidden="true">{keys}</kbd>
  {/if}
</div>

<style>
  .search {
    position: relative;
  }
  /* Ghost search field at rest: no heavy box cutout until hovered or focused. */
  .search :global(input) {
    height: 2rem;
    padding-top: 0;
    padding-right: 2.25rem;
    padding-bottom: 0;
    padding-left: 1.75rem;
    border-color: transparent;
    border-radius: min(var(--radius-md), 0.5rem);
    background: transparent;
    box-shadow: none;
    font-size: var(--text-13);
  }
  .search :global(input:not(:placeholder-shown)) {
    background: color-mix(in oklch, var(--foreground) 4%, transparent);
  }
  .search :global(input::placeholder) {
    color: color-mix(in oklch, var(--muted-foreground) 66%, transparent);
  }
  @media (hover: hover) and (pointer: fine) {
    .search :global(input:hover:not(:disabled):not(:focus-visible)) {
      border-color: transparent;
      background: color-mix(in oklch, var(--foreground) 4.5%, transparent);
    }
  }
  /* Focus is a soft fill, as every text field's (`ui/TextInput`); the icon lights up. */
  .search :global(input:focus-visible) {
    border-color: transparent;
    background: color-mix(in oklch, var(--foreground) 7%, transparent);
  }
  .search:focus-within .icon {
    color: var(--foreground);
  }
  @media (pointer: coarse) {
    .search :global(input) {
      height: 2.75rem;
      font-size: var(--text-16);
    }
  }
  /* The browser's own clear button: this field has its own. */
  .search :global(input::-webkit-search-cancel-button) {
    appearance: none;
  }
  .icon {
    position: absolute;
    top: 50%;
    left: 0.5rem;
    display: inline-flex;
    color: color-mix(in oklch, var(--muted-foreground) 64%, transparent);
    transform: translateY(-50%);
    pointer-events: none;
  }
  .end {
    position: absolute;
    top: 50%;
    right: 0;
    display: inline-flex;
    transform: translateY(-50%);
  }
  /* Quiet inline shortcut hint inside the field's right edge, matching `⌘K` in the top bar. */
  .hint {
    right: 0.625rem;
    padding: 0;
    border: 0;
    background: transparent;
    color: color-mix(in oklch, var(--muted-foreground) 65%, transparent);
    font-family: var(--font-mono);
    font-size: var(--text-11);
    letter-spacing: 0.02em;
    line-height: 1;
    pointer-events: none;
  }
</style>
