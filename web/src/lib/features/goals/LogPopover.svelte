<script lang="ts">
  import { onMount, untrack } from "svelte";
  import { Button, Popover } from "../../ui";
  import { editableValue, parseValue, type LogHint } from "./page";

  // A value in a popover under `anchor` (goals spec §6.3): Log progress ("<goal> — now", a live hint) and a history
  // row's Edit. The field starts with `initial`, selected; `Enter` or Save hands a parsed number to `onsave` (Save is
  // off while the text is no number); Cancel, `Esc` or a press outside close it. Mounted per opening, so it starts
  // afresh each time.
  let {
    anchor,
    name,
    label,
    initial,
    prefix,
    locale,
    hint,
    onsave,
    onclose,
  }: {
    anchor: HTMLElement | null;
    /** The popover's accessible name. */
    name: string;
    /** The line above the field. */
    label: string;
    initial: number;
    prefix: string;
    /** The page's number locale: the field shows `initial` in it and reads the typing by it. */
    locale: string;
    hint?: (value: number | undefined) => LogHint | undefined;
    onsave: (value: number) => void;
    onclose: () => void;
  } = $props();

  // The field starts from the value at opening; a later change of `initial` (a sync) does not overwrite the typing.
  let text = $state(untrack(() => editableValue(initial, locale)));
  let input = $state<HTMLInputElement>();
  const value = $derived(parseValue(text, prefix, locale));
  const shown = $derived(hint?.(value));

  onMount(() => {
    input?.focus();
    input?.select();
  });

  function save() {
    if (value !== undefined) onsave(value);
  }

  function onkeydown(e: KeyboardEvent) {
    if (e.key !== "Enter" || e.isComposing) return;
    e.preventDefault();
    save();
  }
</script>

<Popover {anchor} open label={name} placement="bottom-end" onclose={() => onclose()}>
  <div class="log">
    <p class="label">{label}</p>
    <input bind:this={input} bind:value={text} class="field" type="text" inputmode="decimal" autocomplete="off" aria-label="Value" {onkeydown} />
    <p class="hint" aria-live="polite">{#if shown?.passes}{`${shown.change} · `}<b>{shown.passes}</b>{:else if shown}{shown.next ? `${shown.change} · ${shown.next}` : shown.change}{/if}</p>
    <div class="actions">
      <Button variant="secondary" onclick={onclose}>Cancel</Button>
      <Button variant="primary" disabled={value === undefined} onclick={save}>Save</Button>
    </div>
  </div>
</Popover>

<style>
  .log {
    box-sizing: border-box;
    width: 18.75rem;
    padding: var(--space-4);
  }
  .label {
    margin: 0 0 var(--space-2);
    color: var(--muted-foreground);
    font-size: 13px;
  }
  .field {
    box-sizing: border-box;
    width: 100%;
    height: 3.25rem;
    padding: 0 var(--space-4);
    border: 1px solid var(--border);
    border-radius: var(--radius-control);
    background: var(--background);
    color: var(--foreground);
    font: inherit;
    font-size: 24px;
    font-weight: 650;
    font-variant-numeric: tabular-nums;
    outline: none;
  }
  .field:focus-visible,
  .field:focus {
    border-color: var(--muted-foreground);
  }
  .hint {
    min-height: 1.125rem;
    margin: var(--space-2) 2px var(--space-3);
    color: var(--muted-foreground);
    font-size: 13px;
  }
  .hint b {
    color: var(--foreground);
  }
  .actions {
    display: flex;
    justify-content: flex-end;
    gap: var(--space-2);
  }
</style>
