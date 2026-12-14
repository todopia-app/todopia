<script lang="ts">
  import { isApplePlatform } from "../../commands";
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
  <span class="icon" aria-hidden="true"><Icon name="search" size={16} /></span>
  <TextInput
    bind:value
    type="search"
    placeholder="Search tasks"
    attrs={{
      "aria-label": "Search tasks",
      "aria-keyshortcuts": isApplePlatform() ? "Meta+F" : "Control+F",
      autocomplete: "off",
      spellcheck: false,
      onkeydown,
      onfocus: () => (focused = true),
      onblur: () => (focused = false),
    }}
  />
  {#if value !== ""}
    <span class="end"><IconButton label="Clear search" onclick={clear}><Icon name="x" size={16} /></IconButton></span>
  {:else if !focused}
    <kbd class="end hint" aria-hidden="true">{keys}</kbd>
  {/if}
</div>

<style>
  .search {
    position: relative;
  }
  /* Room for the icon at the left and the hint or the clear button at the right. */
  .search :global(input) {
    padding-right: 2.25rem;
    padding-left: 2rem;
    font-size: var(--text-13);
  }
  @media (pointer: coarse) {
    .search :global(input) {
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
    left: var(--space-3);
    display: inline-flex;
    color: var(--muted-foreground);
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
  /* Loam's keyboard key (components.css `ds-kbd`), inside the field's right edge. */
  .hint {
    right: var(--space-3);
    padding: 0.0625rem 0.4rem;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--muted);
    color: var(--foreground);
    font-family: var(--font-mono);
    font-size: var(--text-11);
    line-height: 1.3;
    pointer-events: none;
  }
</style>
