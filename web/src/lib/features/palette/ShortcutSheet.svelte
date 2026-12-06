<script lang="ts">
  import { untrack } from "svelte";
  import { isApplePlatform, type Commands } from "../../commands";
  import { Dialog } from "../../ui";
  import { formatShortcut } from "../../widgets";
  import { shortcutGroups } from "./groups";
  import { isModK } from "./keys";

  // The cheat sheet `?` (spec M4a §6, M4c §8): every command with a key, available or not, grouped
  // by id prefix, built from the registry when it opens (titles for the current context; a key
  // binding's own title when its arguments do not resolve now; one row per title). `Esc` or ×
  // closes; the footer and `⌘K` switch to the palette (the shell passes no key through a modal, so
  // the sheet takes `⌘K` itself; elsewhere `Ctrl+K` would fall to the browser).
  let { commands, onclose, onpalette }: { commands: Commands; onclose: () => void; onpalette: () => void } = $props();

  const apple = isApplePlatform();
  const groups = untrack(() => shortcutGroups(commands, apple));
  const paletteKeys = formatShortcut("mod+k", apple);

  function onkeydown(e: KeyboardEvent) {
    if (e.isComposing || e.defaultPrevented || !isModK(e, apple)) return;
    e.preventDefault();
    onpalette();
  }
</script>

<svelte:window {onkeydown} />

<Dialog title="Keyboard shortcuts" dataAttrs={{ "data-overlay": "shortcuts" }} {onclose}>
  <div class="sheet">
    {#each groups as group (group.name)}
      <section>
        <h3 class="group">{group.name}</h3>
        <ul class="rows">
          {#each group.rows as row (`${row.id}:${row.title}`)}
            <li class="row">
              <span class="title">{row.title}</span>
              <span class="combo">{#each row.keys as k, i (i)}<kbd class="keys">{k}</kbd>{/each}</span>
            </li>
          {/each}
        </ul>
      </section>
    {/each}
    <div class="footer">
      <button type="button" class="link" onclick={onpalette}>Open the command palette <kbd class="keys">{paletteKeys}</kbd></button>
    </div>
  </div>
</Dialog>

<style>
  .sheet {
    display: flex;
    flex-direction: column;
    gap: var(--space-5);
  }
  .group {
    margin: 0 0 var(--space-2);
    color: var(--muted-foreground);
    font-size: var(--text-15);
    font-weight: 500;
  }
  .rows {
    display: flex;
    flex-direction: column;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-4);
    min-height: 2rem;
    font-size: var(--text-15);
  }
  .title {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .combo {
    display: flex;
    flex: none;
    gap: var(--space-1);
  }
  .keys {
    flex: none;
    padding: 0.0625rem var(--space-2);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--secondary);
    color: var(--secondary-foreground);
    font: inherit;
    font-size: var(--text-15);
  }
  .footer {
    display: flex;
    justify-content: flex-start;
    padding-top: var(--space-3);
    border-top: 1px solid var(--border);
  }
  .link {
    display: inline-flex;
    align-items: center;
    gap: var(--space-2);
    padding: var(--space-1) var(--space-2);
    margin-left: calc(-1 * var(--space-2));
    border: 0;
    border-radius: var(--radius-control);
    background: transparent;
    color: var(--foreground);
    font: inherit;
    font-size: var(--text-15);
    cursor: var(--cursor-hand);
  }
  @media (hover: hover) and (pointer: fine) {
    .link:hover {
      background: var(--accent);
      color: var(--accent-foreground);
    }
  }
</style>
