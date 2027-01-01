<script lang="ts">
  import { tick } from "svelte";
  import { t as tr } from "../core/i18n";
  import type { Commands } from "../commands";
  import { hueOf } from "../model/list";
  import { cleanTagName, findTagByName, liveTags, liveTagsOf } from "../model/tag";
  import type { SyncEngine, Tag } from "../sync";
  import { Icon, anchorFloating } from "../ui";
  import { TAG } from "./task-editor-icons";

  // The task editor's tags (spec M2c §6.4): a chip per live tag of the task (`×` =
  // `task.removeTag`; the focus then moves to the next chip's ×, the previous one or the `+`) and
  // a `+` that opens an inline combobox. Typing filters the live tags not on
  // the task (substring, case-insensitive; an exact match first); `↑↓` move the active option
  // (kept by key, wrapping), `Enter` or a click adds it (`task.addTag {tagId}`); a valid name no
  // live tag has (any case) offers "Create tag "x"" (`task.addTag {name}`). Whitespace is refused
  // inline. `Backspace` in the empty field removes the last chip; `Esc` (or leaving the field) closes it, `Esc` without
  // reaching the layers around it. Picking keeps the field open and empty for the next tag.
  let { engine, commands, taskId }: { engine: SyncEngine; commands: Commands; taskId: string } = $props();

  type Option = { key: string; label: string; tag?: Tag; name?: string };

  const tags = $derived(liveTagsOf(engine, taskId));
  let open = $state(false);
  let query = $state("");
  let activeKey = $state<string | null>(null);
  let input = $state<HTMLInputElement>();
  let list = $state<HTMLElement>();
  let addButton = $state<HTMLButtonElement>();
  const removeButtons: Record<string, HTMLButtonElement | undefined> = {};

  // A chip's × unmounts the button that has the focus; the focus moves to the chip that took its
  // place, else the one before, else the `+`, so it stays in the editor (keys such as `⌘Z` keep
  // reaching it) instead of falling to the page.
  async function removeAt(index: number, tagId: string) {
    commands.run("task.removeTag", { id: taskId, tagId });
    await tick();
    const lost = document.activeElement === null || document.activeElement === document.body;
    if (!lost) return;
    const next = tags[index] ?? tags[index - 1];
    ((next && removeButtons[next.id]) || input || addButton)?.focus();
  }
  const listId = $props.id();

  const error = $derived.by(() => {
    if (/[\s\u0085]/u.test(query)) return tr("Tags cannot contain spaces");
    if (query !== "" && cleanTagName(query) === null) return tr("A tag name is at most 64 characters");
    return null;
  });

  const options = $derived.by((): Option[] => {
    if (!open || error !== null) return [];
    const on = new Set(tags.map((t) => t.id));
    const q = query.toLowerCase();
    const matches = liveTags(engine).filter((t) => !on.has(t.id) && t.name.toLowerCase().includes(q));
    // The tag named exactly as typed (any case) ranks first, so `Enter` after a full name adds it.
    const exact = matches.filter((t) => t.name.toLowerCase() === q);
    const out: Option[] = [...exact, ...matches.filter((t) => !exact.includes(t))].map((t) => ({ key: t.id, label: t.name, tag: t }));
    const name = cleanTagName(query);
    if (name !== null && findTagByName(engine, name) === undefined) {
      out.push({ key: "create", label: tr("Create tag \"{name}\"", { name }), name });
    }
    return out;
  });

  // The active option is kept by key; when it is gone, the first one is active.
  const active = $derived(options.find((o) => o.key === activeKey) ?? options[0]);

  async function show() {
    // Without access (billing spec §5.4) no field opens: the paywall does.
    if (!commands.canEdit) return void commands.run("billing.open");
    open = true;
    query = "";
    activeKey = null;
    await tick();
    input?.focus();
  }

  async function hide(refocus: boolean) {
    open = false;
    query = "";
    if (!refocus) return;
    await tick();
    addButton?.focus();
  }

  function pick(o: Option) {
    if (o.tag) commands.run("task.addTag", { id: taskId, tagId: o.tag.id });
    else if (o.name !== undefined) commands.run("task.addTag", { id: taskId, name: o.name });
    query = "";
    activeKey = null;
  }

  function move(step: number) {
    if (options.length === 0) return;
    const i = active ? options.indexOf(active) : -1;
    activeKey = options[(i + step + options.length) % options.length]!.key;
  }

  function onKeydown(e: KeyboardEvent) {
    if (e.isComposing) return;
    switch (e.key) {
      case "ArrowDown":
      case "ArrowUp":
        e.preventDefault();
        move(e.key === "ArrowDown" ? 1 : -1);
        break;
      case "Enter":
        e.preventDefault();
        if (active) pick(active);
        break;
      case "Escape":
        e.preventDefault();
        e.stopPropagation();
        void hide(true);
        break;
      case "Backspace": {
        const last = tags.at(-1);
        if (query === "" && last) {
          e.preventDefault();
          commands.run("task.removeTag", { id: taskId, tagId: last.id });
        }
        break;
      }
    }
  }

  // The list floats at the input (fixed, like a menu: flipped above when there is no room below), so the
  // popover or dialog around the editor neither clips it nor grows with it. It stays in the field's DOM:
  // a press on it is inside the editor, and leaving the field still closes it.
  $effect(() => {
    if (!list || !input) return;
    return anchorFloating(input, list);
  });

  // Leaving the field closes it (a press on an option keeps the focus, see `onmousedown`).
  function onFocusout(e: FocusEvent) {
    if (!(e.relatedTarget instanceof Node && e.currentTarget instanceof Node && e.currentTarget.contains(e.relatedTarget))) void hide(false);
  }
</script>

