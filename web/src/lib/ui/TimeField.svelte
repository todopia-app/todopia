<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import { t } from "../core/i18n";
  import { formatTime, parseTime } from "../core/time";
  import Icon from "./Icon.svelte";
  import { anchorFloating } from "./position";
  import TextInput from "./TextInput.svelte";

  // A time of day as a combobox: type it (`core/time` `parseTime`: `930`, `9:30pm`, ...) or pick from
  // the list the owner supplies (the 15-minute steps, durations for an end time). Controlled: `value`
  // is the minute of day and a commit calls `onchange`, so a change the owner refuses snaps back.
  // `Enter` and blur commit what was typed (text that is not a time shows "Not a time" and keeps the
  // value); `Esc` reverts, and while the list is open or there is something to revert it does not
  // bubble, so the panel around the field closes on the next `Esc` only. A field removed while
  // it holds a draft commits it like a blur. `error` is the owner's message (an end before the start).
  // `readonly` shows the value and takes focus, but nothing can be typed and the list never opens.
  let {
    value,
    hour12,
    suggestions,
    onchange,
    error,
    label = t("Time"),
    readonly = false,
  }: {
    /** Minute of day, 0–1440. */
    value: number;
    hour12: boolean;
    suggestions: { minute: number; label: string }[];
    onchange: (minute: number) => void;
    error?: string;
    /** The accessible name of the field. */
    label?: string;
    readonly?: boolean;
  } = $props();

  const uid = $props.id();
  const listId = `${uid}-list`;
  const messageId = `${uid}-message`;
  const optionId = (i: number) => `${uid}-option-${i}`;

  let wrap = $state<HTMLElement>();
  let list = $state<HTMLElement>();
  // What the user typed, until it is committed or reverted; null shows the value.
  let draft = $state<string | null>(null);
  // The same text, plain: a blur and the field's removal can commit within one teardown, where the
  // reactive `draft` may still show the text the first of them already took.
  let typed: string | null = null;
  let notATime = $state(false);
  let open = $state(false);
  let active = $state(-1);
  // Whether an arrow key chose `active`: only then does Enter pick it instead of committing the text.
  let navigated = false;

  // A mouse press that focuses the field selects its text on focus; the mouseup after it would
  // collapse that selection again (WebKit), so the first one is swallowed.
  let focusedByMouse = false;

  const expanded = $derived(open && suggestions.length > 0);
  const text = $derived(draft ?? formatTime(value, hour12));
  const message = $derived(notATime ? t("Not a time") : error);

  function openList() {
    if (readonly) return;
    active = suggestions.findIndex((s) => s.minute === value);
    navigated = false;
    open = true;
  }

  function revert() {
    draft = typed = null;
    notATime = false;
  }

  function commit() {
    open = false;
    if (typed === null) return;
    const minute = parseTime(typed);
    if (minute === null) {
      notATime = true;
      return;
    }
    revert();
    if (minute !== value) onchange(minute);
  }

  // A field removed while it holds a draft (the panel around it closed on a press outside: that
  // unmounts it before a blur fires, in WebKit and when the owner is torn down) commits it as a
  // blur would: a valid time is applied, anything else is dropped with the field.
  onDestroy(commit);

  function pick(minute: number) {
    revert();
    open = false;
    if (minute !== value) onchange(minute);
  }

  function onkeydown(e: KeyboardEvent) {
    if (e.isComposing || e.altKey || e.ctrlKey || e.metaKey) return;
    switch (e.key) {
      case "ArrowDown":
      case "ArrowUp": {
        e.preventDefault();
        if (!open) {
          openList();
          break;
        }
        const n = suggestions.length;
        if (n === 0) break;
        active = e.key === "ArrowDown" ? (active + 1) % n : active < 0 ? n - 1 : (active - 1 + n) % n;
        navigated = true;
        break;
      }
      case "Enter":
        e.preventDefault();
        if (open && navigated && active >= 0) pick(suggestions[active]!.minute);
        else commit();
        break;
      case "Escape":
        if (!open && draft === null && !notATime) return; // nothing to undo: the panel around it takes it
        e.preventDefault();
        e.stopPropagation();
        open = false;
        revert();
        break;
    }
  }

  function oninput(e: Event) {
    draft = typed = (e.currentTarget as HTMLInputElement).value;
    notATime = false;
    if (!open) openList();
    navigated = false;
    active = suggestions.findIndex((s) => s.minute === parseTime(draft ?? ""));
  }

  // The list floats at the field (fixed, like a menu) so a scrolling panel does not clip it, and
  // opens with the current value in the middle.
  $effect(() => {
    if (!list || !wrap) return;
    list.style.minWidth = `${wrap.offsetWidth}px`;
    const el = untrack(() => list!.children[active]) as HTMLElement | undefined;
    if (el) list.scrollTop = el.offsetTop - (list.clientHeight - el.offsetHeight) / 2;
    return anchorFloating(wrap, list);
  });

  // An arrow key keeps the active option inside the list's visible part.
  $effect(() => {
    const el = list?.children[active] as HTMLElement | undefined;
    if (!list || !el) return;
    if (el.offsetTop < list.scrollTop) list.scrollTop = el.offsetTop;
    else if (el.offsetTop + el.offsetHeight > list.scrollTop + list.clientHeight) {
      list.scrollTop = el.offsetTop + el.offsetHeight - list.clientHeight;
    }
  });
