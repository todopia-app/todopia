<script lang="ts" generics="Item extends string">
  interface Props {
    value: Item;
    items: readonly Item[];
    /** What each is called; without it an item is its own name. */
    names?: Record<Item, string>;
    /** What is being chosen, for a screen reader. */
    label: string;
    onchange: (item: Item) => void;
  }
  let { value, items, names, label, onchange }: Props = $props();
</script>

<div class="seg" role="group" aria-label={label}>
  {#each items as item (item)}
    <button type="button" class={{ on: item === value }} aria-pressed={item === value} onclick={() => onchange(item)}>{names?.[item] ?? item}</button>
  {/each}
</div>