{#each tags as t, i (t.id)}
  <span class="chip" style:--hue-ink="var(--pop-{hueOf(t.color)}-ink)" style:--hue-surface="var(--pop-{hueOf(t.color)}-surface)">
    <span class="name">{t.name}</span>
    <button bind:this={removeButtons[t.id]} type="button" class="remove" aria-label={tr("Remove tag {name}", { name: t.name })} onclick={() => removeAt(i, t.id)}>
      <Icon name="x" size={16} />
    </button>
  </span>
{/each}
{#if open}
  <span class="field" onfocusout={onFocusout}>
    <input
      bind:this={input}
      bind:value={query}
      class="input"
      role="combobox"
      aria-label={tr("Add tag")}
      aria-autocomplete="list"
      aria-expanded={options.length > 0}
      aria-controls={listId}
      aria-activedescendant={active ? `${listId}-${active.key}` : undefined}
      aria-invalid={error !== null}
      aria-describedby={error !== null ? `${listId}-error` : undefined}
      autocomplete="off"
      spellcheck="false"
      placeholder={tr("Tag")}
      onkeydown={onKeydown}
    />
    {#if error !== null}
      <span id="{listId}-error" class="error" role="alert">{error}</span>
    {/if}
    {#if options.length > 0}
      <ul bind:this={list} id={listId} class="options" role="listbox" aria-label={tr("Tags")}>
        {#each options as o (o.key)}
          <!-- Focus stays in the field and the keyboard works through it (aria-activedescendant); an option only takes the pointer. -->
          <!-- svelte-ignore a11y_click_events_have_key_events -->
          <li
            id="{listId}-{o.key}"
            class="option"
            class:create={o.name !== undefined}
            role="option"
            aria-selected={o === active}
            onmousedown={(e) => e.preventDefault()}
            onpointermove={() => (activeKey = o.key)}
            onclick={() => pick(o)}
          >
            {#if o.tag}<span class="dot" style:background="var(--pop-{hueOf(o.tag.color)}-ink)"></span>{/if}
            {o.label}
          </li>
        {/each}
      </ul>
    {/if}
  </span>
{:else}
  <button bind:this={addButton} type="button" class="add" aria-label={tr("Add tag")} title={tr("Add tag")} onclick={show}>
    <Icon paths={TAG} size={15} />
  </button>
{/if}

<style>
  /* A pill in the tag's pastel surface (spec §6.4). */
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 0.125rem;
    box-sizing: border-box;
    height: 1.75rem;
    padding: 0 0.25rem 0 var(--space-2);
    border-radius: var(--radius-control);
    background: var(--hue-surface);
    color: var(--hue-ink);
    font-size: var(--text-13);
  }
  .name::before {
    content: "#";
    opacity: 0.7;
  }
  .remove,
  .add {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex: none;
    padding: 0;
    border: 0;
    border-radius: var(--radius-control);
    background: transparent;
    color: inherit;
    cursor: var(--cursor-hand);
    touch-action: manipulation;
  }
  .remove {
    width: 1.25rem;
    height: 1.25rem;
  }
  .add {
    width: 1.75rem;
    height: 1.75rem;
    color: color-mix(in oklch, var(--muted-foreground) 72%, transparent);
  }
  @media (hover: hover) and (pointer: fine) {
    .remove:hover,
    .add:hover {
      background: var(--accent);
      color: var(--accent-foreground);
    }
  }
  @media (pointer: coarse) {
    .chip,
    .add {
      height: 2.75rem;
    }
    .add {
      width: 2.75rem;
    }
    .remove {
      width: 2rem;
      height: 2rem;
    }
  }
  .field {
    display: inline-flex;
    flex-direction: column;
  }
  .input {
    box-sizing: border-box;
    width: 9rem;
    height: 1.75rem;
    padding: 0 var(--space-2);
    border: 1px solid transparent;
    border-radius: var(--radius-control);
    outline: none;
    background: color-mix(in oklch, var(--foreground) 4%, transparent);
    color: var(--foreground);
    font: inherit;
    font-size: var(--text-13);
  }
  /* Focus: the soft fill of every text field (`ui/TextInput`). */
  .input:focus {
    background: color-mix(in oklch, var(--foreground) 7%, transparent);
  }
  .input[aria-invalid="true"] {
    border-color: var(--pop-red-border);
  }
  @media (pointer: coarse) {
    .input {
      height: 2.75rem;
      font-size: var(--text-16);
    }
  }
  .error {
    margin-top: 0.125rem;
    color: var(--pop-red-ink);
    font-size: var(--text-13);
  }
  .options {
    margin: 0;
    list-style: none;
    position: fixed;
    top: 0;
    left: 0;
    z-index: var(--z-menu);
    box-sizing: border-box;
    min-width: 12rem;
    max-height: min(14rem, calc(100vh - 2 * 0.5rem));
    overflow-y: auto;
    padding: var(--space-1);
    border: 1px solid var(--border);
    border-radius: var(--radius-menu);
    background: var(--popover);
    color: var(--popover-foreground);
    box-shadow: var(--shadow-lg);
  }
  .option {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    height: 2rem;
    padding: 0 var(--space-3);
    border-radius: var(--radius-control);
    font-size: var(--text-13);
    white-space: nowrap;
    cursor: var(--cursor-hand);
  }
  .option[aria-selected="true"] {
    background: var(--accent);
    color: var(--accent-foreground);
  }
  .option.create {
    color: var(--muted-foreground);
  }
  .option.create[aria-selected="true"] {
    color: var(--accent-foreground);
  }
  @media (pointer: coarse) {
    .option {
      height: 2.75rem;
    }
  }
  .dot {
    flex: none;
    width: 0.5rem;
    height: 0.5rem;
    border-radius: var(--radius-full);
  }
</style>