</script>

<div class="time">
  <div class="field" bind:this={wrap}>
  <TextInput
    value={text}
    attrs={{
      role: "combobox",
      "aria-label": label,
      "aria-expanded": expanded,
      "aria-controls": expanded ? listId : undefined,
      "aria-autocomplete": "list",
      "aria-activedescendant": open && active >= 0 ? optionId(active) : undefined,
      "aria-invalid": message ? true : undefined,
      "aria-describedby": message ? messageId : undefined,
      autocomplete: "off",
      readonly,
      spellcheck: false,
      onmousedown: (e) => {
        focusedByMouse = document.activeElement !== e.currentTarget;
      },
      onmouseup: (e) => {
        if (!focusedByMouse) return;
        focusedByMouse = false;
        e.preventDefault();
      },
      onfocus: (e) => {
        e.currentTarget.select();
        openList();
      },
      onclick: () => {
        if (!open) openList();
      },
      onblur: () => {
        focusedByMouse = false;
        commit();
      },
      onkeydown,
      oninput,
    }}
  />
  {#if expanded}
    <!-- Pressing an option must not take focus from the field (that would commit and close first). -->
    <ul bind:this={list} class="list" id={listId} role="listbox" aria-label={label} onmousedown={(e) => e.preventDefault()}>
      {#each suggestions as s, i (s.minute)}
        <!-- Focus stays in the field and the keyboard works through it (aria-activedescendant); an option only takes the pointer. -->
        <li
          class="option"
          id={optionId(i)}
          role="option"
          aria-selected={s.minute === value}
          data-active={i === active ? "true" : undefined}
          onclick={() => pick(s.minute)}
          onkeydown={() => {}}
        >
          <span>{s.label}</span>
          {#if s.minute === value}<Icon name="check" size={16} />{/if}
        </li>
      {/each}
    </ul>
  {/if}
  </div>
  {#if message}<div class="message" id={messageId} role="alert">{message}</div>{/if}
</div>

<style>
  .time {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }
  .time :global(input[aria-invalid="true"]) {
    border-color: var(--pop-red-ink);
  }
  .message {
    font-size: var(--text-13);
    color: var(--pop-red-ink);
  }
  .list {
    margin: 0;
    list-style: none;
    position: fixed;
    top: 0;
    left: 0;
    z-index: var(--z-menu);
    box-sizing: border-box;
    max-height: min(14rem, calc(100vh - 2 * 0.5rem));
    overflow-y: auto;
    padding: var(--space-1);
    border: 1px solid var(--border);
    border-radius: var(--radius-menu);
    background: var(--popover);
    color: var(--popover-foreground);
    box-shadow: var(--shadow-lg);
    outline: none;
  }
  .option {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-4);
    box-sizing: border-box;
    height: 2rem;
    padding: 0 var(--space-3);
    border-radius: var(--radius-control);
    font-size: var(--text-13);
    font-variant-numeric: tabular-nums;
    cursor: var(--cursor-hand);
    touch-action: manipulation;
  }
  .option[data-active="true"] {
    background: var(--accent);
    color: var(--accent-foreground);
  }
  @media (hover: hover) and (pointer: fine) {
    .option:hover {
      background: var(--accent);
      color: var(--accent-foreground);
    }
  }
  @media (pointer: coarse) {
    .option {
      height: 2.75rem;
    }
  }
</style>
