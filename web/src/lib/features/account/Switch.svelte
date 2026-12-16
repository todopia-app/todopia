<script lang="ts">
  // A settings switch (settings polish 2026-11-21): a native checkbox with `role="switch"`, drawn as a pill track with a
  // knob, shared by the settings sections. Data-agnostic: `checked` in, `onchange(on)` out.
  let {
    checked,
    describedby,
    onchange,
  }: { checked: boolean; describedby?: string; onchange: (on: boolean) => void } = $props();
</script>

<input
  type="checkbox"
  role="switch"
  class="switch"
  aria-describedby={describedby}
  {checked}
  onchange={(e) => onchange(e.currentTarget.checked)}
/>

<style>
  /* A native checkbox drawn as a track with a knob, calm tone matching the date panel's All day switch. */
  .switch {
    appearance: none;
    position: relative;
    flex: none;
    width: 2rem;
    height: 1.125rem;
    margin: 0;
    border-radius: var(--radius-full);
    background: color-mix(in oklch, var(--border) 95%, transparent);
    cursor: var(--cursor-hand);
    transition: background-color var(--transition-duration-fast) var(--ease-out);
  }
  .switch:disabled {
    cursor: var(--cursor-arrow);
  }
  .switch::after {
    content: "";
    position: absolute;
    top: 0.125rem;
    left: 0.125rem;
    width: 0.875rem;
    height: 0.875rem;
    border-radius: var(--radius-full);
    background: var(--background);
    box-shadow: var(--shadow-xs);
    transition: translate var(--transition-duration-fast) var(--ease-out);
  }
  .switch:checked {
    background: color-mix(in oklab, var(--foreground) 72%, var(--card));
  }
  .switch:checked::after {
    translate: 0.875rem 0;
  }
  @media (prefers-reduced-motion: reduce) {
    .switch,
    .switch::after {
      transition: none;
    }
  }
</style>
