<script lang="ts">
  import { t } from "../core/i18n";
  import { hueOf } from "../model/list";
  import type { SyncEngine } from "../sync";
  import { Dialog, Icon, IconButton, nextIndex, type NavKey } from "../ui";
  import { filterLists, listEntries } from "./list-filter";

  // The list picker (spec M2b §5.2), a compact palette (owner 2026-12-11, the `⌘K` palette's look):
  // the filter field is the header (the title is its placeholder and the dialog's name), the live
  // lists below as a listbox, the Inbox first, each with its colour dot, nested lists indented under
  // their parent (`data-depth`). While a filter is typed the matches are flat and show their path.
  // `current` (a list id, `null` for "Top level") is where the subject is now: its row carries a check
  // and `aria-current`. Focus stays in the field; the arrows move the active option
  // (`aria-activedescendant`), `Enter` picks it, `Esc` closes (× on a phone's sheet or a coarse
  // pointer). `disabled(id)` options are shown but cannot be picked. `allowTop` adds a "Top level"
  // row that answers `null`. The owner (`app`) closes it after `onpick`.
  let {
    engine,
    title,
    disabled,
    allowTop = false,
    current,
    onpick,
    onclose,
  }: {
    engine: SyncEngine;
    title: string;
    disabled?: (id: string) => boolean;
    allowTop?: boolean;
    current?: string | null;
    onpick: (id: string | null) => void;
    onclose: () => void;
  } = $props();

  const uid = $props.id();
  const TOP = "\u0000top";

  type Option = { id: string; label: string; path: string; depth: number; off: boolean; color?: string };

  let query = $state("");
  const filtering = $derived(query.trim() !== "");
  const currentId = $derived(current === null ? TOP : current);

  const options = $derived.by((): Option[] => {
    const out: Option[] = [];
    if (allowTop && (!filtering || t("Top level").toLowerCase().includes(query.trim().toLowerCase()))) {
      out.push({ id: TOP, label: t("Top level"), path: "", depth: 1, off: false });
    }
    for (const e of filterLists(listEntries(engine), query)) {
      out.push({
        id: e.id,
        label: e.name,
        path: filtering ? e.path.join(" / ") : "",
        depth: filtering ? 1 : e.depth,
        off: disabled?.(e.id) ?? false,
        color: `var(--pop-${hueOf(engine.lists.get(e.id)?.color ?? "")}-ink)`,
      });
    }
    return out;
  });

  const offs = $derived(options.map((o) => o.off));
  // The active option is kept by id, so a list delta between the arrows and `Enter` cannot change
  // the pick: the first enabled option until the arrows or the pointer choose one, again after a new
  // filter, and whenever the chosen option disappears (or becomes disabled). -1 when nothing is enabled.
  let activeId = $state<string | undefined>();
  $effect.pre(() => {
    void query;
    activeId = undefined;
  });
  const active = $derived.by(() => {
    const i = options.findIndex((o) => o.id === activeId && !o.off);
    return i >= 0 ? i : nextIndex(-1, "ArrowDown", offs);
  });

  const optionId = (i: number) => `${uid}-opt-${i}`;

  $effect(() => {
    if (active >= 0) document.getElementById(optionId(active))?.scrollIntoView({ block: "nearest" });
  });

  function pick(o: Option | undefined) {
    if (!o || o.off) return;
    onpick(o.id === TOP ? null : o.id);
  }

  function onKeydown(e: KeyboardEvent) {
    if (e.isComposing) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Home" || e.key === "End") {
      e.preventDefault();
      const next = nextIndex(active, e.key as NavKey, offs);
      if (next >= 0) activeId = options[next]?.id;
    } else if (e.key === "Enter") {
      e.preventDefault();
      pick(options[active]);
    }
  }
</script>

