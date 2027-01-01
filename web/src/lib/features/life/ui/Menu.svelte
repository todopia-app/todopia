<script lang="ts">
  import Ellipsis from '@lucide/svelte/icons/ellipsis';
  import { tick, type Snippet } from 'svelte';
  import { giveBack, isByKeys } from './give-back';
  import type { LucideIcon } from './icons';

  export interface MenuItem {
    name: string;
    icon: LucideIcon;
    run: () => void;
  }
  interface Props {
    /** Whose options they are: “Options for Read”. */
    label: string;
    items: MenuItem[];
    /** Class of the three dots. */
    trigger: string;
    open?: boolean;
    disabled?: boolean;
    /** Something above the items that keeps the menu open, like a stepper. */
    header?: Snippet;
  }
  let { label, items, trigger, open = $bindable(false), disabled = false, header }: Props = $props();

  let button: HTMLButtonElement;
  let list = $state<HTMLElement>();
  let byKeys = true;

  async function toggle(event: MouseEvent) {
    open = !open;
    byKeys = isByKeys();
    // `detail` is 0 when a key opened it.
    if (!open || event.detail) return;
    await tick();
    list?.querySelector('button')?.focus();
  }

  function choose(item: MenuItem) {
    open = false;
    // Before running it: a dialog that opens gives the focus back to the dots.
    giveBack(button, byKeys);
    item.run();
  }

  function closeOutside(event: PointerEvent) {
    if (open && !list?.contains(event.target as Node) && !button.contains(event.target as Node)) open = false;
  }

  function move(event: KeyboardEvent) {
    if (!open) return;
    if (event.key === 'Escape') {
      event.stopPropagation();
      open = false;
      giveBack(button, byKeys);
      return;
    }
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (!step || !list) return;
    event.preventDefault();
    const buttons = [...list.querySelectorAll('button')];
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    buttons[(at + step + buttons.length) % buttons.length]?.focus();
  }

  function closeWhenLeft(event: FocusEvent) {
    const next = event.relatedTarget as Node | null;
    if (next && !list?.contains(next) && !button.contains(next)) open = false;
  }
</script>

<svelte:window onpointerdown={closeOutside} onkeydown={move} />

<button type="button" class={trigger} aria-label={label} aria-expanded={open} {disabled} bind:this={button} onclick={toggle}><Ellipsis size={17} /></button>
{#if open}
  <div class="menu" role="group" aria-label={label} bind:this={list} onfocusout={closeWhenLeft}>
    {@render header?.()}
    {#each items as item (item.name)}
      <button type="button" onclick={() => choose(item)}><item.icon size={14} />{item.name}</button>
    {/each}
  </div>
{/if}
