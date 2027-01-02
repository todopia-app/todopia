<script lang="ts">
  import { onDestroy, tick, untrack } from "svelte";
  import { t as tr } from "../../core/i18n";
  import type { Commands } from "../../commands";
  import { liveGoal } from "../../model/goal";
  import type { SyncEngine } from "../../sync";

  // A goal's description under its name (the field `why`; spec 2027-01-02): plain text with its line breaks, four lines until
  // "Show more". A press on it, or "Add a description…", turns it into a field in its place; leaving the field, `Esc`, the
  // page closing and the tab hiding save it (`goal.edit`, one undo step), and an unchanged text writes nothing, so a change
  // from another device stays. Without access it reads only; what was typed before the access ended is still saved.
  let { engine, commands, goalId }: { engine: SyncEngine; commands: Commands; goalId: string } = $props();

  const text = $derived(liveGoal(engine, goalId)?.why ?? "");
  let draft = $state<string>();
  /** The stored text the draft began from, or was last saved as. */
  let saved = "";
  /** The keyboard opened the field, so `Esc` gives the focus back to the button it came from. */
  let byKey = false;
  let expanded = $state(false);
  let height = $state(0);
  let shown = $state<HTMLParagraphElement | null>();
  let button = $state<HTMLButtonElement | null>();
  const overflows = $derived.by(() => {
    void text;
    return !!shown && height > 0 && shown.scrollHeight > height + 1;
  });

  function edit(e: MouseEvent) {
    if (!commands.canEdit) return;
    byKey = e.detail === 0;
    saved = text;
    draft = text;
  }

  function save() {
    if (draft === undefined || liveGoal(engine, goalId) === undefined) return;
    const why = draft.trim();
    if (why === saved) return;
    saved = why;
    commands.runSaved("goal.edit", { id: goalId, fields: { why } });
  }

  function close() {
    save();
    draft = undefined;
  }

  async function onkeydown(e: KeyboardEvent) {
    if (e.isComposing || !(e.key === "Escape" || (e.key === "Enter" && (e.metaKey || e.ctrlKey)))) return;
    e.preventDefault();
    e.stopPropagation();
    close();
    await tick();
    if (byKey) button?.focus();
  }

  /** The field opens with the caret after the text. */
  function begin(el: HTMLTextAreaElement) {
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }

  // A drag that selects words in the text is no press on it.
  const press = (e: MouseEvent) => getSelection()?.isCollapsed !== false && edit(e);

  $effect(() => untrack(() => engine.onHide(save)));
  onDestroy(save);
</script>

{#if draft !== undefined}
  <textarea class="goal-desc-field" rows="3" maxlength="5000" aria-label={tr("Description")} placeholder={tr("Add a description…")} bind:value={draft} onblur={close} {onkeydown} {@attach begin}></textarea>
{:else if text}
  <div class="goal-desc">
    <!-- The pointer's way in; the keyboard's and a screen reader's is the button after it. -->
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
    <p class="goal-desc-text" class:clamped={!expanded} class:editable={commands.canEdit} bind:this={shown} bind:clientHeight={height} onclick={press}>{text}</p>
    {#if expanded || overflows}
      <button type="button" class="goal-desc-quiet" aria-expanded={expanded} onclick={() => (expanded = !expanded)}>{expanded ? tr("Show less") : tr("Show more")}</button>
    {/if}
    {#if commands.canEdit}<button type="button" class="goal-desc-quiet keys" bind:this={button} onclick={edit}>{tr("Edit description")}</button>{/if}
  </div>
{:else if commands.canEdit}
  <button type="button" class="goal-desc-quiet" bind:this={button} onclick={edit}>{tr("Add a description…")}</button>
{/if}

<style>
  .goal-desc {
    position: relative;
    max-width: 44rem;
  }
  .goal-desc-text {
    margin: 0;
    overflow-wrap: anywhere;
    color: color-mix(in oklch, var(--foreground) 78%, transparent);
    font-size: var(--text-14);
    line-height: 1.5;
    white-space: pre-line;
  }
  .goal-desc-text.editable {
    cursor: text;
  }
  .goal-desc-text.clamped {
    display: -webkit-box;
    overflow: hidden;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 4;
    line-clamp: 4;
  }
  .goal-desc-quiet {
    padding: 0.125rem 0;
    border: 0;
    background: none;
    color: var(--muted-foreground);
    font: inherit;
    font-size: var(--text-14);
    cursor: var(--cursor-hand);
  }
  .keys {
    margin-left: 0.75rem;
  }
  /* Seen only when the keyboard reaches it: the text itself is the pointer's button. */
  .keys:not(:focus-visible) {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    margin: 0;
    padding: 0;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  /* The field lies where the text lay: its padding hangs outside, so the words do not move. */
  .goal-desc-field {
    display: block;
    box-sizing: border-box;
    width: calc(100% + 1.25rem);
    max-width: 45.25rem;
    min-height: 3.75rem;
    max-height: 60vh;
    margin: -0.1875rem -0.625rem;
    padding: 0.1875rem 0.625rem;
    border: 0;
    border-radius: var(--radius-md);
    outline: none;
    background: color-mix(in oklch, var(--foreground) 5%, transparent);
    color: var(--foreground);
    font: inherit;
    font-size: var(--text-14);
    line-height: 1.5;
    resize: none;
    field-sizing: content;
  }
  .goal-desc-field::placeholder {
    color: var(--muted-foreground);
  }
  @media (hover: hover) and (pointer: fine) {
    .goal-desc-quiet:hover {
      color: var(--foreground);
    }
  }
  @media (max-width: 767px) {
    .goal-desc-quiet:not(.keys) {
      min-height: 2.75rem;
    }
    .goal-desc-field {
      font-size: 1rem;
    }
  }
</style>
