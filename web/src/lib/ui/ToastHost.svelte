<script lang="ts">
  import { t } from "../core/i18n";
  import Button from "./Button.svelte";
  import Icon from "./Icon.svelte";
  import IconButton from "./IconButton.svelte";

  // Renders the notices it is given (their timers and the visible cap belong to the owner).
  // The live regions always exist, so a notice added later is announced: info notices politely,
  // errors assertively (a separate region, no `role="alert"` nested in a polite one). `lift` (px) raises the
  // stack above something floating at the bottom (the selection bar), set on the host alone.
  let {
    notices,
    onaction,
    ondismiss,
    lift = 0,
  }: {
    notices: { id: number; message: string; tone: "info" | "error"; actionLabel?: string }[];
    onaction: (id: number) => void;
    ondismiss: (id: number) => void;
    lift?: number;
  } = $props();
</script>

<div class="host" style:--toast-lift={lift > 0 ? `${lift}px` : undefined}>
  <div class="stack" aria-live="polite">
    {@render list(notices.filter((n) => n.tone !== "error"))}
  </div>
  <div class="stack" aria-live="assertive">
    {@render list(notices.filter((n) => n.tone === "error"))}
  </div>
</div>

{#snippet list(items: typeof notices)}
  {#each items as n (n.id)}
    <div class="toast" class:error={n.tone === "error"}>
      <span class="message">{n.message}</span>
      {#if n.actionLabel}
        <Button variant="ghost" onclick={() => onaction(n.id)}>{n.actionLabel}</Button>
      {/if}
      <IconButton label={t("Dismiss")} onclick={() => ondismiss(n.id)}>
        <Icon name="x" size={16} />
      </IconButton>
    </div>
  {/each}
{/snippet}

<style>
  .host {
    position: fixed;
    z-index: var(--z-toast);
    left: 0;
    right: 0;
    bottom: calc(var(--space-4) + var(--toast-lift, 0px));
    display: flex;
    flex-direction: column;
    align-items: center;
    padding: 0 var(--space-4);
    pointer-events: none;
  }
  /* The gap between the two regions only exists while both show a toast (an empty live region
     must stay in the layout and the accessibility tree, but must not add height). */
  .stack:has(.toast) + .stack:has(.toast) {
    margin-top: var(--space-2);
  }
  .stack {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--space-2);
    max-width: 100%;
  }
  .toast {
    pointer-events: auto;
    display: flex;
    align-items: center;
    gap: var(--space-2);
    box-sizing: border-box;
    max-width: min(32rem, 100%);
    padding: var(--space-1) var(--space-1) var(--space-1) var(--space-4);
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    background: var(--popover);
    color: var(--popover-foreground);
    font-size: var(--text-13);
    box-shadow: var(--shadow-lg);
  }
  /* --destructive is only ever a border or fill, never behind text (white on it fails AA). */
  .error {
    border-color: var(--destructive);
  }
  .message {
    padding: var(--space-1) 0;
    overflow-wrap: anywhere;
  }
</style>
