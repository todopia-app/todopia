<script lang="ts">
  import type { SyncEngine } from "../sync";
  import { Dialog, TextInput, nextIndex, type NavKey } from "../ui";
  import { filterLists, listEntries } from "./list-filter";

  // The list picker (spec M2b §5.2): a dialog with a filter field and the live lists as a listbox,
  // the Inbox first, indented by depth. While a filter is typed the matches are flat and show their
  // path. Focus stays in the field; the arrows move the active option (`aria-activedescendant`),
  // `Enter` picks it, `Esc` or × closes. `disabled(id)` options are shown but cannot be picked.
  // `allowTop` adds a "Top level" row that answers `null`. The owner (`app`) closes it after `onpick`.
  let {
    engine,
    title,
    disabled,
    allowTop = false,
    onpick,
    onclose,
  }: {
    engine: SyncEngine;
    title: string;
    disabled?: (id: string) => boolean;
    allowTop?: boolean;
    onpick: (id: string | null) => void;
    onclose: () => void;
  } = $props();

  const uid = $props.id();
  const TOP = "\u0000top";

  type Option = { id: string; label: string; path: string; depth: number; off: boolean };

  let query = $state("");
  const filtering = $derived(query.trim() !== "");

  const options = $derived.by((): Option[] => {
    const out: Option[] = [];
    if (allowTop && (!filtering || "top level".includes(query.trim().toLowerCase()))) {
      out.push({ id: TOP, label: "Top level", path: "", depth: 1, off: false });
    }
    for (const e of filterLists(listEntries(engine), query)) {
      out.push({
        id: e.id,
        label: e.name,
        path: filtering ? e.path.join(" / ") : "",
        depth: filtering ? 1 : e.depth,
        off: disabled?.(e.id) ?? false,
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

  let listbox = $state<HTMLUListElement>();
  $effect(() => {
    if (active >= 0) listbox?.children[active]?.scrollIntoView({ block: "nearest" });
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

  const optionId = (i: number) => `${uid}-opt-${i}`;
</script>

<Dialog {title} {onclose}>
  <div class="picker">
    <TextInput
      bind:value={query}
      autofocus
      attrs={{
        role: "combobox",
        "aria-label": "Filter lists",
        "aria-expanded": true,
        "aria-controls": `${uid}-list`,
        "aria-activedescendant": active >= 0 ? optionId(active) : undefined,
        "aria-autocomplete": "list",
        autocomplete: "off",
        placeholder: "Filter lists",
        onkeydown: onKeydown,
      }}
    />
    <ul bind:this={listbox} id="{uid}-list" class="list" role="listbox" aria-label={title}>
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
          style:padding-left="calc(var(--space-3) + {(o.depth - 1) * 12}px)"
          onpointermove={() => !o.off && (activeId = o.id)}
          onclick={() => pick(o)}
        >
          <span class="label">{o.label}</span>
          {#if o.path}<span class="path">{o.path}</span>{/if}
        </li>
      {:else}
        <li class="empty" role="presentation">No matching lists</li>
      {/each}
    </ul>
  </div>
</Dialog>

<style>
  .picker {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }
  .list {
    max-height: min(20rem, 50vh);
    margin: 0;
    padding: 0;
    overflow-y: auto;
    list-style: none;
  }
  .option {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    box-sizing: border-box;
    min-height: 2rem;
    padding: 0 var(--space-3);
    border-radius: var(--radius-control);
    font-size: var(--text-15);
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
  .label {
    flex: none;
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .path {
    min-width: 0;
    overflow: hidden;
    color: var(--muted-foreground);
    font-size: var(--text-15);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  /* On the --accent surface of the active option, --muted-foreground is 4.47:1 (light): use the first Loam token that passes. */
  .option.active .path {
    color: var(--secondary-foreground);
  }
  .empty {
    padding: var(--space-3);
    color: var(--muted-foreground);
    font-size: var(--text-15);
  }
</style>
