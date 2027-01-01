<script lang="ts">
  import { onMount } from "svelte";
  import type { HTMLInputAttributes } from "svelte/elements";
  import { t } from "../core/i18n";
  import Icon from "./Icon.svelte";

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
  // A password field gets an eye that shows the typed text; the input keeps focus and its caret.
  const secret = $derived(type === "password");
  let shown = $state(false);
  const inputType = $derived(secret && shown ? "text" : type);
  // Feather's `eye` / `eye-off` (MIT): drawn only here, so they live beside it rather than in `icons.ts`.
  const EYE = '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle>';
  const EYE_OFF =
    '<path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"></path><line x1="1" y1="1" x2="23" y2="23"></line>';
  onMount(() => {
    if (autofocus) input?.focus();
  });
</script>

{#snippet reveal()}
  <!-- Outside the <label> and named by hidden text rather than `aria-label`: the field's accessible name stays
       its label alone, and `getByLabel("Password")` finds only the input. -->
  <button
    type="button"
    class="reveal"
    aria-pressed={shown}
    onpointerdown={(e) => e.preventDefault()}
    onclick={() => (shown = !shown)}
  >
    <Icon paths={shown ? EYE_OFF : EYE} size={16} />
    <span class="hidden-name">{shown ? t("Hide password") : t("Show password")}</span>
  </button>
{/snippet}

{#if label && secret}
  <div class="secret">
    <label class="field">
      <span class="label">{label}</span>
      <input bind:this={input} bind:value type={inputType} {placeholder} {...attrs} class="input" />
    </label>
    {@render reveal()}
  </div>
{:else if label}
  <label class="field">
    <span class="label">{label}</span>
    <input bind:this={input} bind:value {type} {placeholder} {...attrs} class="input" />
  </label>
{:else if secret}
  <div class="secret">
    <input bind:this={input} bind:value type={inputType} {placeholder} {...attrs} class="input" />
    {@render reveal()}
  </div>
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
    font-size: var(--text-13);
    font-weight: 500;
    color: var(--foreground);
  }
  /* A soft fill, no frame (owner 2026-12-21, "мягкая заливка"): the text colour at 4% at rest, 5.5% under the pointer,
     7% with focus, which is shown by the fill alone (no ring: `app.css`). Instant, no transition: a field that mounts focused
     (the sidebar's task draft) would fade from rest to focus, a flash. A pill at 32px (44px on a coarse pointer); the
     border stays, transparent, for an invalid field's red. */
  .input {
    box-sizing: border-box;
    width: 100%;
    height: 2rem;
    padding: 0 var(--space-3);
    border: 1px solid transparent;
    border-radius: var(--radius-md);
    background: color-mix(in oklch, var(--foreground) 4%, transparent);
    color: var(--foreground);
    font: inherit;
    font-size: var(--text-13);
  }
  /* The eye sits inside the pill's right end (the wrapper's bottom row is the input); the text stops before it. */
  .secret {
    position: relative;
  }
  .secret .input {
    padding-right: 2.25rem;
  }
  .reveal {
    position: absolute;
    bottom: 0.125rem;
    right: var(--space-1);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 1.75rem;
    height: 1.75rem;
    padding: 0;
    border: 0;
    border-radius: var(--radius-control);
    background: transparent;
    color: var(--muted-foreground);
    cursor: var(--cursor-hand);
  }
  .hidden-name {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  @media (hover: hover) and (pointer: fine) {
    .reveal:hover {
      color: var(--foreground);
    }
  }
  .input::placeholder {
    color: var(--muted-foreground);
  }
  .input:focus-visible {
    background: color-mix(in oklch, var(--foreground) 7%, transparent);
  }
  .input:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
  @media (hover: hover) and (pointer: fine) {
    .input:hover:not(:disabled):not(:focus-visible) {
      background: color-mix(in oklch, var(--foreground) 5.5%, transparent);
    }
  }
  @media (pointer: coarse) {
    .reveal {
      bottom: 0;
      width: 2.75rem;
      height: 2.75rem;
      right: 0;
    }
    .input {
      height: 2.75rem;
      /* iOS Safari zooms into inputs under 16px. */
      font-size: var(--text-16);
    }
  }
</style>
