<script lang="ts">
  import { onMount } from "svelte";
  import type { HTMLInputAttributes } from "svelte/elements";

  // Without a `label` the caller must name the input through `attrs` (`aria-label`).
  let {
    value = $bindable(""),
    label,
    placeholder,
    type = "text",
    autofocus = false,
    attrs,
  }: {
    value?: string;
    label?: string;
    placeholder?: string;
    type?: string;
    autofocus?: boolean;
    /** Anything else for the `<input>` (`required`, `autocomplete`, `aria-*`, handlers, `data-*`). */
    attrs?: HTMLInputAttributes;
  } = $props();

  let input = $state<HTMLInputElement>();
  onMount(() => {
    if (autofocus) input?.focus();
  });
</script>

{#if label}
  <label class="field">
    <span class="label">{label}</span>
    <input bind:this={input} bind:value {type} {placeholder} {...attrs} class="input" />
  </label>
{:else}
  <input bind:this={input} bind:value {type} {placeholder} {...attrs} class="input" />
{/if}

<style>
  .field {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }
  .label {
    font-size: var(--text-15);
    font-weight: 500;
    color: var(--foreground);
  }
  /* Loam's input (components.css `ds-input`): --input surface, --border, a soft pill at 32px
     (44px on a coarse pointer). The focus ring stays outside (global `:focus-visible`, offset 2px);
     the border takes --ring too. */
  .input {
    box-sizing: border-box;
    width: 100%;
    height: 2rem;
    padding: 0 var(--space-3);
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    background: var(--input);
    color: var(--foreground);
    box-shadow: var(--shadow-2xs);
    font: inherit;
    font-size: var(--text-15);
    transition:
      border-color var(--transition-duration-fast) var(--ease-out),
      box-shadow var(--transition-duration-fast) var(--ease-out);
  }
  .input::placeholder {
    color: var(--muted-foreground);
  }
  .input:focus-visible {
    border-color: var(--ring);
  }
  .input:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
  @media (hover: hover) and (pointer: fine) {
    .input:hover:not(:disabled):not(:focus-visible) {
      border-color: color-mix(in oklab, var(--foreground) 20%, transparent);
    }
  }
  @media (pointer: coarse) {
    .input {
      height: 2.75rem;
      /* iOS Safari zooms into inputs under 16px. */
      font-size: var(--text-16);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .input {
      transition: none;
    }
  }
</style>
