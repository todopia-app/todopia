<script module lang="ts">
  // The custom form is its own lazy chunk (a rare path); it starts loading with this module, and a
  // failed import is forgotten so the next click on Custom… tries again.
  let customForm: Promise<typeof import("./ReminderCustom.svelte")> | undefined;
  function loadCustom() {
    customForm ??= import("./ReminderCustom.svelte").catch((e: unknown) => {
      customForm = undefined;
      throw e;
    });
    return customForm;
  }
  loadCustom().catch(() => {});
</script>

<script lang="ts">
  import { tick } from "svelte";
  import { t } from "../../core/i18n";
  import { canonical, MAX_REMINDERS, presets, reminderCode, reminderLabel, type Reminder, type ReminderKind } from "../../model/reminders";
  import { Icon, type MenuItem } from "../../ui";
  import Menu from "../../ui/Menu.svelte";

  // The reminders editor (M5c spec §8, R25), shared by the date panel and the settings screen: a chip
  // per reminder with ×, "+ Add reminder" (a menu of the kind's presets and "Custom…") and the custom
  // form (its own lazy chunk, `ReminderCustom`). Pure UI: it holds only what is on screen (the open menu, whether the form is open) and
  // reports the next canonical list through `onchange`, called synchronously inside the click or the
  // menu selection so a host can run `notifications.enable` in the same gesture (the browser needs it
  // for the permission prompt, A23). The host owns the list; a refused list (a sixth reminder, a
  // duplicate, out of bounds) is never reported.
  let {
    kind,
    reminders,
    hour12,
    label,
    onchange,
    canOpenCustom,
  }: {
    kind: ReminderKind;
    reminders: readonly Reminder[];
    hour12: boolean;
    /** The accessible name of the group (what these reminders are for). */
    label: string;
    onchange: (next: Reminder[]) => void;
    /** Asked as "Custom…" is chosen: false keeps the form closed, the host says why (the date panel's paywall, billing spec §5.4). */
    canOpenCustom?: () => boolean;
  } = $props();

  const full = $derived(reminders.length >= MAX_REMINDERS);
  const present = $derived(new Set(reminders.map(reminderCode)));

  let menu = $state<HTMLElement | undefined>();
  let addButton = $state<HTMLButtonElement>();
  let customOpen = $state(false);
  // Bumped by each "Custom…": a failed load of the form is tried again (the `{#key}` below).
  let attempt = $state(0);
  let root = $state<HTMLElement>();
  // The form belongs to a list with room: at five it closes, and it does not come back at four.
  $effect.pre(() => {
    if (full) customOpen = false;
  });
  const items = $derived<MenuItem[]>([
    ...presets(kind).map((r) => ({ id: reminderCode(r), label: reminderLabel(r, hour12), disabled: present.has(reminderCode(r)) })),
    { id: "custom", label: t("Custom…") },
  ]);

  /**
   * A change can unmount the element that holds focus (a removed chip's ×, the custom form's Add, the
   * add button turning disabled at five): once the host has re-rendered, focus goes to `pick()` if it
   * fell to the page (a modal editor would otherwise restart Tab from the top and lose `⌘Z`).
   */
  async function keepFocus(pick: () => HTMLElement | null | undefined) {
    await tick();
    const a = document.activeElement;
    if (a === null || a === document.body) pick()?.focus();
  }
  const removes = () => [...(root?.querySelectorAll<HTMLElement>(".remove") ?? [])];
  /** After an add: the add button, else (at five) the last chip's ×. */
  const afterAdd = () => (addButton?.disabled ? removes().at(-1) : addButton);

  function add(r: Reminder) {
    const next = canonical([...reminders, r]);
    if (next === null) return;
    onchange(next);
    void keepFocus(afterAdd);
  }

  function remove(i: number) {
    onchange(reminders.filter((_, j) => j !== i));
    // The chips after it moved up: the next one sits at `i`, else the previous.
    void keepFocus(() => removes()[i] ?? removes()[i - 1] ?? addButton);
  }

  function onmenu(id: string) {
    if (id === "custom") {
      if (canOpenCustom && !canOpenCustom()) return;
      attempt++;
      customOpen = true;
      return;
    }
    const r = presets(kind).find((p) => reminderCode(p) === id);
    if (r === undefined) return;
    customOpen = false;
    add(r);
  }

  function cancel() {
    customOpen = false;
    void keepFocus(() => addButton);
  }

  function oncustom(r: Reminder) {
    customOpen = false;
    add(r);
  }
