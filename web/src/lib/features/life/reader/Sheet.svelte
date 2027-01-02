<script lang="ts">
  import type { Snippet } from 'svelte';
  import { prefersReducedMotion } from 'svelte/motion';
  import { fade, fly } from 'svelte/transition';

  /** A panel from below, on a phone. It goes with a press beside it or a pull down. */
  interface Props {
    label: string;
    /** Nearly as high as the screen, for a list. */
    tall?: boolean;
    /** What lies behind stays as bright as it is. */
    clear?: boolean;
    onclose: () => void;
    children: Snippet;
  }
  let { label, tall = false, clear = false, onclose, children }: Props = $props();

  const ENOUGH = 90;
  let pulled = $state(0);
  let from: number | null = null;
  const ms = $derived(prefersReducedMotion.current ? 0 : 240);

  function down(event: PointerEvent) {
    from = event.clientY;
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  }
  function move(event: PointerEvent) {
    if (from !== null) pulled = Math.max(0, event.clientY - from);
  }
  function up() {
    from = null;
    if (pulled > ENOUGH) onclose();
    else pulled = 0;
  }
</script>

<button type="button" class={['behind', { clear }]} aria-hidden="true" tabindex="-1" onclick={onclose} transition:fade={{ duration: ms }}></button>
<div class={['sheet-up', { tall, held: pulled > 0 }]} role="group" aria-label={label} style:translate="0 {pulled}px" transition:fly={{ y: 500, duration: ms, opacity: 1 }}>
  <div class="grip" role="presentation" onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={up}></div>
  {@render children()}
</div>

<style>
  .behind {
    position: absolute;
    inset: 0;
    z-index: 20;
    padding: 0;
    border: 0;
    background: rgb(0 0 0 / 34%);
  }
  .behind.clear {
    background: none;
  }
  .sheet-up {
    position: absolute;
    right: 0;
    bottom: 0;
    left: 0;
    z-index: 21;
    display: flex;
    flex-direction: column;
    max-width: 560px;
    max-height: min(70dvh, 560px);
    margin: 0 auto;
    padding: 0 20px calc(env(safe-area-inset-bottom, 0px) + 20px);
    overflow-y: auto;
    overscroll-behavior: contain;
    border-radius: 24px 24px 0 0;
    background: var(--card);
    box-shadow:
      0 0 0 1px var(--line),
      0 -12px 50px rgb(0 0 0 / 22%);
    transition: translate 0.2s;
  }
  .sheet-up.held {
    transition: none;
  }
  .tall {
    height: 86dvh;
    max-height: none;
    overflow: hidden;
  }
  .grip {
    position: sticky;
    top: 0;
    z-index: 1;
    flex: none;
    height: 26px;
    margin: 0 -20px;
    background: inherit;
    cursor: var(--cursor-hand);
    touch-action: none;
  }
  .grip::before {
    content: '';
    position: absolute;
    top: 9px;
    left: 50%;
    width: 38px;
    height: 5px;
    margin-left: -19px;
    border-radius: 3px;
    background: color-mix(in srgb, var(--ink) 22%, transparent);
  }
</style>