<Dialog labelledby="{uid}-label" placement="top" padding="none" sheet {onclose}>
  <span id="{uid}-label" class="sr-only">{title}</span>
  <div class="field">
    <Icon name="search" />
    <input
      bind:value={query}
      class="input"
      type="text"
      role="combobox"
      aria-label={t("Filter lists")}
      aria-expanded="true"
      aria-controls="{uid}-list"
      aria-activedescendant={active >= 0 ? optionId(active) : undefined}
      aria-autocomplete="list"
      autocomplete="off"
      spellcheck="false"
      placeholder={title}
      onkeydown={onKeydown}
    />
    <!-- The full-screen sheet on a phone has no Esc: its way out (narrow or coarse pointer), as the palette's. -->
    <span class="close"><IconButton label={t("Close")} onclick={onclose}><Icon name="x" /></IconButton></span>
  </div>
  <!-- A press anywhere in the list (an option, the padding, "No matching lists") keeps focus in the field. -->
  <ul id="{uid}-list" class="list" role="listbox" aria-label={title} tabindex="-1" onmousedown={(e) => e.preventDefault()}>
    {#each options as o, i (o.id)}
      <!-- Focus stays in the filter field and the keyboard works through it (aria-activedescendant); an option only takes the pointer. -->
      <!-- svelte-ignore a11y_click_events_have_key_events -->
      <li
        id={optionId(i)}
        class="option"
        class:active={i === active}
        role="option"
        aria-selected={i === active}
        aria-disabled={o.off}
        aria-current={o.id === currentId ? "true" : undefined}
        data-depth={o.depth}
        style:--depth={o.depth - 1}
        onpointermove={() => !o.off && (activeId = o.id)}
        onclick={() => pick(o)}
      >
        <span class="lead" aria-hidden="true">
          {#if o.color}<span class="dot" style:background={o.color}></span>{:else}<span class="dot hollow"></span>{/if}
        </span>
        <span class="label">{o.label}</span>
        {#if o.path}<span class="path">{o.path}</span>{/if}
        {#if o.id === currentId}<span class="mark" aria-hidden="true"><Icon name="check" size={16} /></span>{/if}
      </li>
    {:else}
      <li class="empty" role="presentation">{t("No matching lists")}</li>
    {/each}
  </ul>
</Dialog>

<style>
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  /* The palette's field (features/palette): the icon on the modal frame, a borderless input, a rule below. */
  .field {
    display: flex;
    flex: none;
    align-items: center;
    gap: var(--space-3);
    padding: 0 var(--dialog-pad);
    border-bottom: 1px solid var(--border);
    color: var(--muted-foreground);
  }
  .input {
    flex: 1;
    min-width: 0;
    height: 3.5rem;
    padding: 0;
    border: 0;
    outline: none;
    background: transparent;
    color: var(--foreground);
    font: inherit;
    font-size: var(--text-16);
  }
  .input::placeholder {
    color: var(--muted-foreground);
  }
  .close {
    display: none;
    margin-right: calc(-1 * var(--space-2));
  }
  @media (max-width: 47.9375rem), (pointer: coarse) {
    .close {
      display: flex;
    }
  }
  .list {
    flex: 1;
    min-height: 0;
    max-height: min(22rem, 55vh);
    margin: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    /* Options inset half the frame, their dot (option padding 12 px) on the frame, as the palette's rows. */
    padding: calc(var(--dialog-pad) / 2);
    list-style: none;
  }
  /* The sheet below 768 px: the list takes the whole height. */
  @media (max-width: 47.9375rem) {
    .list {
      max-height: none;
    }
  }
  .option {
    /* One level: the lead and the gap, so a nested list's dot sits under its parent's name. */
    --step: calc(1rem + var(--space-3));
    display: flex;
    align-items: center;
    gap: var(--space-3);
    box-sizing: border-box;
    min-height: 2.375rem;
    padding: 0 var(--space-3) 0 calc(var(--space-3) + var(--depth, 0) * var(--step));
    border-radius: var(--radius-control);
    font-size: var(--text-13);
    cursor: var(--cursor-hand);
  }
  @media (pointer: coarse) {
    .option {
      min-height: 2.75rem;
    }
  }
  .option.active {
    background: var(--accent);
    color: var(--accent-foreground);
  }
  .option[aria-disabled="true"] {
    opacity: 0.45;
    cursor: var(--cursor-arrow);
  }
  .lead {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: center;
    width: 1rem;
  }
  .dot {
    box-sizing: border-box;
    width: 0.625rem;
    height: 0.625rem;
    border-radius: var(--radius-full);
  }
  /* "Top level": no list, so no colour, an outline in the muted ink. */
  .dot.hollow {
    border: 1.5px solid var(--muted-foreground);
  }
  .label {
    flex: 0 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .path {
    flex: 1 1 0;
    min-width: 0;
    overflow: hidden;
    color: var(--muted-foreground);
    font-size: var(--text-13);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .mark {
    display: flex;
    flex: none;
    margin-left: auto;
    color: var(--muted-foreground);
  }
  /* On the --accent surface of the active option, --muted-foreground is 4.47:1 (light): use the first Loam token that passes. */
  .option.active .path,
  .option.active .mark {
    color: var(--secondary-foreground);
  }
  .option.active .dot.hollow {
    border-color: var(--secondary-foreground);
  }
  .empty {
    padding: var(--space-4) var(--space-3);
    color: var(--muted-foreground);
    font-size: var(--text-13);
  }
</style>
