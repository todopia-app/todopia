<script lang="ts" generics="Value extends string">
  import ChevronDown from '@lucide/svelte/icons/chevron-down';

  interface Props {
    value: Value;
    items: readonly (readonly [Value, string])[];
    /** What is being chosen, for a screen reader. */
    label: string;
    disabled?: boolean;
    onchange?: (value: Value) => void;
  }
  /** The only dropdown in the planner: change its look in `.sel`, never add a bare select. */
  let { value = $bindable(), items, label, disabled = false, onchange }: Props = $props();
</script>

<span class="sel">
  <select
    aria-label={label}
    {value}
    {disabled}
    onchange={(event) => {
      value = event.currentTarget.value as Value;
      onchange?.(value);
    }}
  >
    {#each items as [key, name] (key)}<option value={key}>{name}</option>{/each}
  </select>
  <ChevronDown size={16} aria-hidden="true" />
</span>