</script>

<div bind:this={root} class="editor" role="group" aria-label={label}>
  <div class="line">
    {#if reminders.length > 0}
      <ul class="chips" role="list">
        {#each reminders as r, i (reminderCode(r))}
          {@const name = reminderLabel(r, hour12)}
          <li class="chip">
            <span>{name}</span>
            <button type="button" class="remove" aria-label={t("Remove reminder: {name}", { name })} onclick={() => remove(i)}>
              <Icon name="x" size={14} />
            </button>
          </li>
        {/each}
      </ul>
    {/if}
    <button
      bind:this={addButton}
      type="button"
      class="add"
      aria-haspopup="menu"
      aria-expanded={menu !== undefined}
      disabled={full}
      onclick={() => {
        customOpen = false;
        menu = menu ? undefined : addButton;
      }}
    >
      {t("+ Add reminder")}
    </button>
  </div>
  {#if full}<p class="hint">{t("At most {n} reminders", { n: MAX_REMINDERS })}</p>{/if}

  {#if customOpen && !full}
    {#key attempt}
      {#await loadCustom() then { default: Custom }}
        <Custom {kind} {present} {hour12} onadd={oncustom} />
        <button type="button" class="cancel" onclick={cancel}>{t("Cancel")}</button>
      {:catch}
        <p class="hint" role="status">{t("The custom form could not load. Choose Custom… to try again.")}</p>
      {/await}
    {/key}
  {/if}
</div>

{#if menu}
  <Menu {items} anchor={menu} onselect={onmenu} onclose={() => (menu = undefined)} />
{/if}

<style>
  .editor {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-width: 0;
  }
  .line {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .chip,
  .add {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    box-sizing: border-box;
    height: 1.75rem;
    /* A soft fill, no frame, as the panel's quick buttons. */
    border: 0;
    border-radius: var(--radius-control);
    color: var(--foreground);
    font: inherit;
    font-size: var(--text-12);
  }
  .chip {
    padding: 0 0.25rem 0 0.5625rem;
    background: color-mix(in oklch, var(--foreground) 7%, transparent);
    color: var(--foreground);
  }
  .add {
    padding: 0 0.5625rem;
    background: color-mix(in oklch, var(--foreground) 5%, transparent);
    cursor: var(--cursor-hand);
    touch-action: manipulation;
  }
  .add:disabled {
    cursor: var(--cursor-arrow);
    opacity: 0.5;
  }
  .remove {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 1.5rem;
    height: 1.5rem;
    padding: 0;
    border: 0;
    border-radius: var(--radius-control);
    background: transparent;
    color: var(--muted-foreground);
    cursor: var(--cursor-hand);
    touch-action: manipulation;
  }
  @media (hover: hover) and (pointer: fine) {
    .add:hover:not(:disabled) {
      background: color-mix(in oklch, var(--foreground) 9%, transparent);
    }
    .remove:hover {
      background: var(--accent);
      color: var(--accent-foreground);
    }
  }
  @media (pointer: coarse) {
    .chip,
    .add {
      height: 2.75rem;
    }
    .remove {
      width: 2.75rem;
      height: 2.75rem;
    }
  }
  .cancel {
    align-self: flex-start;
    padding: 0;
    border: 0;
    background: none;
    color: var(--muted-foreground);
    font: inherit;
    font-size: var(--text-13);
    text-decoration: underline;
    cursor: var(--cursor-hand);
    touch-action: manipulation;
  }
  .hint {
    flex-basis: 100%;
    margin: 0;
    color: var(--muted-foreground);
    font-size: var(--text-13);
  }
</style>
