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
  /* A native checkbox drawn as a track with a knob, as the date panel's All day switch: a pill, or the theme's control corners. */
  .switch {
    appearance: none;
    position: relative;
    flex: none;
    width: 2.25rem;
    height: 1.25rem;
    margin: 0;
    border-radius: var(--radius-control);
    background: var(--border);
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
    width: 1rem;
    height: 1rem;
    border-radius: max(0px, calc(var(--radius-control) - 0.125rem)); /* concentric with the track */
    background: var(--background);
    box-shadow: var(--shadow-xs);
    transition: translate var(--transition-duration-fast) var(--ease-out);
  }
  .switch:checked {
    background: var(--primary);
  }
  .switch:checked::after {
    translate: 1rem 0;
  }
  @media (prefers-reduced-motion: reduce) {
    .switch,
    .switch::after {
      transition: none;
    }
  }
</style>
