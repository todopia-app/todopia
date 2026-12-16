<script lang="ts">
  import { onMount, untrack } from "svelte";
  import { Popover } from "../../ui";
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
    unit = "",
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
    /** Optional trailing unit label (e.g. "subs", "km"), shown inside the input box. */
    unit?: string;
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
  const changeParts = $derived.by(() => {
    const ch = shown?.change;
    if (!ch) return undefined;
    const idx = ch.indexOf(" since ");
    if (idx <= 0) return { delta: "", rest: ch, positive: false };
    const delta = ch.slice(0, idx);
    return { delta, rest: ch.slice(idx), positive: delta.startsWith("+") };
  });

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
    <div class="field-wrap">
      {#if prefix}<span class="affix prefix" aria-hidden="true">{prefix}</span>{/if}
      <input bind:this={input} bind:value={text} class="field" type="text" inputmode="decimal" autocomplete="off" aria-label="Value" {onkeydown} />
      {#if unit}<span class="affix unit" aria-hidden="true">{unit}</span>{/if}
    </div>
    <p class="hint" aria-live="polite">
      {#if changeParts}
        {#if changeParts.delta}<span class="delta" class:positive={changeParts.positive}>{changeParts.delta}</span>{/if}{changeParts.rest}{#if shown?.passes} · <b>{shown.passes}</b>{:else if shown?.next}{` · ${shown.next}`}{/if}
      {/if}
    </p>
    <div class="actions">
      <button type="button" class="cancel" onclick={onclose}>Cancel</button>
      <button type="button" class="save" disabled={value === undefined} onclick={save}>Save <kbd aria-hidden="true">↵</kbd></button>
    </div>
  </div>
</Popover>

<style>
  .log {
    box-sizing: border-box;
    width: 18rem;
    padding: 0.875rem;
  }
  .label {
    margin: 0 0 0.5rem;
    color: color-mix(in oklch, var(--muted-foreground) 85%, transparent);
    font-size: var(--text-12);
    font-weight: 500;
  }
  .field-wrap {
    display: flex;
    align-items: center;
    gap: 0.3125rem;
    box-sizing: border-box;
    width: 100%;
    height: 2.75rem;
    padding: 0 0.75rem;
    border-radius: var(--radius-control);
    background: var(--background);
    box-shadow: inset 0 0 0 1px color-mix(in oklch, var(--border) 82%, transparent);
    transition: box-shadow 120ms var(--ease-out);
  }
  .field-wrap:focus-within {
    box-shadow:
      inset 0 0 0 1px color-mix(in oklab, var(--goal-ink, var(--ring)) 55%, var(--border)),
      0 0 0 3px color-mix(in oklab, var(--goal-ink, var(--ring)) 14%, transparent);
  }
  .affix {
    flex: none;
    color: color-mix(in oklch, var(--muted-foreground) 68%, transparent);
    user-select: none;
  }
  .prefix {
    font-size: 1.25rem;
    font-weight: 500;
  }
  .unit {
    font-size: var(--text-13);
  }
  .field {
    flex: 1;
    min-width: 0;
    height: 100%;
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--foreground);
    font: inherit;
    font-size: 1.375rem;
    font-weight: 600;
    letter-spacing: -0.02em;
    font-variant-numeric: tabular-nums;
    outline: none;
  }
  .hint {
    min-height: 1.125rem;
    margin: 0.5rem 2px 0.875rem;
    color: var(--muted-foreground);
    font-size: var(--text-12);
    font-variant-numeric: tabular-nums;
  }
  .delta {
    color: var(--foreground);
    font-weight: 500;
  }
  .delta.positive,
  .hint b {
    color: var(--goal-ink, var(--foreground));
    font-weight: 600;
  }
  .actions {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 0.375rem;
  }
  .cancel,
  .save {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.375rem;
    height: 1.875rem;
    padding: 0 0.75rem;
    border: 0;
    border-radius: var(--radius-control);
    font: inherit;
    font-size: var(--text-13);
    font-weight: 500;
    cursor: var(--cursor-hand);
  }
  .cancel {
    background: transparent;
    color: var(--muted-foreground);
  }
  .save {
    background: var(--card);
    color: var(--foreground);
    box-shadow:
      inset 0 0 0 1px color-mix(in oklch, var(--border) 78%, transparent),
      var(--shadow-xs);
  }
  .save:disabled {
    opacity: 0.45;
    cursor: default;
  }
  .save kbd {
    color: color-mix(in oklch, var(--muted-foreground) 65%, transparent);
    font-family: var(--font-mono);
    font-size: 0.6875rem;
    line-height: 1;
  }
  @media (hover: hover) and (pointer: fine) {
    .cancel:hover {
      background: var(--accent);
      color: var(--accent-foreground);
    }
    .save:not(:disabled):hover {
      background: var(--accent);
      color: var(--accent-foreground);
      box-shadow:
        inset 0 0 0 1px color-mix(in oklch, var(--border) 95%, transparent),
        var(--shadow-sm);
    }
  }
</style>
