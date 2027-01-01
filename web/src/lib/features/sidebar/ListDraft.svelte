<script lang="ts">
  import type { Commands } from "../../commands";
  import { t } from "../../core/i18n";
  import { listIndent } from "../../widgets";

  // The inline "new list" input (spec M2b §5.3), shown in the tree at the position the list will
  // take (the model's `list-draft` row). `Enter` runs `list.create`; `Esc`, or `Enter` / blur with
  // an empty name, cancels; blur with a name creates, like a rename commits on blur. A name the
  // command refuses (too long, the parent is too deep by now) keeps the input open on `Enter` and
  // is dropped on blur. The owner removes the row on `onclose(created)`.
  let {
    parentId,
    depth,
    commands,
    onclose,
  }: {
    parentId: string | null;
    depth: number;
    commands: Commands;
    onclose: (created: boolean) => void;
  } = $props();

  let name = $state("");
  let closed = false;

  function focusInput(input: HTMLInputElement) {
    input.focus();
  }

  /** Creates with the typed name; true when the command ran. */
  function create(): boolean {
    return commands.run("list.create", { name, ...(parentId === null ? {} : { parentId }) }) === "ran";
  }

  function close(created: boolean) {
    if (closed) return;
    closed = true;
    onclose(created);
  }

  function onkeydown(e: KeyboardEvent) {
    if (e.isComposing) return;
    if (e.key === "Enter") {
      e.preventDefault();
      if (name.trim() === "") close(false);
      else if (create()) close(true);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close(false);
    }
  }

  function onblur() {
    if (closed) return;
    close(name.trim() !== "" && create());
  }
</script>

<div class="row" style:padding-left={listIndent(depth)}>
  <span class="spacer" aria-hidden="true"></span>
  <span class="dot" aria-hidden="true"></span>
  <input class="edit" aria-label={t("New list name")} placeholder={t("List name")} autocomplete="off" bind:value={name} use:focusInput {onkeydown} {onblur} />
</div>

<style>
  /* The same fixed height and columns as `ListRow` (chevron, dot, name). */
  .row {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    box-sizing: border-box;
    height: 32px;
    padding-right: var(--space-2);
  }
  @media (pointer: coarse) {
    .row {
      height: 44px;
    }
  }
  .spacer {
    flex: none;
    width: 1.5rem;
  }
  @media (pointer: coarse) {
    .spacer {
      width: 2rem;
    }
  }
  .dot {
    flex: none;
    width: 0.625rem;
    height: 0.625rem;
    margin: 0 0.125rem;
    border-radius: var(--radius-full);
    background: var(--muted-foreground);
  }
  .edit {
    flex: 1;
    min-width: 0;
    box-sizing: border-box;
    height: 1.75rem;
    padding: 0 var(--space-1);
    border: 0;
    border-radius: var(--radius-control);
    /* Always the focused field: the soft fill of a focused text field (`ui/TextInput`), no ring. */
    outline: none;
    background: color-mix(in oklch, var(--foreground) 7%, transparent);
    color: inherit;
    font: inherit;
    font-size: var(--text-13);
  }
  /* iOS Safari zooms into inputs under 16px. */
  @media (pointer: coarse) {
    .edit {
      font-size: var(--text-16);
    }
  }
</style>
